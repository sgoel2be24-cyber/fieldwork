import type { FieldAnswer, PageSnapshot } from './model';

// These functions are injected by Chrome. Keep them self-contained (no imported runtime values).
export function inspectPage(): PageSnapshot {
  const body = document.body.innerText;
  const blocked =
    /captcha|recaptcha|hcaptcha|verify you are human/i.test(body) ||
    document.querySelector('iframe[src*="captcha"]')
      ? 'This page needs a human verification step.'
      : '';
  const elements = [
    ...document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      'input, select, textarea',
    ),
  ];
  const fields = elements
    .filter(
      (el) =>
        el.getClientRects().length &&
        !el.disabled &&
        !('readOnly' in el && el.readOnly) &&
        !['hidden', 'submit', 'button'].includes(el.type),
    )
    .map((el, i) => {
      const id = `fw-${i}`;
      el.dataset.fieldworkId = id;
      const labels = [...(el.labels || [])]
        .map((l) => l.textContent?.trim())
        .filter(Boolean)
        .join(' ');
      const label = (
        el.getAttribute('aria-label') ||
        labels ||
        el.getAttribute('placeholder') ||
        el.name ||
        el.id
      )
        .replace(/\s+/g, ' ')
        .trim();
      return {
        id,
        label,
        type: el.type || el.tagName.toLowerCase(),
        required: el.required,
        value: el.value,
        options:
          el instanceof HTMLSelectElement
            ? [...el.options].filter((o) => o.value).map((o) => o.text.trim())
            : [],
      };
    });
  const hasSubmit = !!document.querySelector('button[type="submit"],input[type="submit"]');
  return { url: location.href, title: document.title, fields, blocked, hasSubmit };
}
export async function fillPage(
  answers: FieldAnswer[],
  attachment?: { base64: string; name: string },
) {
  const filled: string[] = [],
    skipped: string[] = [];
  for (const a of answers) {
    const el = document.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      `[data-fieldwork-id="${CSS.escape(a.id)}"]`,
    );
    if (
      !el ||
      el.value ||
      el.disabled ||
      ['password', 'file', 'checkbox', 'radio'].includes(el.type)
    ) {
      skipped.push(a.id);
      continue;
    }
    if (el instanceof HTMLSelectElement) {
      const match = [...el.options].find(
        (o) => o.text.trim().toLowerCase() === a.value.toLowerCase(),
      );
      if (!match) {
        skipped.push(a.id);
        continue;
      }
      el.value = match.value;
    } else {
      const proto =
        el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, a.value);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    filled.push(a.id);
  }
  if (attachment) {
    const files = [...document.querySelectorAll<HTMLInputElement>('input[type="file"]')].filter(
      (el) => !el.disabled,
    );
    const target = files.find((el) =>
      /resume|résumé|cv/i.test(
        `${el.name} ${el.id} ${[...(el.labels || [])].map((l) => l.textContent).join(' ')}`,
      ),
    );
    if (target && !target.files?.length) {
      const bytes = Uint8Array.from(atob(attachment.base64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(
        new File([bytes], attachment.name, {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        }),
      );
      target.files = dt.files;
      target.dispatchEvent(new Event('change', { bubbles: true }));
      filled.push('resume-file');
    }
  }
  return { filled, skipped };
}
export function submitPage() {
  const body = document.body.innerText;
  if (
    /captcha|verify you are human/i.test(body) ||
    document.querySelector('iframe[src*="captcha"]')
  )
    return { clicked: false, reason: 'Human verification required.' };
  const submits = [
    ...document.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
      'button[type="submit"],input[type="submit"]',
    ),
  ].filter(
    (b) =>
      b.getClientRects().length &&
      !b.disabled &&
      /submit|send application|apply now|apply$/i.test(b.textContent || b.value),
  );
  if (submits.length !== 1)
    return {
      clicked: false,
      reason:
        'A single final Submit application button was not found. Multi-step and ambiguous forms need review.',
    };
  const button = submits[0];
  if (!button.form)
    return { clicked: false, reason: 'The submit button is not part of a standard form.' };
  if (!button.form.checkValidity())
    return { clicked: false, reason: 'Required fields or consent options need attention.' };
  button.click();
  return { clicked: true, reason: '' };
}
export function readConfirmation() {
  const text = document.body.innerText;
  const match = text.match(
    /(?:application (?:has been |was )?(?:successfully )?(?:submitted|received)|thank you for (?:applying|your application)|we(?:'|’)ve received your application)/i,
  );
  return {
    confirmed: !!match,
    excerpt: match ? text.slice(Math.max(0, match.index! - 50), match.index! + 250) : '',
    url: location.href,
  };
}
export function captureJob() {
  let title = document.querySelector('h1')?.textContent?.trim() || document.title;
  let company = '',
    locationText = '',
    description = '';
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const raw = JSON.parse(script.textContent || '{}');
      const entries = Array.isArray(raw) ? raw : [raw, ...(raw['@graph'] || [])];
      const job = entries.find((j: Record<string, unknown>) => j['@type'] === 'JobPosting');
      if (job) {
        title = job.title || title;
        company = job.hiringOrganization?.name || '';
        const loc = Array.isArray(job.jobLocation) ? job.jobLocation[0] : job.jobLocation;
        locationText =
          loc?.address?.addressLocality || (job.jobLocationType === 'TELECOMMUTE' ? 'Remote' : '');
        const box = document.createElement('div');
        box.innerHTML = job.description || '';
        description = box.textContent || '';
      }
    } catch {
      /* Ignore malformed metadata and use visible content. */
    }
  }
  description ||=
    document.querySelector('main,[role="main"],article')?.textContent?.trim() ||
    document.body.innerText;
  return {
    title,
    company,
    location: locationText,
    description: description.slice(0, 50000),
    url: window.location.href,
  };
}
