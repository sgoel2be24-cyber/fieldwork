import { z } from 'zod';
import { discoveryConfigSchema, type DiscoveryConfig } from '../src/discovery-model';
import { jobKey, jobSchema, uid, type Candidate, type Job, type RefreshResult } from '../src/model';
import { discoverJobs } from './discovery';
import { ServiceError } from './fireworks';
import { matchesDiscoveryJob } from '../src/discovery-filter';
import { europeFeedUnsupported } from '../src/geography';
import { employerPostings, starterEmployers, type EmployerBatch } from './smartrecruiters';
import { googleJobPages, type JobIndexConfig } from './google-jobs';
import { portalNames } from '../src/portals';

export const searchSchema = discoveryConfigSchema;
interface SearchConfig extends JobIndexConfig {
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
  type Task = {
    name: string;
    preview: boolean;
    batch?: EmployerBatch;
    index?: Awaited<ReturnType<typeof googleJobPages>>;
    run: () => Promise<(Job | null)[]>;
  };
  const tasks: Task[] = [];
  if (input.googleJobs) {
    const task: Task = {
      name: `Google Jobs · ${input.portals.map((p) => portalNames[p]).join(' / ')} · first 10/query`,
      preview: true,
      run: async () => {
        task.index = await googleJobPages(input, config);
        return task.index.pages.flatMap((p) => p.jobs);
      },
    };
    // Keep bounded index results ahead of larger employer feeds in the shared inbox.
    tasks.push(task);
  }
  if (input.arbeitnow)
    tasks.push({
      name: 'Arbeitnow · Europe · latest 100',
      preview: false,
      run: () => {
        if (europeFeedUnsupported(input.locations))
          throw new ServiceError(
            'Arbeitnow is a Europe-focused feed and does not cover the selected country. Enable Employer network or add a matching employer board.',
            422,
          );
        return arbeitnow(input, config);
      },
    });
  const boards = [
    ...new Map(
      [
        ...(input.employerNetwork
          ? starterEmployers.map((board) => ({ provider: 'smartrecruiters' as const, board }))
          : []),
        ...input.boards,
      ].map((b) => [`${b.provider}/${b.board.toLowerCase()}`, b]),
    ).values(),
  ];
  for (const board of boards) {
    if (board.provider === 'smartrecruiters') {
      const task: Task = {
        name: `SmartRecruiters/${board.board} · public employer postings`,
        preview: true,
        run: async () => {
          task.batch = await employerPostings(board.board, input, config.fetcher);
          return task.batch.jobs;
        },
      };
      tasks.push(task);
    } else
      tasks.push({
        name: `${board.provider}/${board.board} · first 100 postings`,
        preview: false,
        run: () =>
          discoverJobs(
            { ...board, provider: board.provider as 'greenhouse' | 'lever', keyword: '' },
            config.fetcher,
          ),
      });
  }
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
  const outcomes = await Promise.allSettled(tasks.map(async (t) => t.run()));
  outcomes.forEach((result, i) => {
    const task = tasks[i];
    if (result.status === 'rejected') {
      reports.push({
        source: task.name,
        status:
          result.reason instanceof ServiceError && result.reason.status === 422
            ? 'unsupported'
            : result.reason instanceof ServiceError && result.reason.status === 503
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
      skipped = Math.max(
        0,
        (task.index?.pages.reduce((n, p) => n + p.fetched, 0) ??
          task.batch?.fetched ??
          result.value.length) - result.value.length,
      ),
      missingLocation = 0;
    for (const row of result.value) {
      const job = row && normalized(row);
      if (job && input.locations.length && !job.location.trim()) missingLocation++;
      if (!job || !matchesDiscoveryJob(job, input)) {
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
      status:
        task.index?.warning ||
        task.index?.pages.some((p) => p.hasMore) ||
        task.batch?.warning ||
        task.batch?.limited
          ? 'partial'
          : 'ok',
      fetched:
        task.index?.pages.reduce((n, p) => n + p.fetched, 0) ??
        task.batch?.fetched ??
        result.value.length,
      ...(task.batch ? { totalAvailable: task.batch.totalAvailable, pages: task.batch.pages } : {}),
      matched,
      skipped,
      message: task.index
        ? `${task.index.provider} Google Jobs index; ${task.index.pages.length} first page(s) checked, up to 10 jobs per query/location. Only destinations on your selected boards are retained. ${missingLocation ? `${missingLocation} results had no job location. ` : ''}Country is never inferred from the search query. ${task.index.pages.map((p) => `${p.cached ? 'Cached' : 'Fetched'} ${new Date(p.fetchedAt).toISOString()}`).join('; ')}. Six-hour cache; ${task.index.pages.at(-1)?.requests}/${task.index.pages.at(-1)?.limit} backend requests reserved ${task.index.pages.at(-1)?.period === 'lifetime' ? 'under the trial/lifetime cap (no monthly reset)' : 'this UTC month'}. ${task.index.warning} Indexed descriptions require review; these are not direct board crawls or exhaustive results.`
        : task.batch
          ? `Public employer board: ${task.batch.pages} page(s) checked, ${task.batch.totalAvailable} postings reported for this query. ${task.batch.limited ? 'Page/result limits mean coverage is incomplete. ' : ''}${task.batch.warning ? task.batch.warning + ' ' : ''}Role filtering uses titles in listing summaries; the full description loads when saved. This is this employer's board, not all jobs in the country.`
          : task.preview
            ? `Indexed previews from the past week. ${missingLocation ? `${missingLocation} previews lacked a structured job location and were excluded by your location filter. ` : ''}Open and verify the full posting; publication dates and availability are unverified.`
            : 'Checked the latest source response. Only matching records are shown; older pages are outside this refresh.',
    });
  });
  return { candidates, reports, checkedAt };
}
