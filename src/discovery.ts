import { api } from './api';
import { event, jobKey, refreshResultSchema, type AppState, type RefreshResult } from './model';
import { discoveryConfigSchema, type DiscoveryConfig } from './discovery-model';
import { getState, mutate } from './storage';
import { discoveryQueryKey } from './discovery-filter';
import { discoveryFailure, discoveryStatus } from './discovery-status';

export function effectiveConfig(s: AppState): DiscoveryConfig {
  return {
    ...s.discovery.config,
    roles: s.discovery.config.roles.length
      ? s.discovery.config.roles
      : s.profile.targetRoles
          .filter((s) => s.trim())
          .slice(0, 3)
          .map((s) => s.trim().slice(0, 80)),
    locations: s.discovery.config.locations.length
      ? s.discovery.config.locations
      : s.profile.targetLocations
          .filter((s) => s.trim())
          .slice(0, 3)
          .map((s) => s.trim().slice(0, 80)),
  };
}
export function discoveryDue(s: AppState, now = Date.now()) {
  const d = s.discovery;
  return (
    !s.settings.demoMode &&
    d.config.enabled &&
    d.runningUntil <= now &&
    (!d.lastAttemptAt || now >= Date.parse(d.lastAttemptAt) + d.config.intervalMinutes * 60_000)
  );
}
export function mergeDiscovery(s: AppState, result: RefreshResult) {
  const saved = new Set(s.jobs.map(jobKey));
  const seen = new Set(s.discovery.seen);
  const old = new Map(s.discovery.inbox.map((c) => [jobKey(c.job), c]));
  const fresh = [];
  let added = 0;
  for (const item of result.candidates) {
    const key = jobKey(item.job);
    const existing = old.get(key);
    if (existing) {
      // Refresh the content while retaining the applicant's original discovery time.
      old.set(key, {
        ...item,
        job: { ...item.job, id: existing.job.id },
        firstSeenAt: existing.firstSeenAt,
      });
    } else if (!seen.has(key) && !saved.has(key)) {
      fresh.push(item);
      added++;
    }
    seen.delete(key);
    seen.add(key);
  }
  s.discovery.inbox = [...fresh, ...old.values()]
    .filter((c) => !saved.has(jobKey(c.job)))
    .slice(0, 100);
  s.discovery.seen = [...seen].slice(-3000);
  s.discovery.reports = result.reports;
  s.discovery.lastAdded = added;
  s.discovery.lastFinishedAt = new Date().toISOString();
  s.discovery.lastSearchKey = discoveryQueryKey(effectiveConfig(s));
  s.discovery.error = discoveryFailure(result.reports);
  event(
    s,
    `Discovery checked ${result.reports.length} sources; ${added} new opportunities.${discoveryStatus(result.reports) === 'partial' ? ' Some sources need attention.' : ''}`,
    s.discovery.error ? 'attention' : 'info',
  );
}
let refreshing: Promise<AppState> | undefined;
async function refresh(force: boolean) {
  const state = await getState();
  if (state.settings.demoMode)
    throw new Error('Exit the fictional demo before searching live jobs.');
  if (!force && !discoveryDue(state)) return state;
  if (state.discovery.runningUntil > Date.now()) return state;
  const config = discoveryConfigSchema.parse(effectiveConfig(state));
  if (
    !config.employerNetwork &&
    !config.arbeitnow &&
    !config.webSearch &&
    !config.googleJobs &&
    !config.boards.length
  )
    throw new Error('Select a source before refreshing.');
  const started = Date.now();
  await mutate((s) => {
    s.discovery.lastAttemptAt = new Date(started).toISOString();
    s.discovery.runningUntil = started + 90_000;
    s.discovery.error = '';
  });
  try {
    const result = refreshResultSchema.parse(
      await api<RefreshResult>('/api/discovery/refresh', config),
    );
    return await mutate((s) => {
      // Do not repopulate a reset/imported workspace or mix results from edited searches.
      if (s.discovery.lastAttemptAt !== new Date(started).toISOString()) return;
      if (JSON.stringify(effectiveConfig(s)) !== JSON.stringify(config)) {
        s.discovery.error =
          'Search settings changed during refresh. Refresh again for the new search.';
        return;
      }
      mergeDiscovery(s, result);
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Discovery failed.';
    await mutate((s) => {
      if (s.discovery.lastAttemptAt !== new Date(started).toISOString()) return;
      s.discovery.error = message;
      event(s, `Discovery refresh failed: ${message}`, 'attention');
    });
    throw error;
  } finally {
    await mutate((s) => {
      if (s.discovery.lastAttemptAt === new Date(started).toISOString())
        s.discovery.runningUntil = 0;
    });
  }
}
export async function refreshDiscovery(force = true): Promise<AppState> {
  if (refreshing) return refreshing;
  // Web Locks serializes multiple preview tabs; the extension dispatches through its one worker.
  const operation = () => refresh(force);
  refreshing =
    typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request('fieldwork-discovery', operation)
      : operation();
  try {
    return await refreshing;
  } finally {
    refreshing = undefined;
  }
}
