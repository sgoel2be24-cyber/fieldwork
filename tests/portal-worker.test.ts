import { afterEach, expect, it, vi } from 'vitest';
import { initialState } from '../src/model';
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
it('remembers the explicit toolbar tab and imports from it after opening the full extension workspace', async () => {
  const state = initialState();
  state.discovery.config.locations = ['India'];
  const local: Record<string, unknown> = { state },
    session: Record<string, unknown> = {};
  let action: (tab: chrome.tabs.Tab) => void = () => {};
  let message: (command: unknown, sender: unknown, reply: (v: any) => void) => boolean = () =>
    false;
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const url = 'https://www.linkedin.com/jobs/search/?location=India';
  const execute = vi.fn(async (input: { target: { tabId: number }; func: Function }) => {
    expect(input.target.tabId).toBe(42);
    expect(input.func.name).toBe('collectPortalPage');
    return [
      {
        result: {
          portal: 'linkedin',
          pageUrl: url,
          limited: false,
          rows: [
            {
              title: 'Head of Operations',
              company: 'Example',
              location: 'Delhi, India',
              description: '',
              full: false,
              url: 'https://www.linkedin.com/jobs/view/12345/',
            },
          ],
        },
      },
    ];
  });
  vi.stubGlobal('chrome', {
    runtime: {
      id,
      getURL: (p: string) => `chrome-extension://${id}/${p}`,
      onMessage: {
        addListener: (fn: typeof message) => {
          message = fn;
        },
      },
      onStartup: { addListener: vi.fn() },
    },
    action: {
      onClicked: {
        addListener: (fn: typeof action) => {
          action = fn;
        },
      },
    },
    sidePanel: { open: vi.fn(async () => {}) },
    tabs: {
      query: vi.fn(async () => [{ id: 99, url: `chrome-extension://${id}/index.html` }]),
      get: vi.fn(async (tabId: number) => ({ id: tabId, url })),
      onActivated: { addListener: vi.fn() },
    },
    scripting: { executeScript: execute },
    storage: {
      local: {
        get: async (k: string) => ({ [k]: local[k] }),
        set: async (v: object) => Object.assign(local, v),
        setAccessLevel: vi.fn(async () => {}),
      },
      session: {
        get: async (k: string) => ({ [k]: session[k] }),
        set: async (v: object) => Object.assign(session, v),
      },
      onChanged: { addListener: vi.fn() },
    },
    alarms: {
      onAlarm: { addListener: vi.fn() },
      get: vi.fn(async () => undefined),
      clear: vi.fn(async () => true),
      create: vi.fn(async () => {}),
    },
  });
  await import('../src/background');
  action({ id: 42, url } as chrome.tabs.Tab);
  const reply = await new Promise<any>((resolve) => {
    expect(
      message(
        { type: 'CAPTURE_PORTAL' },
        { id, url: `chrome-extension://${id}/index.html` },
        resolve,
      ),
    ).toBe(true);
  });
  expect(reply.ok).toBe(true);
  expect(reply.data.added).toBe(1);
  expect(execute).toHaveBeenCalledTimes(1);
  expect((local.state as ReturnType<typeof initialState>).receipts).toEqual([]);
});
