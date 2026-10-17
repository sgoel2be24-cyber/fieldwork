import type { AppState } from './model';
export const discoveryAlarm = 'fieldwork-discovery';
export async function reconcileDiscoveryAlarm(
  s: AppState,
  alarms: Pick<typeof chrome.alarms, 'get' | 'clear' | 'create'>,
  now = Date.now(),
) {
  if (!s.discovery.config.enabled || s.settings.demoMode) {
    await alarms.clear(discoveryAlarm);
    return;
  }
  const minutes = s.discovery.config.intervalMinutes;
  const next = s.discovery.lastAttemptAt
    ? Date.parse(s.discovery.lastAttemptAt) + minutes * 60_000
    : now;
  const alarm = await alarms.get(discoveryAlarm);
  const when = Math.max(now + 1000, next);
  if (!alarm || alarm.periodInMinutes !== minutes || Math.abs(alarm.scheduledTime - when) > 1000)
    await alarms.create(discoveryAlarm, {
      when,
      periodInMinutes: minutes,
    });
}
