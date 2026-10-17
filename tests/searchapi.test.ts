import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { googleJobPages } from '../server/google-jobs';
import { refreshSources } from '../server/search';
import { SearchBudget } from '../server/search-budget';
import { handleApi } from '../server/api';
import { discoveryConfigSchema } from '../src/discovery-model';
let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'fieldwork-searchapi-'));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});
const config = () =>
  discoveryConfigSchema.parse({
    googleJobs: true,
    arbeitnow: false,
    employerNetwork: false,
    locations: ['India'],
    roles: ['head'],
  });
const row = (link: string) => ({
  title: 'Head of Operations',
  company_name: 'Example',
  location: 'Delhi, India',
  description: 'Manage operations and service delivery. '.repeat(5),
  apply_links: [{ link, source: 'Publisher label is not trusted' }],
});
describe('SearchApi.io provider', () => {
  it('uses its own endpoint, Bearer header and response schema without sending either key to the wrong provider', async () => {
    const fetcher = vi.fn(async (raw: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(raw));
      expect(u.origin + u.pathname).toBe('https://www.searchapi.io/api/v1/search');
      expect(u.searchParams.get('api_key')).toBeNull();
      expect(u.searchParams.get('no_cache')).toBeNull();
      expect(u.searchParams.get('engine')).toBe('google_jobs');
      expect(u.searchParams.get('gl')).toBe('in');
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer searchapi-test-key' });
      expect(JSON.stringify([raw, init])).not.toContain('serpapi-different-key');
      return Response.json({
        jobs: [
          row('https://www.linkedin.com/jobs/view/12345/'),
          row('https://in.indeed.com/viewjob?jk=abcdef123456'),
          row('https://www.naukri.com/job-listings-head-example-delhi-123456789012'),
        ],
        pagination: { next_page_token: 'not-followed' },
      });
    });
    const r = await refreshSources(config(), {
      searchApiKey: 'searchapi-test-key',
      serpApiKey: 'serpapi-different-key',
      indexBudget: new SearchBudget(join(folder, 'usage.json'), 90, 6 * 60 * 60_000, 'lifetime'),
      fetcher,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(r.candidates).toHaveLength(3);
    expect(r.reports[0]).toMatchObject({ status: 'partial', fetched: 3, matched: 3 });
    expect(r.reports[0].message).toContain('SearchApi.io Google Jobs');
    expect(r.reports[0].message).toContain('1/90');
    expect(r.reports[0].message).toContain('no monthly reset');
    expect(await readFile(join(folder, 'usage.json'), 'utf8')).not.toContain('searchapi-test-key');
  });
  it('preserves the trial cap across month rollover and restart while allowing existing cached results', async () => {
    const file = join(folder, 'usage.json');
    const now = Date.parse('2026-10-17T00:00:00Z');
    const load = vi.fn(async () => ({ jobs: [], fetched: 0, hasMore: false }));
    await new SearchBudget(file, 1, 6 * 60 * 60_000, 'lifetime').run('first', load, now);
    const restart = new SearchBudget(file, 1, 6 * 60 * 60_000, 'lifetime');
    expect((await restart.run('first', load, now + 1000)).cached).toBe(true);
    await expect(
      restart.run('different', load, Date.parse('2026-11-17T00:00:00Z')),
    ).rejects.toThrow('trial/lifetime request cap');
    expect(load).toHaveBeenCalledTimes(1);
    expect(JSON.parse(await readFile(file, 'utf8')).month).toBe('lifetime');
  });
  it('identifies a rejected SearchApi key accurately without returning provider errors or credentials', async () => {
    const r = await refreshSources(config(), {
      searchApiKey: 'searchapi-test-key',
      indexBudget: new SearchBudget(join(folder, 'usage.json')),
      fetcher: async () => Response.json({ error: 'searchapi-test-key' }, { status: 401 }),
    });
    expect(r.reports[0].status).toBe('error');
    expect(r.reports[0].message).toContain('SearchApi.io rejected');
    expect(JSON.stringify(r)).not.toContain('searchapi-test-key');
    expect(r.candidates).toEqual([]);
  });
  it('accepts a single apply_link and refuses unrelated domains, malformed provider responses and inferred country', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        jobs: [
          {
            ...row(''),
            apply_links: undefined,
            apply_link: 'https://www.linkedin.com/jobs/view/12345/',
          },
          row('https://linkedin.com.evil.test/jobs/view/12345/'),
          { ...row('https://www.linkedin.com/jobs/view/99999/'), location: 'Berlin, Germany' },
        ],
      }),
    );
    const r = await refreshSources(config(), {
      searchApiKey: 'test',
      indexBudget: new SearchBudget(join(folder, 'usage.json')),
      fetcher,
    });
    expect(r.candidates).toHaveLength(1);
    expect(r.reports[0]).toMatchObject({ fetched: 3, matched: 1, skipped: 2 });
    await expect(
      googleJobPages(config(), {
        searchApiKey: 'test',
        indexBudget: new SearchBudget(join(folder, 'bad.json')),
        fetcher: async () => Response.json({ jobs_results: [] }),
      }),
    ).rejects.toThrow('valid job list');
  });
  it('reports the configured provider and trial cap in backend health without exposing keys', async () => {
    const res = await handleApi(new Request('http://localhost/api/health'), {
      searchApiKey: 'searchapi-test-key',
      serpApiKey: 'serpapi-different-key',
    });
    const data = await res.json();
    expect(data).toMatchObject({
      googleJobsConfigured: true,
      googleJobsProvider: 'searchapi',
      googleJobsRequestLimit: 90,
      googleJobsBudgetPeriod: 'lifetime',
    });
    expect(JSON.stringify(data)).not.toContain('test-key');
    expect(JSON.stringify(data)).not.toContain('different-key');
  });
});
