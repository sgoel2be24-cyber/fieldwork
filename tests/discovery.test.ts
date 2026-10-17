import { describe, expect, it, vi } from 'vitest';
import { refreshSources } from '../server/search';
import { discoveryConfigSchema } from '../src/discovery-model';
import { discoveryDue, effectiveConfig, mergeDiscovery } from '../src/discovery';
import { initialState, stateSchema, type RefreshResult } from '../src/model';
import { makeJob } from '../src/commands';
import { reconcileDiscoveryAlarm } from '../src/discovery-schedule';
import { handleApi } from '../server/api';
const cfg = (x = {}) => discoveryConfigSchema.parse({ employerNetwork: false, ...x });
const row = (title = 'Operations Manager', url = 'https://example.com/jobs/123') => ({
  title,
  company_name: 'Example',
  location: 'Delhi',
  url,
  description: '<p>Lead the operations team</p>',
});
const result = (url = 'https://example.com/jobs/123'): RefreshResult => ({
  candidates: [
    {
      job: makeJob({ title: 'Operations Manager', url }),
      previewOnly: false,
      firstSeenAt: '2026-10-17T00:00:00.000Z',
      lastSeenAt: '2026-10-17T00:00:00.000Z',
    },
  ],
  reports: [{ source: 'test', status: 'ok', fetched: 1, matched: 1, skipped: 0, message: '' }],
  checkedAt: '2026-10-17T00:00:00.000Z',
});
describe('discovery source adapters', () => {
  it('fetches fixed hosts, filters roles/locations, skips malformed URLs, and deduplicates tracking URLs', async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request) =>
      Response.json({
        data: [
          row(),
          row('Operations Manager', 'https://example.com/jobs/123?utm_source=feed'),
          { ...row('Designer'), description: 'Create visual designs' },
          row('Operations Manager', 'javascript:bad'),
          { ...row(), location: 'Berlin' },
          { ...row(), title: '' },
        ],
      }),
    );
    const r = await refreshSources(cfg({ roles: ['operations'], locations: ['delhi'] }), {
      fetcher,
    });
    expect(fetcher.mock.calls[0][0]).toBe('https://www.arbeitnow.com/api/job-board-api');
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0].job.description).toBe('Lead the operations team');
    expect(r.reports[0]).toMatchObject({ status: 'ok', fetched: 6, matched: 1, skipped: 5 });
  });
  it('preserves working sources when another fails and reports missing web credentials', async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) =>
      String(url).includes('arbeitnow')
        ? Response.json({ data: [row()] })
        : new Response('', { status: 429 }),
    );
    const r = await refreshSources(
      cfg({ webSearch: true, boards: [{ provider: 'lever', board: 'example' }] }),
      { fetcher },
    );
    expect(r.candidates).toHaveLength(1);
    expect(r.reports.map((r) => r.status)).toEqual(['ok', 'error', 'unconfigured']);
    expect(r.reports[1].message).toMatch(/company board/);
    expect(r.reports[2].message).toContain('BRAVE_SEARCH_API_KEY');
  });
  it('searches the index with one bounded request and keeps LinkedIn results as previews', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        web: {
          results: [
            {
              title: 'Operations Manager - Acme',
              url: 'https://www.linkedin.com/jobs/view/123',
              description: 'Search snippet',
            },
            { title: 'Bad link', url: 'http://127.0.0.1/private', description: '' },
          ],
        },
      }),
    );
    const r = await refreshSources(
      cfg({
        arbeitnow: false,
        webSearch: true,
        roles: ['Operations Manager'],
        locations: [],
      }),
      { fetcher, braveKey: 'secret-search-test' },
    );
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(new URL(url).origin).toBe('https://api.search.brave.com');
    expect(new URL(url).searchParams.get('q')).toContain('"Operations Manager"');
    expect(new URL(url).searchParams.get('count')).toBe('20');
    expect(init.headers).toHaveProperty('X-Subscription-Token', 'secret-search-test');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0]).toMatchObject({
      previewOnly: true,
      job: { company: '', source: 'LinkedIn · search preview' },
    });
    expect(JSON.stringify(r)).not.toContain('secret-search-test');
  });
  it('treats shortened descriptions as previews and bounds the response', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        data: Array.from({ length: 101 }, (_, i) => ({
          ...row('Operations Manager', `https://example.com/${i}`),
          description: 'a'.repeat(25000),
        })),
      }),
    );
    const r = await refreshSources(cfg(), { fetcher });
    expect(r.candidates).toHaveLength(100);
    expect(r.candidates[0].previewOnly).toBe(true);
    expect(r.candidates[0].job.description).toHaveLength(15000);
  });
  it('requires authentication and does not fetch for invalid board identifiers', async () => {
    const fetcher = vi.fn();
    const request = (body: unknown, auth = false) =>
      new Request('http://localhost/api/discovery/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(auth ? { Authorization: 'Bearer test-discovery-token' } : {}),
        },
        body: JSON.stringify(body),
      });
    const config = { appToken: 'test-discovery-token', fetcher };
    expect((await handleApi(request(cfg()), config)).status).toBe(401);
    expect(
      (
        await handleApi(
          request({ boards: [{ provider: 'lever', board: '../local' }] }, true),
          config,
        )
      ).status,
    ).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
    const r = await handleApi(request(cfg(), true), {
      ...config,
      fetcher: async () => Response.json({ data: [row()] }),
    });
    expect(r.status).toBe(200);
    expect((await r.json()).candidates).toHaveLength(1);
  });
});
describe('discovery persistence and scheduling', () => {
  it('upgrades existing backups without changing their jobs or enabling discovery', () => {
    const old = initialState();
    const { discovery, ...v1 } = old;
    const parsed = stateSchema.parse(v1);
    expect(parsed.discovery.config.enabled).toBe(false);
    expect(parsed.jobs).toEqual(old.jobs);
  });
  it('retains favorites and application status, updates existing finds, and remembers dismissals', () => {
    const s = initialState();
    mergeDiscovery(s, result());
    const first = s.discovery.inbox[0];
    mergeDiscovery(s, result());
    expect(s.discovery.inbox).toHaveLength(1);
    expect(s.discovery.inbox[0].job.id).toBe(first.job.id);
    expect(s.discovery.lastAdded).toBe(0);
    s.discovery.inbox = []; // Dismissal leaves recent seen history intact.
    mergeDiscovery(s, result());
    expect(s.discovery.inbox).toHaveLength(0);
    s.jobs.push({ ...first.job, status: 'submitted' });
    mergeDiscovery(s, result());
    expect(s.jobs[0].status).toBe('submitted');
    expect(s.discovery.inbox).toHaveLength(0);
    mergeDiscovery(s, result('https://example.com/other'));
    expect(s.discovery.inbox).toHaveLength(1);
    expect(s.jobs).toHaveLength(1);
  });
  it('checks at 10/15 minutes, respects active leases and demo mode, and uses profile preferences', () => {
    const s = initialState();
    const start = Date.parse('2026-10-17T00:00:00Z');
    s.profile.targetRoles = ['Operations'];
    expect(effectiveConfig(s).roles).toEqual(['Operations']);
    expect(discoveryDue(s, start)).toBe(false);
    s.discovery.config.enabled = true;
    s.discovery.config.intervalMinutes = 10;
    s.discovery.lastAttemptAt = new Date(start).toISOString();
    expect(discoveryDue(s, start + 599999)).toBe(false);
    expect(discoveryDue(s, start + 600000)).toBe(true);
    s.discovery.config.intervalMinutes = 15;
    expect(discoveryDue(s, start + 600000)).toBe(false);
    expect(discoveryDue(s, start + 900000)).toBe(true);
    s.discovery.runningUntil = start + 1000000;
    expect(discoveryDue(s, start + 900000)).toBe(false);
    s.discovery.runningUntil = 0;
    s.settings.demoMode = true;
    expect(discoveryDue(s, start + 900000)).toBe(false);
  });
  it('restores missing Chrome alarms after restart, changes intervals, and clears disabled schedules', async () => {
    const s = initialState();
    const alarms = {
      get: vi.fn(async () => undefined),
      create: vi.fn(async () => {}),
      clear: vi.fn(async () => true),
    };
    await reconcileDiscoveryAlarm(s, alarms as unknown as typeof chrome.alarms, 1000);
    expect(alarms.clear).toHaveBeenCalledWith('fieldwork-discovery');
    s.discovery.config.enabled = true;
    await reconcileDiscoveryAlarm(s, alarms as unknown as typeof chrome.alarms, 1000);
    expect(alarms.create).toHaveBeenLastCalledWith('fieldwork-discovery', {
      when: 2000,
      periodInMinutes: 15,
    });
    alarms.get.mockResolvedValue({
      name: 'fieldwork-discovery',
      scheduledTime: 2000,
      periodInMinutes: 15,
    } as never);
    alarms.create.mockClear();
    await reconcileDiscoveryAlarm(s, alarms as unknown as typeof chrome.alarms, 1000);
    expect(alarms.create).not.toHaveBeenCalled();
    s.discovery.config.intervalMinutes = 10;
    await reconcileDiscoveryAlarm(s, alarms as unknown as typeof chrome.alarms, 1000);
    expect(alarms.create).toHaveBeenLastCalledWith('fieldwork-discovery', {
      when: 2000,
      periodInMinutes: 10,
    });
  });
  it('aligns the next Chrome alarm after a manual refresh instead of skipping a whole interval', async () => {
    const s = initialState();
    const now = Date.parse('2026-10-17T00:08:00Z');
    s.discovery.config.enabled = true;
    s.discovery.config.intervalMinutes = 10;
    s.discovery.lastAttemptAt = new Date(now).toISOString();
    const alarms = {
      get: vi.fn(async () => ({
        name: 'fieldwork-discovery',
        scheduledTime: now + 120000,
        periodInMinutes: 10,
      })),
      create: vi.fn(async () => {}),
      clear: vi.fn(async () => true),
    };
    await reconcileDiscoveryAlarm(s, alarms as unknown as typeof chrome.alarms, now);
    expect(alarms.create).toHaveBeenCalledWith('fieldwork-discovery', {
      when: now + 600000,
      periodInMinutes: 10,
    });
  });
});
