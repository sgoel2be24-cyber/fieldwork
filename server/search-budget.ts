import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { jobSchema } from '../src/model';
import { ServiceError } from './fireworks';
const batchSchema = z.object({
  jobs: z.array(jobSchema).max(10),
  fetched: z.number(),
  hasMore: z.boolean(),
});
export type IndexPage = z.infer<typeof batchSchema>;
const storeSchema = z.object({
  month: z.string(),
  requests: z.number().int().nonnegative(),
  cache: z.record(z.string(), z.object({ at: z.number(), page: batchSchema })),
});
// One local backend process serializes reservations and writes before requesting the provider.
export class SearchBudget {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(
    private file: string,
    private limit = 200,
    private ttlMs = 6 * 60 * 60_000,
    private period: 'month' | 'lifetime' = 'month',
  ) {}
  run(query: string, load: () => Promise<IndexPage>, now = Date.now()) {
    const task = this.chain.then(async () => {
      const month =
        this.period === 'lifetime' ? 'lifetime' : new Date(now).toISOString().slice(0, 7);
      let state: z.infer<typeof storeSchema> = { month, requests: 0, cache: {} };
      try {
        state = storeSchema.parse(JSON.parse(await readFile(this.file, 'utf8')));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
          throw new ServiceError(
            'Search usage file could not be read. Restore it before making more provider requests.',
            503,
          );
      }
      if (state.month !== month) state = { month, requests: 0, cache: {} };
      const key = createHash('sha256').update(query).digest('hex');
      const existing = state.cache[key];
      if (existing && now >= existing.at && now - existing.at < this.ttlMs)
        return {
          ...existing.page,
          cached: true,
          fetchedAt: existing.at,
          requests: state.requests,
          limit: this.limit,
          period: this.period,
        };
      if (state.requests >= this.limit)
        throw new ServiceError(
          `Google Jobs ${this.period === 'lifetime' ? 'trial/lifetime' : 'monthly'} request cap reached (${this.limit}). Employer feeds and browser imports remain available.`,
          503,
        );
      const persist = async () => {
        await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
        await writeFile(this.file + '.tmp', JSON.stringify(state), { mode: 0o600 });
        await rename(this.file + '.tmp', this.file);
      };
      state.requests++;
      await persist();
      const page = batchSchema.parse(await load());
      state.cache[key] = { at: now, page };
      state.cache = Object.fromEntries(
        Object.entries(state.cache)
          .filter(([, v]) => now - v.at < this.ttlMs)
          .sort((a, b) => b[1].at - a[1].at)
          .slice(0, 20),
      );
      await persist();
      return {
        ...page,
        cached: false,
        fetchedAt: now,
        requests: state.requests,
        limit: this.limit,
        period: this.period,
      };
    });
    this.chain = task.catch(() => {});
    return task;
  }
}
export type BudgetPage = IndexPage & {
  cached: boolean;
  fetchedAt: number;
  requests: number;
  limit: number;
  period: 'month' | 'lifetime';
};
