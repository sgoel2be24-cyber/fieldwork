// This function is serialized by chrome.scripting; keep every browser helper inside it.
// It reads loaded job elements only. No fetches, scrolling, clicks, cookies or account fields.
export function collectPortalPage() {
  const host = location.hostname;
  const portal = /(^|\.)linkedin\.com$/.test(host)
    ? 'linkedin'
    : /(^|\.)naukri\.com$/.test(host)
      ? 'naukri'
      : /(^|\.)indeed\.(com|co\.uk|co\.in|ca|de|fr|com\.au)$/.test(host)
        ? 'indeed'
        : '';
  if (!portal || location.protocol !== 'https:')
    throw new Error('Open a LinkedIn, Naukri or Indeed job page first.');
  if (/\/(login|checkpoint|authwall|signin)(\/|$)/i.test(location.pathname))
    throw new Error('Finish signing in yourself, then open the job results and import again.');
  const visible = (e: Element) => {
    const s = getComputedStyle(e);
    return (
      e.getClientRects().length > 0 &&
      s.display !== 'none' &&
      s.visibility !== 'hidden' &&
      !e.closest('[aria-hidden="true"]')
    );
  };
  if (
    [
      ...document.querySelectorAll(
        'iframe[src*="captcha"], #challenge-running, [name="captcha"], [data-testid="challenge-page"]',
      ),
    ].some(visible)
  )
    throw new Error(
      'This page requires human verification. Complete it yourself before importing.',
    );
  const clean = (v: unknown, max = 300) =>
    typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
  const text = (root: ParentNode, selectors: string, max = 300) => {
    for (const e of root.querySelectorAll(selectors))
      if (visible(e)) return clean((e as HTMLElement).innerText || e.textContent, max);
    return '';
  };
  const canonical = (raw: string) => {
    try {
      const u = new URL(raw, location.href);
      if (u.protocol !== 'https:' || u.username || u.password) return '';
      if (portal === 'linkedin' && /(^|\.)linkedin\.com$/.test(u.hostname)) {
        const id = /\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/.exec(u.pathname)?.[1];
        return id ? `https://www.linkedin.com/jobs/view/${id}/` : '';
      }
      if (
        portal === 'indeed' &&
        /(^|\.)indeed\.(com|co\.uk|co\.in|ca|de|fr|com\.au)$/.test(u.hostname)
      ) {
        const id = u.searchParams.get('jk') || u.searchParams.get('vjk');
        return id && /^[a-zA-Z0-9]{8,40}$/.test(id) ? `${u.origin}/viewjob?jk=${id}` : '';
      }
      if (
        portal === 'naukri' &&
        /(^|\.)naukri\.com$/.test(u.hostname) &&
        /^\/job-listings-[^/]+-\d{8,30}\/?$/.test(u.pathname)
      )
        return `${u.origin}${u.pathname}`;
    } catch {
      /* Drop malformed job links. */
    }
    return '';
  };
  const rows: {
    title: string;
    company: string;
    location: string;
    description: string;
    url: string;
    full: boolean;
  }[] = [];
  const add = (r: (typeof rows)[number]) => {
    const url = canonical(r.url);
    if (!url || !r.title) return;
    const index = rows.findIndex((v) => v.url === url);
    if (index >= 0) {
      if (r.full) rows[index] = { ...r, url };
    } else if (rows.length < 30) rows.push({ ...r, url });
  };
  let detailUrl = canonical(location.href);
  if (portal === 'linkedin') {
    const id = new URL(location.href).searchParams.get('currentJobId');
    if (id && /^\d+$/.test(id)) detailUrl = `https://www.linkedin.com/jobs/view/${id}/`;
  }
  // Prefer structured JobPosting metadata; never use unrelated hydration/account data.
  const walk = (raw: unknown, depth = 0) => {
    if (depth > 4 || !raw || typeof raw !== 'object') return;
    if (Array.isArray(raw)) {
      raw.slice(0, 50).forEach((v) => walk(v, depth + 1));
      return;
    }
    const j = raw as Record<string, any>;
    const types = Array.isArray(j['@type']) ? j['@type'] : [j['@type']];
    if (types.includes('JobPosting')) {
      const addresses = (Array.isArray(j.jobLocation) ? j.jobLocation : [j.jobLocation]).slice(
        0,
        5,
      );
      const label =
        addresses
          .map((l: any) => {
            const a = l?.address || {};
            let country =
              typeof a.addressCountry === 'object' ? a.addressCountry?.name : a.addressCountry;
            if (typeof country === 'string' && /^[a-z]{2}$/i.test(country))
              country = new Intl.DisplayNames(['en'], { type: 'region' }).of(country.toUpperCase());
            return [a.addressLocality, a.addressRegion, country]
              .filter((v) => typeof v === 'string')
              .join(', ');
          })
          .filter(Boolean)
          .join(' / ') || (j.jobLocationType === 'TELECOMMUTE' ? 'Remote' : '');
      const box = document.createElement('textarea');
      box.innerHTML = (typeof j.description === 'string' ? j.description : '').replace(
        /<[^>]*>/g,
        ' ',
      );
      const description = clean(box.value, 15000);
      add({
        title: clean(j.title),
        company: clean(j.hiringOrganization?.name),
        location: clean(label),
        description,
        url: typeof j.url === 'string' ? j.url : detailUrl,
        full: description.length >= 80 && description.length < 15000,
      });
    }
    if (j['@graph']) walk(j['@graph'], depth + 1);
  };
  for (const script of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(
    0,
    20,
  )) {
    if ((script.textContent || '').length > 500000) continue;
    try {
      walk(JSON.parse(script.textContent || '{}'));
    } catch {
      /* Continue to job elements. */
    }
  }
  const selectors =
    portal === 'linkedin'
      ? {
          cards:
            '.job-card-container, .base-card, .base-search-card, li.scaffold-layout__list-item',
          link: 'a[href*="/jobs/view/"]',
          title: '.job-card-list__title, .job-card-list__title--link, .base-search-card__title',
          company:
            '.job-card-container__primary-description, .artdeco-entity-lockup__subtitle, .base-search-card__subtitle',
          location:
            '.job-card-container__metadata-item, .artdeco-entity-lockup__caption, .job-search-card__location',
          detailTitle:
            '.job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title, .top-card-layout__title',
          detailCompany:
            '.job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name, .topcard__org-name-link',
          detailLocation: '.jobs-unified-top-card__bullet, .topcard__flavor--bullet',
          description: '.jobs-description__content, .show-more-less-html__markup',
        }
      : portal === 'indeed'
        ? {
            cards: '.job_seen_beacon, .cardOutline, .tapItem',
            link: 'a.jcs-JobTitle, h2.jobTitle a, a[href*="jk="]',
            title: 'h2.jobTitle, a.jcs-JobTitle',
            company: '[data-testid="company-name"], .companyName',
            location: '[data-testid="text-location"], .companyLocation',
            detailTitle:
              '[data-testid="jobsearch-JobInfoHeader-title"], .jobsearch-JobInfoHeader-title',
            detailCompany:
              '[data-testid="inlineHeader-companyName"], .jobsearch-InlineCompanyRating-companyHeader',
            detailLocation:
              '[data-testid="jobsearch-JobInfoHeader-companyLocation"], #jobLocationText',
            description: '#jobDescriptionText',
          }
        : {
            cards: '.srp-jobtuple-wrapper, .jobTuple',
            link: 'a.title, a[href*="/job-listings-"]',
            title: 'a.title, .title',
            company: '.comp-name, .companyInfo .subTitle',
            location: '.locWdth',
            detailTitle: '.jd-header-title, [class*="jd-header-title"]',
            detailCompany: '.jd-header-comp-name, [class*="jd-header-comp-name"]',
            detailLocation: '.locWdth, [class*="jd-header"] .location',
            description: '.job-desc, [class*="job-desc"]',
          };
  let scanned = 0;
  for (const card of [...document.querySelectorAll(selectors.cards)].slice(0, 100)) {
    if (!visible(card)) continue;
    const anchor = card.querySelector<HTMLAnchorElement>(selectors.link);
    if (!anchor || !visible(anchor)) continue;
    scanned++;
    add({
      title: text(card, selectors.title) || clean(anchor.textContent),
      company: text(card, selectors.company),
      location: text(card, selectors.location),
      description: text(card, '.job-snippet, .job-description, .job-desc', 15000),
      url: anchor.href,
      full: false,
    });
  }
  if (detailUrl) {
    const title = text(document, selectors.detailTitle);
    const description = text(document, selectors.description, 15000);
    if (title)
      add({
        title,
        company: text(document, selectors.detailCompany),
        location: text(document, selectors.detailLocation),
        description,
        url: detailUrl,
        full: description.length >= 80 && description.length < 15000,
      });
  }
  if (!rows.length)
    throw new Error(
      'No loaded job listings were found. Open a job detail or results page, finish any verification yourself, then try again. Site layouts may also have changed.',
    );
  return { portal, pageUrl: location.href, rows, limited: scanned > 30 || rows.length >= 30 };
}
