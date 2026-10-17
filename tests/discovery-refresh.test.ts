import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getState, writeLocal } from '../src/storage';
import { handleCommand } from '../src/commands';
import { refreshDiscovery } from '../src/discovery';
import { initialState, type AppState } from '../src/model';
import { handleApi } from '../server/api';
let data: Map<string, string>;
beforeEach(() => {
  data = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
  });
  vi.stubGlobal('window', { dispatchEvent: () => true });
});
afterEach(() => vi.unstubAllGlobals());
const setup = async () => {
  const s = initialState();
  s.discovery.config.enabled = true;
  s.discovery.config.employerNetwork = false;
  s.profile.targetRoles = ['Operations'];
  await writeLocal('state', s);
  await handleCommand({
    type: 'CONNECTION',
    payload: {
      apiUrl: 'http://127.0.0.1:4317',
      appToken: 'pairing-test',
      supabaseKey: '',
      supabaseUrl: '',
    },
  });
};
describe('refresh coordinator through authenticated backend', () => {
  it('stores new finds, coalesces overlapping manual/automatic runs, and does not submit or duplicate jobs', async () => {
    await setup();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const provider = vi.fn(async () => {
      await wait;
      return Response.json({
        data: [
          {
            title: 'Operations Manager',
            company_name: 'Example',
            location: 'Remote',
            description: 'Lead the team',
            url: 'https://example.com/role',
          },
        ],
      });
    });
    const network = vi.fn(async (url: string, init: RequestInit) =>
      handleApi(new Request(url, init), { appToken: 'pairing-test', fetcher: provider }),
    );
    vi.stubGlobal('fetch', network);
    const one = handleCommand({ type: 'DISCOVERY_REFRESH' });
    const two = refreshDiscovery(false);
    release();
    await Promise.all([one, two]);
    expect(network).toHaveBeenCalledTimes(1);
    expect(network.mock.calls[0][1].headers).toHaveProperty('Authorization', 'Bearer pairing-test');
    let s = await getState();
    expect(s.discovery.inbox).toHaveLength(1);
    expect(s.discovery.runningUntil).toBe(0);
    expect(s.jobs).toHaveLength(0);
    expect(s.receipts).toHaveLength(0);
    expect(s.discovery.config.enabled).toBe(true);
    await refreshDiscovery(false); // Not due yet.
    expect(network).toHaveBeenCalledTimes(1);
    await handleCommand({ type: 'ADD_JOBS', payload: [s.discovery.inbox[0].job] });
    await handleCommand({ type: 'DISCOVERY_REFRESH' });
    s = await getState();
    expect(s.discovery.inbox).toHaveLength(0);
    expect(s.jobs).toHaveLength(1);
    expect(s.discovery.lastAdded).toBe(0);
  });
  it('retains prior inbox on outage and releases the lease without immediate scheduled retries', async () => {
    await setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('Backend offline');
      }),
    );
    await expect(refreshDiscovery()).rejects.toThrow('Backend offline');
    const s = await getState();
    expect(s.discovery.error).toBe('Backend offline');
    expect(s.discovery.lastAttemptAt).not.toBe('');
    expect(s.discovery.runningUntil).toBe(0);
    await refreshDiscovery(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('requires a complete description before promoting an indexed preview', async () => {
    const s = initialState();
    await expect(
      handleCommand({
        type: 'ADD_JOBS',
        payload: [
          {
            id: 'preview',
            title: 'Manager',
            company: '',
            location: '',
            url: 'https://example.com/job',
            description: 'A short search snippet',
            source: 'Web search · preview',
            status: 'saved',
            savedAt: new Date().toISOString(),
          },
        ],
      }),
    ).rejects.toThrow(/full job description/);
    expect((await getState()).jobs).toEqual(s.jobs);
  });
  it('does not repopulate a workspace that was reset during an in-flight refresh', async () => {
    await setup();
    let release!: () => void;
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal('fetch', async () => {
      entered();
      await wait;
      return Response.json({
        candidates: [],
        reports: [
          { source: 'test', status: 'ok', fetched: 0, matched: 0, skipped: 0, message: '' },
        ],
        checkedAt: new Date().toISOString(),
      });
    });
    const pending = refreshDiscovery();
    await enteredPromise;
    await handleCommand({ type: 'RESET' });
    release();
    await pending;
    const s = await getState();
    expect(s.discovery.lastAttemptAt).toBe('');
    expect(s.discovery.reports).toEqual([]);
    expect(s.discovery.inbox).toEqual([]);
    expect(s.discovery.config.enabled).toBe(false);
  });
  it('disables discovery and clears the local running lease when restoring a backup', async () => {
    await setup();
    const s: AppState = await getState();
    s.discovery.runningUntil = Date.now() + 90000;
    await handleCommand({ type: 'IMPORT', payload: s });
    const restored = await getState();
    expect(restored.discovery.config.enabled).toBe(false);
    expect(restored.discovery.runningUntil).toBe(0);
  });
});
