import { describe, expect, it, vi } from 'vitest';
import { handleApi } from '../server/api';
import { prepareApplication, verifyDraft, structured } from '../server/fireworks';
import { draftSchema } from '../src/model';
import { demoState } from '../src/demo';
import { discoverySchema, discoverJobs } from '../server/discovery';
import { resumeBlob } from '../src/documents';
const config = {
  appToken: 'test-pairing-token',
  development: true,
  origins: ['http://127.0.0.1:5187'],
};
const request = (path: string, body?: unknown, token = '') =>
  new Request(`http://localhost${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
describe('backend boundaries', () => {
  it('exposes health without credentials, never secret values', async () => {
    const res = await handleApi(request('/api/health'), {
      ...config,
      apiKey: 'secret-value',
      model: 'test-model',
    });
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain('secret-value');
  });
  it('rejects unauthorized AI requests before calling the provider', async () => {
    const fetcher = vi.fn();
    const res = await handleApi(request('/api/prepare', {}), { ...config, fetcher });
    expect(res.status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rejects disallowed origins', async () => {
    const r = new Request('http://localhost/api/health', {
      headers: { Origin: 'https://untrusted.example' },
    });
    expect((await handleApi(r, config)).status).toBe(403);
  });
  it('reports missing Fireworks credentials without pretending AI ran', async () => {
    const s = await demoState();
    const res = await handleApi(
      request(
        '/api/prepare',
        { profile: s.profile, resume: s.resumes[0], job: s.jobs[0] },
        config.appToken,
      ),
      config,
    );
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/FIREWORKS/);
  });
  it('uses the Fireworks endpoint and emits a resume made of source passages', async () => {
    const s = await demoState();
    const draft = { ...s.plans[0].draft, highlights: [s.plans[0].draft.summary] };
    const fetcher = vi.fn(async () =>
      Response.json({
        choices: [{ message: { content: JSON.stringify(draft) }, finish_reason: 'stop' }],
      }),
    ) as unknown as typeof fetch;
    const plan = await prepareApplication(s.profile, s.resumes[0], s.jobs[0], {
      apiKey: 'test-only',
      model: 'accounts/example/models/test',
      fetcher,
    });
    expect(vi.mocked(fetcher).mock.calls[0][0]).toBe(
      'https://api.fireworks.ai/inference/v1/chat/completions',
    );
    expect(plan.resumeText).toContain('Led a team of 12');
    expect(plan.resumeText).not.toContain('Operations leader with hands-on');
    expect(plan.demo).toBe(false);
  });
  it('rejects fabricated evidence and incomplete provider output', async () => {
    const s = await demoState();
    expect(() => verifyDraft(s.plans[0].draft, new Map([['resume', 'unrelated text']]))).toThrow(
      /unverifiable/,
    );
    await expect(
      structured(
        draftSchema,
        '',
        {},
        {
          apiKey: 'test',
          model: 'test',
          fetcher: async () =>
            Response.json({ choices: [{ finish_reason: 'length', message: { content: '{}' } }] }),
        },
      ),
    ).rejects.toThrow(/incomplete/);
  });
  it('constrains company discovery to fixed public API hosts', async () => {
    expect(discoverySchema.safeParse({ provider: 'lever', board: '../localhost' }).success).toBe(
      false,
    );
    const fetcher = vi.fn(async () =>
      Response.json([
        {
          text: 'Operations Manager',
          hostedUrl: 'https://jobs.lever.co/example/123',
          categories: { location: 'Remote' },
          descriptionPlain: 'Lead operations.',
        },
      ]),
    ) as unknown as typeof fetch;
    const jobs = await discoverJobs(
      { provider: 'lever', board: 'example', keyword: 'operations' },
      fetcher,
    );
    expect(vi.mocked(fetcher).mock.calls[0][0]).toBe(
      'https://api.lever.co/v0/postings/example?mode=json',
    );
    expect(jobs).toHaveLength(1);
  });
  it('extracts text from an actual PDF through the authenticated API', async () => {
    const content = 'BT /F1 12 Tf 72 700 Td (Managed supplier relationships.) Tj ET';
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((object, i) => {
      offsets.push(Buffer.byteLength(pdf));
      pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
    });
    const xref = Buffer.byteLength(pdf);
    pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
      .slice(1)
      .map((n) => `${String(n).padStart(10, '0')} 00000 n \n`)
      .join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const response = await handleApi(
      request(
        '/api/extract',
        { name: 'Resume.pdf', base64: Buffer.from(pdf).toString('base64') },
        config.appToken,
      ),
      config,
    );
    expect(response.status).toBe(200);
    expect((await response.json()).text).toContain('Managed supplier relationships.');
  });
  it('round-trips an actual generated DOCX through the extraction API', async () => {
    const text =
      'Alex Morgan\nEXPERIENCE\nManaged supplier relationships.\nEDUCATION\nBusiness Administration';
    const bytes = await (await resumeBlob(text)).arrayBuffer();
    const response = await handleApi(
      request(
        '/api/extract',
        { name: 'Resume.docx', base64: Buffer.from(bytes).toString('base64') },
        config.appToken,
      ),
      config,
    );
    expect(response.status).toBe(200);
    expect((await response.json()).text).toContain('Managed supplier relationships.');
  });
});
