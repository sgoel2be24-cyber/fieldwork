import { z } from 'zod';
import { jobKey, jobSchema, uid, event } from './model';
import { getState, mutate } from './storage';
import { effectiveConfig } from './discovery';
import { matchesDiscoveryJob } from './discovery-filter';
import { portalSchema, portalNames, portalForUrl, portalJobUrl } from './portals';
const captureSchema = z.object({
  portal: portalSchema,
  pageUrl: z.string().url(),
  limited: z.boolean(),
  rows: z
    .array(
      z.object({
        title: z.string().min(1).max(300),
        company: z.string().max(300),
        location: z.string().max(300),
        description: z.string().max(15000),
        url: z.string().url().max(2000),
        full: z.boolean(),
      }),
    )
    .min(1)
    .max(30),
});
export async function importPortalPage(raw: unknown) {
  const input = captureSchema.parse(raw);
  if (portalForUrl(input.pageUrl) !== input.portal)
    throw new Error('Job page source does not match.');
  const checkedAt = new Date().toISOString();
  let added = 0,
    skipped = 0;
  await mutate((s) => {
    if (s.settings.demoMode) throw new Error('Exit the fictional demo before importing real jobs.');
    const config = effectiveConfig(s);
    const saved = new Set(s.jobs.map(jobKey));
    const seen = new Set(s.discovery.seen);
    for (const row of input.rows) {
      const full =
        row.full && row.description.trim().length >= 80 && row.description.length < 15000;
      const url = portalJobUrl(row.url, input.portal);
      if (!url) {
        skipped++;
        continue;
      }
      const job = jobSchema.parse({
        ...row,
        id: uid(),
        url,
        source: `${portalNames[input.portal]} · browser${full ? '' : ' preview'}`,
        status: 'saved',
        savedAt: checkedAt,
        note: '',
      });
      if (!config.portals.includes(input.portal) || !matchesDiscoveryJob(job, config)) {
        skipped++;
        continue;
      }
      const key = jobKey(job);
      const existing = s.discovery.inbox.find((c) => jobKey(c.job) === key);
      if (existing) {
        if (full) {
          existing.job = { ...job, id: existing.job.id };
          existing.previewOnly = false;
        }
        existing.lastSeenAt = checkedAt;
        skipped++;
        continue;
      }
      if (saved.has(key) || seen.has(key)) {
        skipped++;
        continue;
      }
      s.discovery.inbox.unshift({
        job,
        previewOnly: !full,
        firstSeenAt: checkedAt,
        lastSeenAt: checkedAt,
      });
      seen.add(key);
      added++;
    }
    s.discovery.inbox = s.discovery.inbox.slice(0, 100);
    s.discovery.seen = [...seen].slice(-3000);
    event(
      s,
      `${portalNames[input.portal]} browser import: ${added} new finds, ${skipped} filtered/duplicate records.${input.limited ? ' Only the first 30 loaded listings were imported.' : ''}`,
    );
  });
  return { added, skipped, limited: input.limited, state: await getState() };
}
