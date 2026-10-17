import { describe, expect, it, vi } from 'vitest';
import { discoveryConfigSchema } from '../src/discovery-model';
import {
  discoveryQueryKey,
  matchesDiscoveryJob,
  matchingDiscoveryCandidates,
} from '../src/discovery-filter';
import { effectiveConfig, mergeDiscovery } from '../src/discovery';
import { makeJob } from '../src/commands';
import { initialState, type Candidate, type RefreshResult } from '../src/model';
import { refreshSources } from '../server/search';
const config = (input = {}) => discoveryConfigSchema.parse({ employerNetwork: false, ...input });
const candidate = (location: string, source = 'Arbeitnow'): Candidate => ({
  job: makeJob({
    title: 'Operations Manager',
    company: 'example',
    location,
    url: `https://example.com/${encodeURIComponent(location || 'unknown')}`,
    description: 'Manage the operations team',
    source,
  }),
  previewOnly: source.includes('preview'),
  firstSeenAt: '2026-10-17T00:00:00Z',
  lastSeenAt: '2026-10-17T00:00:00Z',
});
const result = (candidates: Candidate[]): RefreshResult => ({
  candidates,
  reports: [
    {
      source: 'test',
      status: 'ok',
      fetched: candidates.length,
      matched: candidates.length,
      skipped: 0,
      message: '',
    },
  ],
  checkedAt: new Date().toISOString(),
});
describe('discovery location regression', () => {
  it('hides cached Berlin jobs immediately for India, including after a zero-result refresh', () => {
    const s = initialState();
    const berlin = candidate('Berlin, Germany');
    const india = candidate('Bengaluru, Karnataka, India');
    mergeDiscovery(s, result([berlin, india]));
    const query = { ...effectiveConfig(s), locations: ['India'] }; // Edited, not saved yet.
    expect(matchingDiscoveryCandidates(s.discovery.inbox, query)).toEqual([india]);
    s.discovery.config.locations = ['India'];
    mergeDiscovery(s, result([]));
    expect(matchingDiscoveryCandidates(s.discovery.inbox, effectiveConfig(s))).toEqual([india]);
    expect(s.discovery.lastSearchKey).toBe(discoveryQueryKey(effectiveConfig(s)));
    expect(s.discovery.lastAdded).toBe(0);
    // Changing a search hides cached finds rather than deleting favorites/history.
    s.discovery.config.locations = ['Berlin'];
    expect(matchingDiscoveryCandidates(s.discovery.inbox, effectiveConfig(s))).toEqual([berlin]);
    expect(s.discovery.inbox).toHaveLength(2);
  });
  it('does not confuse India with Indiana or Indianapolis, or assume worldwide remote is India', () => {
    const query = config({ locations: [' india '] });
    for (const location of [
      'Berlin',
      'Indiana, USA',
      'Indianapolis, USA',
      '',
      'Worldwide · Remote',
    ])
      expect(matchesDiscoveryJob(candidate(location).job, query), location).toBe(false);
    for (const location of ['India', 'INDIA (Remote)', 'Mumbai, India', 'India / Hybrid'])
      expect(matchesDiscoveryJob(candidate(location).job, query), location).toBe(true);
    expect(
      matchesDiscoveryJob(
        { ...candidate('Berlin').job, description: 'We work with customers in India' },
        query,
      ),
    ).toBe(false);
  });
  it('uses profile locations, selected sources and multiple locations when filtering cached results', () => {
    const s = initialState();
    s.profile.targetLocations = ['India', 'United Kingdom'];
    const items = [
      candidate('India'),
      candidate('London, United Kingdom'),
      candidate('Berlin'),
      candidate('India', 'Web search · preview'),
    ];
    expect(matchingDiscoveryCandidates(items, effectiveConfig(s))).toEqual(items.slice(0, 2));
    s.discovery.config.arbeitnow = false;
    s.discovery.config.webSearch = true;
    expect(matchingDiscoveryCandidates(items, effectiveConfig(s))).toEqual([items[3]]);
    expect(
      matchingDiscoveryCandidates(items, { ...effectiveConfig(s), roles: ['Designer'] }),
    ).toEqual([]);
  });
  it('hides unknown-location previews with a location filter but keeps them when location is unrestricted', () => {
    const item = candidate('', 'LinkedIn · search preview');
    expect(
      matchingDiscoveryCandidates([item], config({ webSearch: true, locations: ['India'] })),
    ).toEqual([]);
    expect(matchingDiscoveryCandidates([item], config({ webSearch: true }))).toEqual([item]);
  });
  it('does not label historical source reports as results of edited filters', () => {
    const s = initialState();
    mergeDiscovery(s, result([candidate('Berlin')]));
    const checked = s.discovery.lastSearchKey;
    expect(checked).toBe(discoveryQueryKey(effectiveConfig(s)));
    s.discovery.config.locations = ['India'];
    expect(checked).not.toBe(discoveryQueryKey(effectiveConfig(s)));
  });
  it('applies country filtering to backend feed results with explicit skipped counts', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        data: ['Berlin', 'Indiana', 'Mumbai, India', 'Remote'].map((location, i) => ({
          title: 'Operations Manager',
          company_name: 'Example',
          location,
          url: `https://example.com/${i}`,
          description: 'Lead operations.',
        })),
      }),
    );
    const r = await refreshSources(config({ locations: ['Mumbai'] }), { fetcher });
    expect(r.candidates.map((c) => c.job.location)).toEqual(['Mumbai, India']);
    expect(r.reports[0]).toMatchObject({ fetched: 4, matched: 1, skipped: 3 });
  });
  it('does not pass index previews through as location matches just because the query contains India', async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request) =>
      Response.json({
        web: {
          results: [
            {
              title: 'Operations Manager - Berlin',
              url: 'https://example.com/job',
              description: 'An international company with customers in India.',
            },
          ],
        },
      }),
    );
    const r = await refreshSources(
      config({ arbeitnow: false, webSearch: true, locations: ['India'] }),
      { fetcher, braveKey: 'fixture-key' },
    );
    expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.get('q')).toContain('"India"');
    expect(r.candidates).toEqual([]);
    expect(r.reports[0]).toMatchObject({ fetched: 1, matched: 0, skipped: 1 });
    expect(r.reports[0].message).toContain('lacked a structured job location');
  });
});
