import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  employerPostings,
  employerPostingDetail,
  postingDetailSchema,
} from '../server/smartrecruiters';
import { refreshSources } from '../server/search';
import { handleApi } from '../server/api';
import { discoveryConfigSchema } from '../src/discovery-model';
import { discoveryFailure, discoveryStatus } from '../src/discovery-status';
import { effectiveConfig } from '../src/discovery';
import { discoveryQueryKey, matchesDiscoveryJob } from '../src/discovery-filter';
import { countryCodeForLocation } from '../src/geography';
import { initialState, type RefreshResult } from '../src/model';
import { handleCommand } from '../src/commands';
import { getState, writeLocal } from '../src/storage';
import { Discovery } from '../src/DiscoveryPanel';
const cfg = (input = {}) =>
  discoveryConfigSchema.parse({ arbeitnow: false, employerNetwork: false, ...input });
const posting = (i: number, country = 'in') => ({
  id: String(10000 + i),
  name: 'Operations Manager',
  company: { name: 'Example Employer' },
  location: { city: 'Bengaluru', region: 'KA', country },
  ref: 'http://127.0.0.1/not-followed',
});
beforeEach(() => {
  const memory = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => memory.set(k, v),
  });
  vi.stubGlobal('window', { dispatchEvent: () => true });
});
afterEach(() => vi.unstubAllGlobals());
describe('public employer discovery', () => {
  it('queries India before pagination and appends the structured country to city-only locations', async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      const offset = Number(new URL(String(url)).searchParams.get('offset'));
      return Response.json({
        totalFound: 103,
        content: Array.from({ length: offset ? 3 : 100 }, (_, i) => posting(offset + i)),
      });
    });
    const r = await employerPostings(
      'Freshworks',
      cfg({ locations: ['India'], roles: ['Operations Manager'] }),
      fetcher,
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [url] of fetcher.mock.calls) {
      const u = new URL(String(url));
      expect(u.origin).toBe('https://api.smartrecruiters.com');
      expect(u.searchParams.get('country')).toBe('in');
      expect(u.searchParams.get('q')).toBe('Operations Manager');
    }
    expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.get('offset')).toBe('100');
    expect(r).toMatchObject({ fetched: 103, pages: 2, totalAvailable: 103, limited: false });
    expect(r.jobs[0].location).toBe('Bengaluru, KA, India');
    expect(matchesDiscoveryJob(r.jobs[0], cfg({ locations: ['India'] }))).toBe(true);
    expect(matchesDiscoveryJob(r.jobs[0], cfg({ locations: ['Bangalore'] }))).toBe(true);
  });
  it('bounds pagination and makes incomplete coverage explicit', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        totalFound: 9999,
        content: Array.from({ length: 100 }, (_, i) => posting(i)),
      }),
    );
    const r = await employerPostings('BoschGroup', cfg({ locations: ['India'] }), fetcher);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(r).toMatchObject({ fetched: 300, pages: 3, totalAvailable: 9999, limited: true });
  });
  it('keeps first-page results when a later employer page fails', async () => {
    let calls = 0;
    const fetcher = vi.fn(async () =>
      ++calls === 1
        ? Response.json({
            totalFound: 200,
            content: Array.from({ length: 100 }, (_, i) => posting(i)),
          })
        : new Response('', { status: 500 }),
    );
    const r = await refreshSources(
      cfg({ boards: [{ provider: 'smartrecruiters', board: 'Example' }], locations: ['India'] }),
      { fetcher },
    );
    expect(r.candidates).toHaveLength(100);
    expect(r.reports[0].status).toBe('partial');
    expect(r.reports[0].message).toContain('HTTP 500');
    expect(discoveryStatus(r.reports)).toBe('partial');
  });
  it('does not call the Europe feed or report no matches when it cannot cover India', async () => {
    const fetcher = vi.fn();
    const r = await refreshSources(cfg({ arbeitnow: true, locations: ['India'] }), { fetcher });
    expect(fetcher).not.toHaveBeenCalled();
    expect(r.reports[0].status).toBe('unsupported');
    expect(discoveryStatus(r.reports)).toBe('unsupported');
    expect(discoveryFailure(r.reports)).toContain('No selected source covers this location');
  });
  it('has useful default employer sources without a paid search key and skips wrong-country data', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ totalFound: 2, content: [posting(1), posting(2, 'de')] }),
    );
    const input = discoveryConfigSchema.parse({ locations: ['India'] });
    expect(input.employerNetwork).toBe(true);
    const r = await refreshSources(input, { fetcher });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(r.reports.map((r) => r.status)).toEqual(['unsupported', 'ok', 'ok']);
    expect(r.candidates).toHaveLength(2);
    expect(r.candidates.every((c) => c.job.location.endsWith('India'))).toBe(true);
    expect(r.candidates.every((c) => c.previewOnly)).toBe(true);
    expect(discoveryFailure(r.reports)).toBe('');
  });
  it('fetches full details through a constrained endpoint and saves a favorite with the full description', async () => {
    const s = initialState();
    s.discovery.config = cfg({
      locations: ['India'],
      boards: [{ provider: 'smartrecruiters', board: 'Example' }],
    });
    const listing = await refreshSources(s.discovery.config, {
      fetcher: async () => Response.json({ totalFound: 1, content: [posting(1)] }),
    });
    s.discovery.inbox = listing.candidates;
    await writeLocal('state', s);
    await handleCommand({
      type: 'CONNECTION',
      payload: {
        apiUrl: 'http://127.0.0.1:4317',
        appToken: 'detail-test-token',
        supabaseKey: '',
        supabaseUrl: '',
      },
    });
    const provider = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toBe(
        'https://api.smartrecruiters.com/v1/companies/Example/postings/10001',
      );
      return Response.json({
        ...posting(1),
        jobAd: {
          sections: {
            jobDescription: {
              title: 'Job Description',
              text: 'Lead the operations team and improve delivery quality. '.repeat(5),
            },
          },
        },
      });
    });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      handleApi(new Request(url, init), { appToken: 'detail-test-token', fetcher: provider }),
    );
    await handleCommand({ type: 'DISCOVERY_SAVE', payload: listing.candidates[0].job.id });
    const saved = await getState();
    expect(saved.jobs).toHaveLength(1);
    expect(saved.jobs[0].description).toContain('improve delivery quality');
    expect(saved.jobs[0].url).toBe('https://jobs.smartrecruiters.com/Example/10001');
    expect(saved.discovery.inbox).toHaveLength(0);
    expect(saved.receipts).toHaveLength(0);
  });
  it('rejects untrusted detail paths and requires pairing before fetching', async () => {
    expect(postingDetailSchema.safeParse({ board: '../localhost', id: '1' }).success).toBe(false);
    expect(postingDetailSchema.safeParse({ board: 'Example', id: '../private' }).success).toBe(
      false,
    );
    const fetcher = vi.fn();
    const r = await handleApi(
      new Request('http://localhost/api/discovery/detail', {
        method: 'POST',
        body: JSON.stringify({ board: 'Example', id: '10001' }),
      }),
      { appToken: 'token', fetcher },
    );
    expect(r.status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
    await expect(
      employerPostingDetail({ board: 'Example', id: '10001' }, async () =>
        Response.json(posting(2)),
      ),
    ).rejects.toThrow('different posting');
  });
  it('does not confuse a source outage or unsupported region with zero job matches in the UI', () => {
    const s = initialState();
    s.discovery.config = cfg({ arbeitnow: true, locations: ['India'] });
    const reports = (status: 'ok' | 'unsupported' | 'unconfigured'): RefreshResult['reports'] => [
      { source: 'test', status, fetched: 0, matched: 0, skipped: 0, message: 'Source message' },
    ];
    for (const [status, title] of [
      ['unsupported', 'No selected source covers this location.'],
      ['unconfigured', 'Search unavailable'],
      ['ok', 'No matches in the sources checked.'],
    ] as const) {
      s.discovery.reports = reports(status);
      s.discovery.lastSearchKey = discoveryQueryKey(effectiveConfig(s));
      const html = renderToStaticMarkup(
        createElement(Discovery, { state: s, busy: false, run: async () => true, save: () => {} }),
      );
      expect(html).toContain(title);
      expect(html).not.toContain('No matching opportunities for India');
    }
    expect(countryCodeForLocation('India')).toBe('IN');
    expect(countryCodeForLocation('United Kingdom')).toBe('GB');
  });
});
