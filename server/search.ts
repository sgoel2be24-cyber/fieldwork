import { z } from 'zod';
import { discoveryConfigSchema, type DiscoveryConfig } from '../src/discovery-model';
import { jobKey, jobSchema, uid, type Candidate, type Job, type RefreshResult } from '../src/model';
import { discoverJobs } from './discovery';
import { ServiceError } from './fireworks';

export const searchSchema = discoveryConfigSchema;
interface SearchConfig {
  fetcher?: typeof fetch;
  braveKey?: string;
}
const text = (raw: unknown, max: number) =>
  String(raw ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
function normalized(raw: Partial<Job>): Job | null {
  const parsed = jobSchema.safeParse({
    id: uid(),
    company: '',
    location: '',
    description: '',
    status: 'saved',
    note: '',
    savedAt: new Date().toISOString(),
    ...raw,
  });
  if (!parsed.success) return null;
  try {
    const u = new URL(parsed.data.url);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return parsed.data;
  } catch {
    return null;
  }
}
function matches(job: Job, input: DiscoveryConfig) {
  const haystack = `${job.title} ${job.description}`.toLowerCase();
  return (
    (!input.roles.length || input.roles.some((r) => haystack.includes(r.toLowerCase()))) &&
    (!input.locations.length ||
      input.locations.some((l) => job.location.toLowerCase().includes(l.toLowerCase())))
  );
}
async function json(url: string, config: SearchConfig, headers?: Record<string, string>) {
  const res = await (config.fetcher || fetch)(url, {
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
    headers: { Accept: 'application/json', ...headers },
    cache: 'no-store',
  });
  if (!res.ok)
    throw new ServiceError(
      res.status === 429
        ? 'Source rate limit reached. Try again on the next refresh.'
        : `Source returned HTTP ${res.status}.`,
      502,
    );
  return res.json();
}
async function arbeitnow(input: DiscoveryConfig, config: SearchConfig) {
  const data = await json('https://www.arbeitnow.com/api/job-board-api', config);
  if (!Array.isArray(data.data)) throw new ServiceError('Source format changed.', 502);
  return data.data.slice(0, 100).map((r: Record<string, unknown>) =>
    normalized({
      title: text(r.title, 300),
      company: text(r.company_name, 300),
      location: text(r.location, 280) + (r.remote ? ' · Remote' : ''),
      url: String(r.url || ''),
      description: text(r.description, 50000),
      source: 'Arbeitnow',
    }),
  );
}
async function web(input: DiscoveryConfig, config: SearchConfig) {
  if (!config.braveKey)
    throw new ServiceError('Add BRAVE_SEARCH_API_KEY to the backend for broad web search.', 503);
  // One bounded query per refresh, never send the resume or applicant's personal details.
  const quote = (s: string) => `"${s.replace(/["\\]/g, ' ')}"`;
  const roles = input.roles.map(quote).join(' OR ');
  const locations = input.locations.map(quote).join(' OR ');
  const q =
    `${roles ? `(${roles}) ` : ''}${locations ? `(${locations}) ` : ''}(job OR vacancy OR hiring)`.slice(
      0,
      600,
    );
  const u = new URL('https://api.search.brave.com/res/v1/web/search');
  for (const [k, v] of Object.entries({
    q,
    count: '20',
    freshness: 'pw',
    text_decorations: 'false',
    result_filter: 'web',
  }))
    u.searchParams.set(k, v);
  const data = await json(u.toString(), config, { 'X-Subscription-Token': config.braveKey });
  if (data.web !== undefined && !Array.isArray(data.web?.results))
    throw new ServiceError('Search format changed.', 502);
  return (data.web?.results || []).slice(0, 20).map((r: Record<string, unknown>) => {
    let host = '';
    try {
      host = new URL(String(r.url)).hostname;
    } catch {
      /* Drop malformed results. */
    }
    return normalized({
      title: text(r.title, 300),
      company: '',
      location: '',
      url: String(r.url || ''),
      description: text(r.description, 50000),
      source: /(^|\.)linkedin\.com$/.test(host)
        ? 'LinkedIn · search preview'
        : 'Web search · preview',
    });
  });
}
export async function refreshSources(
  input: DiscoveryConfig,
  config: SearchConfig = {},
): Promise<RefreshResult> {
  const checkedAt = new Date().toISOString();
  const tasks: { name: string; preview: boolean; run: () => Promise<(Job | null)[]> }[] = [];
  if (input.arbeitnow)
    tasks.push({
      name: 'Arbeitnow · Europe · latest 100',
      preview: false,
      run: () => arbeitnow(input, config),
    });
  for (const board of input.boards)
    tasks.push({
      name: `${board.provider}/${board.board} · first 100 postings`,
      preview: false,
      run: () => discoverJobs({ ...board, keyword: '' }, config.fetcher),
    });
  if (input.webSearch)
    tasks.push({
      name: 'Web search · indexed pages · first 20',
      preview: true,
      run: () => web(input, config),
    });
  if (!tasks.length) throw new ServiceError('Select at least one discovery source.');
  const candidates: Candidate[] = [],
    reports: RefreshResult['reports'] = [],
    seen = new Set<string>();
  // A bounded batch runs concurrently, so one slow provider cannot block the others.
  const outcomes = await Promise.allSettled(tasks.map((t) => t.run()));
  outcomes.forEach((result, i) => {
    const task = tasks[i];
    if (result.status === 'rejected') {
      reports.push({
        source: task.name,
        status:
          result.reason instanceof ServiceError && result.reason.status === 503
            ? 'unconfigured'
            : 'error',
        fetched: 0,
        matched: 0,
        skipped: 0,
        message:
          result.reason instanceof ServiceError
            ? result.reason.message
            : 'Source unavailable or timed out. Try the next refresh.',
      });
      return;
    }
    let matched = 0,
      skipped = 0;
    for (const row of result.value) {
      const job = row && normalized(row);
      if (!job || (!task.preview && !matches(job, input))) {
        skipped++;
        continue;
      }
      const key = jobKey(job);
      if (seen.has(key) || candidates.length >= 100) {
        skipped++;
        continue;
      }
      matched++;
      seen.add(key);
      const truncated = job.description.length > 15000;
      job.description = job.description.slice(0, 15000);
      candidates.push({
        job,
        previewOnly: task.preview || truncated,
        firstSeenAt: checkedAt,
        lastSeenAt: checkedAt,
      });
    }
    reports.push({
      source: task.name,
      status: 'ok',
      fetched: result.value.length,
      matched,
      skipped,
      message: task.preview
        ? 'Indexed previews from the past week. Open and verify the full posting; publication dates and availability are unverified.'
        : 'Checked the latest source response. Only matching records are shown; older pages are outside this refresh.',
    });
  });
  return { candidates, reports, checkedAt };
}
