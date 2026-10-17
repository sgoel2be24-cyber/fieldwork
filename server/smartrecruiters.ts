import { z } from 'zod';
import { uid, jobSchema, type Job } from '../src/model';
import type { DiscoveryConfig } from '../src/discovery-model';
import { countryCodeForLocation, locationLabel } from '../src/geography';
import { ServiceError } from './fireworks';
export const starterEmployers = ['Freshworks', 'BoschGroup'] as const;
export const postingDetailSchema = z.object({
  board: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
  id: z.string().regex(/^[a-zA-Z0-9-]{1,80}$/),
});
const plain = (raw: unknown) =>
  String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
let nextRequest = 0;
async function read(board: string, tail: string, fetcher: typeof fetch) {
  const wait = Math.max(0, nextRequest - Date.now());
  nextRequest = Math.max(nextRequest, Date.now()) + 150;
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  const url = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board)}/postings${tail}`;
  const res = await fetcher(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
    redirect: 'error',
    cache: 'no-store',
  });
  if (!res.ok)
    throw new ServiceError(
      res.status === 404
        ? 'Employer board or posting is no longer available.'
        : `Employer API returned HTTP ${res.status}. Try the next refresh.`,
      502,
    );
  return res.json();
}
function normalize(row: Record<string, any>, board: string, detail = false): Job | null {
  if (!postingDetailSchema.safeParse({ board, id: String(row.id || '') }).success) return null;
  const sections = detail
    ? (Object.values(row.jobAd?.sections || {}) as { title?: string; text?: string }[])
    : [];
  const description = sections
    .map((s) => `${plain(s.title)}\n${plain(s.text)}`)
    .join('\n\n')
    .slice(0, 50000);
  const parsed = jobSchema.safeParse({
    id: uid(),
    title: plain(row.name).slice(0, 300),
    company: plain(row.company?.name || board).slice(0, 300),
    location: locationLabel(row.location || {}),
    url: `https://jobs.smartrecruiters.com/${encodeURIComponent(board)}/${encodeURIComponent(String(row.id))}`,
    description,
    source: 'smartrecruiters',
    savedAt: new Date().toISOString(),
    status: 'saved',
    note: '',
  });
  return parsed.success ? parsed.data : null;
}
export interface EmployerBatch {
  jobs: Job[];
  fetched: number;
  pages: number;
  totalAvailable: number;
  limited: boolean;
  warning: string;
}
export async function employerPostings(
  board: string,
  input: DiscoveryConfig,
  fetcher: typeof fetch = fetch,
): Promise<EmployerBatch> {
  postingDetailSchema.shape.board.parse(board);
  const selectors = input.locations.length
    ? input.locations.map((l) => {
        const country = countryCodeForLocation(l);
        return country
          ? { country: country.toLowerCase() }
          : /^remote$/i.test(l)
            ? {}
            : {
                city: l.replace(/\bbangalore\b/i, 'Bengaluru').replace(/\bgurgaon\b/i, 'Gurugram'),
              };
      })
    : [{}];
  const queries = [...new Map(selectors.map((s) => [JSON.stringify(s), s])).values()];
  const batch: EmployerBatch = {
    jobs: [],
    fetched: 0,
    pages: 0,
    totalAvailable: 0,
    limited: false,
    warning: '',
  };
  const seen = new Set<string>();
  try {
    for (const selector of queries) {
      let offset = 0,
        total = Infinity,
        queryPages = 0;
      while (
        offset < total &&
        batch.pages < 3 &&
        queryPages < Math.max(1, Math.floor(3 / queries.length))
      ) {
        const params = new URLSearchParams({ limit: '100', offset: String(offset) });
        for (const [key, value] of Object.entries(selector)) if (value) params.set(key, value);
        if (input.roles.length === 1) params.set('q', input.roles[0]);
        const data = await read(board, `?${params}`, fetcher);
        if (
          !Array.isArray(data.content) ||
          !Number.isFinite(data.totalFound) ||
          data.totalFound < 0
        )
          throw new ServiceError('Employer API returned an unexpected format.', 502);
        total = data.totalFound;
        if (!offset) batch.totalAvailable += total;
        batch.pages++;
        queryPages++;
        const rows = data.content.slice(0, 100);
        batch.fetched += rows.length;
        for (const row of rows) {
          const job = normalize(row, board);
          if (job && !seen.has(job.url)) {
            seen.add(job.url);
            batch.jobs.push(job);
          }
        }
        if (!rows.length) break;
        offset += rows.length;
      }
      if (offset < total) batch.limited = true;
      if (batch.pages >= 3) {
        if (queries.length > 1) batch.limited = true;
        break;
      }
    }
  } catch (error) {
    if (!batch.pages) throw error;
    batch.limited = true;
    batch.warning =
      error instanceof ServiceError ? error.message : 'Further pages could not be checked.';
  }
  return batch;
}
export async function employerPostingDetail(
  input: z.infer<typeof postingDetailSchema>,
  fetcher: typeof fetch = fetch,
) {
  const { board, id } = postingDetailSchema.parse(input);
  const row = await read(board, `/${encodeURIComponent(id)}`, fetcher);
  if (String(row.id) !== id)
    throw new ServiceError('The employer returned a different posting.', 502);
  const job = normalize(row, board, true);
  if (!job || job.description.trim().length < 80)
    throw new ServiceError(
      'The full job description is unavailable. Open the employer listing to review it.',
      502,
    );
  return job;
}
