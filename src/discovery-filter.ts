import type { DiscoveryConfig } from './discovery-model';
import type { Candidate, Job } from './model';

const words = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
export function matchesDiscoveryJob(job: Job, input: Pick<DiscoveryConfig, 'roles' | 'locations'>) {
  const haystack = `${job.title} ${job.description}`.toLowerCase();
  const location = ` ${words(job.location)} `;
  return (
    (!input.roles.length || input.roles.some((r) => haystack.includes(r.toLowerCase()))) &&
    (!input.locations.length ||
      input.locations.some((l) => {
        const needle = words(l);
        return !!needle && location.includes(` ${needle} `);
      }))
  );
}
export function selectedDiscoverySource(candidate: Candidate, config: DiscoveryConfig) {
  const job = candidate.job;
  if (job.source === 'Arbeitnow') return config.arbeitnow;
  if (['greenhouse', 'lever'].includes(job.source))
    return config.boards.some(
      (b) => b.provider === job.source && b.board.toLowerCase() === job.company.toLowerCase(),
    );
  if (job.source === 'Web search · preview' || job.source === 'LinkedIn · search preview')
    return config.webSearch;
  return false;
}
export function matchingDiscoveryCandidates(inbox: Candidate[], config: DiscoveryConfig) {
  return inbox.filter(
    (c) => selectedDiscoverySource(c, config) && matchesDiscoveryJob(c.job, config),
  );
}
export function discoveryQueryKey(config: DiscoveryConfig) {
  return JSON.stringify({
    roles: config.roles.map(words).sort(),
    locations: config.locations.map(words).sort(),
    arbeitnow: config.arbeitnow,
    webSearch: config.webSearch,
    boards: config.boards.map((b) => `${b.provider}/${b.board.toLowerCase()}`).sort(),
  });
}
