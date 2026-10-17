import { z } from 'zod';
import { type Job, uid } from '../src/model';
import { ServiceError } from './fireworks';
export const discoverySchema = z.object({
  provider: z.enum(['greenhouse', 'lever']),
  board: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
  keyword: z.string().max(200).default(''),
});
export async function discoverJobs(
  input: z.infer<typeof discoverySchema>,
  fetcher: typeof fetch = fetch,
): Promise<Job[]> {
  const url =
    input.provider === 'greenhouse'
      ? `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(input.board)}/jobs?content=true`
      : `https://api.lever.co/v0/postings/${encodeURIComponent(input.board)}?mode=json`;
  const res = await fetcher(url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
  if (!res.ok)
    throw new ServiceError('Could not load that company board. Check its board identifier.', 502);
  const data = await res.json();
  const rows = input.provider === 'greenhouse' ? data.jobs : data;
  if (!Array.isArray(rows))
    throw new ServiceError('The company board returned an unexpected format.', 502);
  return rows
    .slice(0, 1000)
    .map((row): Job => ({
      id: uid(),
      title: String(row.title || row.text || ''),
      company: input.board,
      location: String(row.location?.name || row.categories?.location || ''),
      url: String(row.absolute_url || row.hostedUrl || ''),
      description: String(
        row.content ||
          `${row.descriptionPlain || ''}\n${(row.lists || []).map((l: { text: string; content: string }) => `${l.text}\n${l.content}`).join('\n')}`,
      )
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .slice(0, 50000),
      source: input.provider,
      status: 'saved',
      savedAt: new Date().toISOString(),
      note: '',
    }))
    .filter(
      (j) =>
        /^https:\/\//.test(j.url) &&
        (!input.keyword ||
          `${j.title} ${j.location} ${j.description}`
            .toLowerCase()
            .includes(input.keyword.toLowerCase())),
    )
    .slice(0, 100);
}
