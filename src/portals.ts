import { z } from 'zod';
export const portalSchema = z.enum(['linkedin', 'naukri', 'indeed']);
export type Portal = z.infer<typeof portalSchema>;
export const portalNames: Record<Portal, string> = {
  linkedin: 'LinkedIn',
  naukri: 'Naukri',
  indeed: 'Indeed',
};
export function portalForUrl(raw: string): Portal | undefined {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return;
    if (/(^|\.)linkedin\.com$/.test(u.hostname)) return 'linkedin';
    if (/(^|\.)naukri\.com$/.test(u.hostname)) return 'naukri';
    if (/(^|\.)indeed\.(com|co\.uk|co\.in|ca|de|fr|com\.au)$/.test(u.hostname)) return 'indeed';
  } catch {
    /* Ignore invalid URLs. */
  }
}
export function portalJobUrl(raw: string, portal?: Portal) {
  const found = portalForUrl(raw);
  if (!found || (portal && found !== portal)) return '';
  const u = new URL(raw);
  if (found === 'linkedin') {
    const id = /\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/.exec(u.pathname)?.[1];
    return id ? `https://www.linkedin.com/jobs/view/${id}/` : '';
  }
  if (found === 'indeed') {
    const id = u.searchParams.get('jk') || u.searchParams.get('vjk');
    return id && /^[a-zA-Z0-9]{8,40}$/.test(id) ? `${u.origin}/viewjob?jk=${id}` : '';
  }
  return /^\/job-listings-[^/]+-\d{8,30}\/?$/.test(u.pathname) ? `${u.origin}${u.pathname}` : '';
}
export function portalSearchUrl(portal: Portal, roles: string[], location = '') {
  const keywords = roles.join(' OR ');
  if (portal === 'linkedin') {
    const u = new URL('https://www.linkedin.com/jobs/search/');
    u.searchParams.set('keywords', keywords);
    if (location) u.searchParams.set('location', location);
    return u.toString();
  }
  if (portal === 'indeed') {
    const u = new URL('https://in.indeed.com/jobs');
    u.searchParams.set('q', keywords);
    if (location) u.searchParams.set('l', location);
    return u.toString();
  }
  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '');
  return `https://www.naukri.com/${encodeURI(slug(roles[0] || ''))}${roles.length ? '-' : ''}jobs${location ? `-in-${encodeURI(slug(location))}` : ''}`;
}
