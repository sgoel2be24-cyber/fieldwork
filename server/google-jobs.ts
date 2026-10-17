import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { jobSchema, uid, type Job } from '../src/model';
import type { DiscoveryConfig } from '../src/discovery-model';
import { countryCodeForLocation } from '../src/geography';
import { portalForUrl, portalJobUrl, portalNames } from '../src/portals';
import { ServiceError } from './fireworks';
import { SearchBudget, type BudgetPage, type IndexPage } from './search-budget';
const defaultBudget = new SearchBudget(resolve('.local/serpapi-usage.json'));
const searchApiBudget = new SearchBudget(
  resolve('.local/searchapi-usage.json'),
  90,
  6 * 60 * 60_000,
  'lifetime',
);
export interface JobIndexConfig {
  serpApiKey?: string;
  searchApiKey?: string;
  indexBudget?: SearchBudget;
  fetcher?: typeof fetch;
}
const clean = (v: unknown, max: number) =>
  typeof v === 'string'
    ? v
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : '';
export function indexPosting(row: unknown, input: DiscoveryConfig): Job | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  const options = [
    ...(Array.isArray(r.apply_options) ? r.apply_options : []),
    ...(Array.isArray(r.apply_links) ? r.apply_links : []),
    ...(typeof r.apply_link === 'string' ? [{ link: r.apply_link }] : []),
  ];
  // Source identity comes from the actual destination host, never a publisher label.
  for (const option of options) {
    if (!option || typeof option !== 'object') continue;
    const raw = (option as Record<string, unknown>).link;
    if (typeof raw !== 'string') continue;
    const portal = portalForUrl(raw);
    const url = portalJobUrl(raw, portal);
    if (!portal || !input.portals.includes(portal) || !url) continue;
    const job = jobSchema.safeParse({
      id: uid(),
      title: clean(r.title, 300),
      company: clean(r.company_name, 300),
      location: clean(r.location, 300),
      description: clean(r.description, 15000),
      url,
      source: `${portalNames[portal]} · Google Jobs`,
      status: 'saved',
      note: '',
      savedAt: new Date().toISOString(),
    });
    if (job.success) return job.data;
  }
  return null;
}
export async function googleJobPages(input: DiscoveryConfig, config: JobIndexConfig) {
  const searchApi = !!config.searchApiKey;
  const key = config.searchApiKey || config.serpApiKey;
  const provider = searchApi ? 'SearchApi.io' : 'SerpApi';
  if (!key)
    throw new ServiceError(
      'Connect SEARCHAPI_API_KEY (SearchApi.io) or SERPAPI_API_KEY (SerpApi) on the backend for indexed job discovery. These are different providers. Browser imports do not need a key.',
      503,
    );
  if (!input.portals.length) throw new ServiceError('Select at least one job board.', 422);
  const locations = input.locations.length ? input.locations : [''];
  const pages: BudgetPage[] = [];
  let warning = '';
  for (const location of locations) {
    const q = `${input.roles.length ? input.roles.map((r) => `"${r.replace(/["\\]/g, ' ')}"`).join(' OR ') : 'jobs'}${location ? ` in ${location}` : ''}`;
    const params = new URLSearchParams({
      engine: 'google_jobs',
      q,
      hl: 'en',
    });
    if (!searchApi) {
      params.set('no_cache', 'true');
      params.set('output', 'json');
    }
    const country = countryCodeForLocation(location);
    if (country) params.set('gl', country === 'GB' ? 'uk' : country.toLowerCase());
    if (location && !/^remote$/i.test(location)) params.set('location', location);
    // Hash the key namespace; neither the key nor provider search metadata enter the usage file.
    const namespace = createHash('sha256').update(key).digest('hex');
    const query = `${provider}/${namespace}/${params}/${[...input.portals].sort().join(',')}`;
    try {
      pages.push(
        await (config.indexBudget || (searchApi ? searchApiBudget : defaultBudget)).run(
          query,
          async (): Promise<IndexPage> => {
            const u = new URL(
              searchApi
                ? 'https://www.searchapi.io/api/v1/search'
                : 'https://serpapi.com/search.json',
            );
            u.search = params.toString();
            if (!searchApi) u.searchParams.set('api_key', key);
            let res: Response;
            try {
              res = await (config.fetcher || fetch)(u.toString(), {
                redirect: 'error',
                cache: 'no-store',
                headers: searchApi
                  ? { Authorization: `Bearer ${key}`, Accept: 'application/json' }
                  : { Accept: 'application/json' },
                signal: AbortSignal.timeout(15000),
              });
            } catch {
              throw new ServiceError(
                `${provider} Google Jobs provider could not be reached. Try later; automatic rapid retries are disabled.`,
                502,
              );
            }
            if (!res.ok)
              throw new ServiceError(
                res.status === 401 || res.status === 403
                  ? `${provider} rejected the API key. Check that it belongs to this provider.`
                  : res.status === 429
                    ? 'Google Jobs provider quota or rate limit reached.'
                    : `Google Jobs provider returned HTTP ${res.status}.`,
                502,
              );
            const data = await res.json();
            if (!data || typeof data !== 'object')
              throw new ServiceError('Google Jobs provider response format changed.', 502);
            const records = searchApi ? data.jobs : data.jobs_results;
            if (data.error || !Array.isArray(records))
              throw new ServiceError(
                'Google Jobs provider did not return a valid job list. Check the provider dashboard; this is not a zero-job result.',
                502,
              );
            const rows = records.slice(0, 10);
            return {
              jobs: rows
                .map((r: unknown) => indexPosting(r, input))
                .filter((j: Job | null): j is Job => !!j),
              fetched: rows.length,
              hasMore: !!(searchApi
                ? data.pagination?.next_page_token
                : data.serpapi_pagination?.next_page_token),
            };
          },
        ),
      );
    } catch (e) {
      if (!pages.length) throw e;
      warning = e instanceof ServiceError ? e.message : 'Further locations could not be checked.';
      break;
    }
  }
  return { pages, warning, provider };
}
