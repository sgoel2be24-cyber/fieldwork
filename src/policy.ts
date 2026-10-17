import type { AppState, Field, FieldAnswer, Job, Profile } from './model';

export function assessJob(job: Job, profile: Profile) {
  const reasons: string[] = [];
  if (profile.excludedCompanies.some((c) => c.toLowerCase() === job.company.toLowerCase()))
    reasons.push('Company is on your exclusion list.');
  if (
    profile.targetRoles.length &&
    !profile.targetRoles.some((r) => job.title.toLowerCase().includes(r.toLowerCase()))
  )
    reasons.push('Title does not match your chosen roles.');
  if (
    profile.targetLocations.length &&
    !profile.targetLocations.some((l) =>
      `${job.location} ${job.description}`.toLowerCase().includes(l.toLowerCase()),
    )
  )
    reasons.push('Location needs checking against your preferences.');
  return { reasons, eligible: reasons.length === 0 };
}
export function submissionGate(state: AppState, job: Job, now = new Date()) {
  if (state.settings.paused) return 'Agent is paused.';
  if (!state.settings.autoSubmit) return 'Automatic submission is off. Fields can still be filled.';
  if (['submitted', 'submission_unknown'].includes(job.status))
    return 'This application has been submitted or needs reconciliation.';
  if (state.receipts.some((r) => r.jobId === job.id && r.outcome !== 'not_submitted'))
    return 'This application has a completed or uncertain submission record. Reconcile it before retrying.';
  if (!state.profile.fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(state.profile.email))
    return 'Add a full name and valid email to your profile.';
  const day = now.toISOString().slice(0, 10);
  const used = state.events.filter(
    (e) => e.message.startsWith('Submission attempt reserved') && e.at.startsWith(day),
  ).length;
  if (used >= state.settings.dailyLimit) return 'Daily submission limit reached (UTC day).';
  const fit = assessJob(job, state.profile);
  if (!fit.eligible) return fit.reasons.join(' ');
  return '';
}
export function knownAnswers(fields: Field[], p: Profile): FieldAnswer[] {
  const firstName = p.fullName.trim().split(/\s+/)[0] || '';
  const lastName = p.fullName.trim().split(/\s+/).slice(1).join(' ');
  return fields.flatMap((f) => {
    if (f.value.trim() || /^(file|password|checkbox|radio|hidden)$/.test(f.type)) return [];
    const label = f.label.toLowerCase().replace(/[_*]/g, ' ').trim();
    const exact = p.answers.find((a) => a.question.toLowerCase().trim() === label);
    let value = exact?.answer || '';
    if (!value) {
      if (/^(first|given)\s*name\b/.test(label)) value = firstName;
      else if (/^(last|family|sur)\s*name\b/.test(label)) value = lastName;
      else if (/^(full\s*name|your name|name)$/.test(label)) value = p.fullName;
      else if (/^(e-?mail)( address)?$/.test(label)) value = p.email;
      else if (/^(phone|telephone|mobile)( number)?$/.test(label)) value = p.phone;
      else if (/^linkedin( profile)?( url)?$/.test(label)) value = p.linkedin;
      else if (/^(website|portfolio)( url)?$/.test(label)) value = p.website;
      else if (/^(current )?(location|city)$/.test(label)) value = p.location;
      else if (/^notice period$/.test(label)) value = p.noticePeriod;
      else if (/^(salary expectation|expected salary)s?$/.test(label)) value = p.salaryExpectation;
      // Eligibility, sponsorship and demographic yes/no answers are never inferred.
    }
    if (
      !value ||
      (f.options.length && !f.options.some((o) => o.toLowerCase() === value.toLowerCase()))
    )
      return [];
    return [{ id: f.id, value }];
  });
}
export function assertBackendUrl(raw: string) {
  const u = new URL(raw);
  if (u.username || u.password || u.search || u.hash)
    throw new Error('Backend URL cannot contain credentials, query parameters or fragments.');
  if (
    u.protocol !== 'https:' &&
    !(u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
  )
    throw new Error('Use HTTPS for a remote backend.');
  return u.origin;
}
