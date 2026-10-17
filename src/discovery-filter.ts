import type { DiscoveryConfig } from './discovery-model';
import type { Candidate, Job } from './model';
import { normalizeLocation, countryCodeForLocation, countryName } from './geography';
import { portalForUrl } from './portals';

const words = normalizeLocation;
export function matchesDiscoveryJob(job: Job, input: Pick<DiscoveryConfig, 'roles' | 'locations'>) {
  const haystack = `${job.title} ${job.description}`.toLowerCase();
  const location = ` ${words(job.location)} `;
  return (
    (!input.roles.length || input.roles.some((r) => haystack.includes(r.toLowerCase()))) &&
    (!input.locations.length ||
      input.locations.some((l) => {
        const needle = words(countryName(countryCodeForLocation(l)) || l);
        return !!needle && location.includes(` ${needle} `);
      }))
  );
}
export function selectedDiscoverySource(candidate: Candidate, config: DiscoveryConfig) {
  const job = candidate.job;
  if (job.source.endsWith(' · Google Jobs') || job.source.includes(' · browser')) {
    const portal = portalForUrl(job.url);
    return (
      !!portal &&
      config.portals.includes(portal) &&
      (!job.source.endsWith(' · Google Jobs') || config.googleJobs)
    );
  }
  if (job.source === 'smartrecruiters') {
    const board = new URL(job.url).pathname.split('/')[1]?.toLowerCase();
    return (
      (config.employerNetwork && ['freshworks', 'boschgroup'].includes(board)) ||
      config.boards.some((b) => b.provider === 'smartrecruiters' && b.board.toLowerCase() === board)
    );
  }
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
    employerNetwork: config.employerNetwork,
    arbeitnow: config.arbeitnow,
    webSearch: config.webSearch,
    googleJobs: config.googleJobs,
    portals: [...config.portals].sort(),
    boards: config.boards.map((b) => `${b.provider}/${b.board.toLowerCase()}`).sort(),
  });
}
