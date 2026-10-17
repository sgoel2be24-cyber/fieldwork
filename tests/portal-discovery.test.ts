import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { SearchBudget } from '../server/search-budget';
import { googleJobPages } from '../server/google-jobs';
import { refreshSources } from '../server/search';
import { handleApi } from '../server/api';
import { collectPortalPage } from '../src/portal-page';
import { importPortalPage } from '../src/portal-import';
import { portalJobUrl, portalSearchUrl, portalForUrl } from '../src/portals';
import { discoveryConfigSchema } from '../src/discovery-model';
import { matchingDiscoveryCandidates } from '../src/discovery-filter';
import { initialState } from '../src/model';
import { getState, writeLocal } from '../src/storage';
let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'fieldwork-index-'));
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
  });
  vi.stubGlobal('window', { dispatchEvent: () => true });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(folder, { recursive: true, force: true });
});
const cfg = (input = {}) =>
  discoveryConfigSchema.parse({
    arbeitnow: false,
    employerNetwork: false,
    googleJobs: true,
    locations: ['India'],
    ...input,
  });
const indexRow = (link: string, location = 'Bengaluru, Karnataka, India') => ({
  title: 'Operations Manager',
  company_name: 'Example',
  location,
  description: 'Lead the operations team and manage service delivery. '.repeat(4),
  apply_options: [{ title: 'LinkedIn', link }],
});
function browserPage(html: string, url: string) {
  const { document, HTMLElement } = parseHTML(`<html><body>${html}</body></html>`);
  Object.defineProperty(HTMLElement.prototype, 'getClientRects', {
    configurable: true,
    value() {
      return [1];
    },
  });
  return runInNewContext(`(${collectPortalPage.toString()})()`, {
    document,
    location: new URL(url),
    URL,
    Intl,
    getComputedStyle: (e: Element) => ({
      display: e.getAttribute('style')?.includes('display:none') ? 'none' : 'block',
      visibility: 'visible',
    }),
  });
}
describe('job-board import and indexed discovery', () => {
  it('recognizes real job destinations, canonicalizes tracking URLs and rejects spoofed hosts', () => {
    expect(
      portalJobUrl('https://in.linkedin.com/jobs/view/manager-at-example-12345?trackingId=abc'),
    ).toBe('https://www.linkedin.com/jobs/view/12345/');
    expect(portalJobUrl('https://in.indeed.com/rc/clk?jk=abcdef123456&utm_source=x')).toBe(
      'https://in.indeed.com/viewjob?jk=abcdef123456',
    );
    expect(
      portalJobUrl('https://www.naukri.com/job-listings-manager-example-delhi-123456789012?src=x'),
    ).not.toContain('?');
    for (const url of [
      'https://linkedin.com.evil.test/jobs/view/123/',
      'https://user:secret@linkedin.com/jobs/view/123/',
      'javascript:alert(1)',
    ])
      expect(portalForUrl(url)).toBeUndefined();
    expect(portalJobUrl('https://www.linkedin.com/jobs/search/')).toBe('');
    const link = new URL(portalSearchUrl('indeed', ['Operations Manager'], 'India'));
    expect(link.searchParams.get('l')).toBe('India');
  });
  it('reads loaded LinkedIn cards without collecting unrelated account text, skips hidden cards and deduplicates URLs', () => {
    const card = (hidden = '') =>
      `<li class="job-card-container" ${hidden}><a class="job-card-list__title" href="https://www.linkedin.com/jobs/view/12345/?trackingId=x">Operations Manager</a><div class="job-card-container__primary-description">Example</div><span class="job-card-container__metadata-item">Delhi, India</span></li>`;
    const r = browserPage(
      `<aside>private account info</aside>${card()}${card()}${card('style="display:none"')}`,
      'https://www.linkedin.com/jobs/search/?location=India',
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      title: 'Operations Manager',
      company: 'Example',
      location: 'Delhi, India',
      full: false,
    });
    expect(JSON.stringify(r)).not.toContain('private account info');
  });
  it('extracts Indeed and Naukri result cards into actual job URLs', () => {
    const indeed = browserPage(
      '<div class="job_seen_beacon"><h2 class="jobTitle"><a class="jcs-JobTitle" href="/rc/clk?jk=abcdef123456">Manager</a></h2><span data-testid="company-name">Example</span><span data-testid="text-location">Mumbai, India</span></div>',
      'https://in.indeed.com/jobs?q=manager&l=India',
    );
    expect(indeed.rows[0].url).toBe('https://in.indeed.com/viewjob?jk=abcdef123456');
    const naukri = browserPage(
      '<article class="srp-jobtuple-wrapper"><a class="title" href="/job-listings-manager-example-mumbai-123456789012">Manager</a><a class="comp-name">Example</a><span class="locWdth">Mumbai, India</span></article>',
      'https://www.naukri.com/manager-jobs-in-india',
    );
    expect(naukri.rows[0]).toMatchObject({
      title: 'Manager',
      company: 'Example',
      location: 'Mumbai, India',
    });
  });
  it('extracts full JobPosting metadata with structured country and stops at verification or unrelated pages', () => {
    const metadata = {
      '@graph': [
        {
          '@type': ['Thing', 'JobPosting'],
          title: 'Manager',
          hiringOrganization: { name: 'Example' },
          jobLocation: { address: { addressLocality: 'Delhi', addressCountry: 'IN' } },
          description: '<p>Manage operations and support service delivery. </p>'.repeat(5),
        },
      ],
    };
    const r = browserPage(
      `<script type="application/ld+json">${JSON.stringify(metadata)}</script>`,
      'https://www.linkedin.com/jobs/view/12345/',
    );
    expect(r.rows[0].location).toBe('Delhi, India');
    expect(r.rows[0].full).toBe(true);
    expect(r.rows[0].description).not.toContain('<p>');
    metadata['@graph'][0].description = 'Manage operations. '.repeat(1000);
    const shortened = browserPage(
      `<script type="application/ld+json">${JSON.stringify(metadata)}</script>`,
      'https://www.linkedin.com/jobs/view/12345/',
    );
    expect(shortened.rows[0].description).toHaveLength(15000);
    expect(shortened.rows[0].full).toBe(false);
    expect(() =>
      browserPage(
        '<iframe src="https://example.com/captcha"></iframe>',
        'https://in.indeed.com/jobs',
      ),
    ).toThrow(/human verification/);
    expect(() =>
      browserPage('<h1>My profile</h1><p>Private email</p>', 'https://www.linkedin.com/in/someone'),
    ).toThrow(/No loaded job listings/);
  });
  it('enforces a 30-record bound and persists matching imports without duplicates, applications or wrong-country jobs', async () => {
    const cards = Array.from(
      { length: 35 },
      (_, i) =>
        `<div class="base-card"><a href="https://www.linkedin.com/jobs/view/${12345 + i}"><h3 class="base-search-card__title">Operations Manager</h3></a><span class="base-search-card__subtitle">Example</span><span class="job-search-card__location">${i === 0 ? 'Berlin, Germany' : 'Delhi, India'}</span></div>`,
    ).join('');
    const capture = browserPage(cards, 'https://www.linkedin.com/jobs/search/');
    expect(capture.rows).toHaveLength(30);
    expect(capture.limited).toBe(true);
    const state = initialState();
    state.discovery.config = cfg({ googleJobs: false });
    await writeLocal('state', state);
    const r = await importPortalPage(capture);
    expect(r).toMatchObject({ added: 29, skipped: 1 });
    expect(
      r.state.discovery.inbox.every((c) => c.previewOnly && c.job.location === 'Delhi, India'),
    ).toBe(true);
    expect(
      matchingDiscoveryCandidates(r.state.discovery.inbox, r.state.discovery.config),
    ).toHaveLength(29);
    expect((await importPortalPage(capture)).added).toBe(0);
    expect((await getState()).jobs).toEqual([]);
    expect((await getState()).receipts).toEqual([]);
  });
  it('uses the documented fixed index endpoint and retains chosen destinations with real locations, not query-inferred country', async () => {
    const fetcher = vi.fn(async (raw: string | URL | Request) => {
      const u = new URL(String(raw));
      expect(u.origin).toBe('https://serpapi.com');
      expect(u.pathname).toBe('/search.json');
      expect(u.searchParams.get('engine')).toBe('google_jobs');
      expect(u.searchParams.get('gl')).toBe('in');
      return Response.json({
        jobs_results: [
          indexRow('https://www.linkedin.com/jobs/view/12345/'),
          indexRow('https://in.indeed.com/viewjob?jk=abcdef123456'),
          indexRow('https://www.naukri.com/job-listings-manager-example-delhi-123456789012'),
          indexRow('https://linkedin.com.evil.test/jobs/view/123/'),
          indexRow('https://www.linkedin.com/jobs/view/99999/', 'Berlin, Germany'),
          indexRow('https://www.linkedin.com/jobs/view/88888/', ''),
        ],
        serpapi_pagination: { next_page_token: 'do-not-follow' },
      });
    });
    const r = await refreshSources(cfg(), {
      serpApiKey: 'test-index-key',
      indexBudget: new SearchBudget(join(folder, 'budget.json')),
      fetcher,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(r.candidates).toHaveLength(3);
    expect(r.reports[0]).toMatchObject({ fetched: 6, matched: 3, skipped: 3, status: 'partial' });
    expect(new Set(r.candidates.map((c) => c.job.source))).toEqual(
      new Set(['LinkedIn · Google Jobs', 'Indeed · Google Jobs', 'Naukri · Google Jobs']),
    );
    expect(r.candidates.every((c) => c.previewOnly)).toBe(true);
  });
  it('persists six-hour cache and request reservations, coalesces overlapping requests and enforces the monthly cap after restart', async () => {
    const file = join(folder, 'budget.json');
    const budget = new SearchBudget(file, 1);
    const loader = vi.fn(async () => ({ jobs: [], fetched: 0, hasMore: false }));
    const [one, two] = await Promise.all([
      budget.run('query', loader),
      budget.run('query', loader),
    ]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(one.cached).toBe(false);
    expect(two.cached).toBe(true);
    const restored = new SearchBudget(file, 1);
    expect((await restored.run('query', loader)).cached).toBe(true);
    await expect(restored.run('new-query', loader)).rejects.toThrow(/monthly request cap/);
    await expect(restored.run('query', loader, Date.now() + 7 * 60 * 60_000)).rejects.toThrow(
      /monthly request cap/,
    );
    const nextMonth = new Date();
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    expect((await restored.run('new-query', loader, nextMonth.getTime())).requests).toBe(1);
    expect(await readFile(file, 'utf8')).not.toContain('new-query');
  });
  it('reserves failed calls and does not leak provider URLs or keys into error messages', async () => {
    const file = join(folder, 'budget.json');
    const config = {
      serpApiKey: 'secret-index-value',
      indexBudget: new SearchBudget(file),
      fetcher: vi.fn(async () => {
        throw new Error('https://serpapi.com/?api_key=secret-index-value');
      }),
    };
    await expect(googleJobPages(cfg(), config)).rejects.toThrow('provider could not be reached');
    expect(await readFile(file, 'utf8')).not.toContain('secret-index-value');
    expect(JSON.parse(await readFile(file, 'utf8')).requests).toBe(1);
    const r = await refreshSources(cfg(), {});
    expect(r.reports[0].status).toBe('unconfigured');
    expect(r.reports[0].message).toContain('SERPAPI_API_KEY');
  });
  it('keeps an earlier location when a later location fails, and authenticates before provider access', async () => {
    const fetcher = vi.fn(async () => Response.json({ jobs_results: [] }));
    const indexBudget = new SearchBudget(join(folder, 'budget.json'), 1);
    const r = await googleJobPages(cfg({ locations: ['India', 'United Kingdom'] }), {
      serpApiKey: 'test',
      indexBudget,
      fetcher,
    });
    expect(r.pages).toHaveLength(1);
    expect(r.warning).toContain('monthly request cap');
    const denied = await handleApi(
      new Request('http://localhost/api/discovery/refresh', {
        method: 'POST',
        body: JSON.stringify(cfg()),
      }),
      { appToken: 'private-test-token', serpApiKey: 'test', indexBudget, fetcher },
    );
    expect(denied.status).toBe(401);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const allowed = await handleApi(
      new Request('http://localhost/api/discovery/refresh', {
        method: 'POST',
        headers: { Authorization: 'Bearer private-test-token' },
        body: JSON.stringify(cfg()),
      }),
      { appToken: 'private-test-token', serpApiKey: 'test', indexBudget, fetcher },
    );
    expect(allowed.status).toBe(200);
    expect((await allowed.json()).reports[0].message).toContain('Cached');
  });
});
