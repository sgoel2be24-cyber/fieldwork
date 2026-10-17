import type { RefreshResult } from './model';
export function discoveryStatus(reports: RefreshResult['reports']) {
  if (!reports.length) return 'not_checked';
  const completed = reports.filter((r) => r.status === 'ok' || r.status === 'partial');
  if (!completed.length)
    return reports.every((r) => r.status === 'unsupported') ? 'unsupported' : 'unavailable';
  if (reports.some((r) => ['error', 'unconfigured', 'partial'].includes(r.status)))
    return 'partial';
  return 'checked';
}
export function discoveryFailure(reports: RefreshResult['reports']) {
  const status = discoveryStatus(reports);
  if (status === 'unsupported')
    return 'No selected source covers this location. Enable Employer network or add a matching employer board.';
  if (status === 'unavailable')
    return `Search unavailable. ${reports.find((r) => r.status === 'error' || r.status === 'unconfigured')?.message || 'No source completed.'}`;
  return '';
}
