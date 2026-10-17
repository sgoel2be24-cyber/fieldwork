import { describe, expect, it } from 'vitest';
import { initialState, canonicalUrl, type Field } from '../src/model';
import { knownAnswers, submissionGate, assessJob, assertBackendUrl } from '../src/policy';
import { demoState } from '../src/demo';
const field = (label: string, extra: Partial<Field> = {}): Field => ({
  id: label,
  label,
  type: 'text',
  required: true,
  value: '',
  options: [],
  ...extra,
});
describe('application policy', () => {
  it('does not guess authorization, sponsorship or demographics', async () => {
    const s = await demoState();
    s.profile.workAuthorization = 'Authorized to work in the UK';
    expect(
      knownAnswers(
        [field('Do you require sponsorship?'), field('Gender'), field('Email address')],
        s.profile,
      ),
    ).toEqual([{ id: 'Email address', value: 'alex@example.com' }]);
  });
  it('uses explicit answers and preserves fields already filled by the applicant', async () => {
    const s = await demoState();
    s.profile.answers = [{ question: 'Do you require sponsorship?', answer: 'No' }];
    expect(
      knownAnswers(
        [
          field('Do you require sponsorship?', { type: 'select-one', options: ['Yes', 'No'] }),
          field('Full name', { value: 'Already entered' }),
        ],
        s.profile,
      ),
    ).toEqual([{ id: 'Do you require sponsorship?', value: 'No' }]);
  });
  it('checks pause, activation, submission uncertainty and daily attempts', async () => {
    const s = await demoState();
    const job = s.jobs[0];
    expect(submissionGate(s, job)).toMatch(/paused/);
    s.settings.paused = false;
    expect(submissionGate(s, job)).toMatch(/off/);
    s.settings.autoSubmit = true;
    expect(submissionGate(s, job)).toBe('');
    expect(submissionGate(s, { ...job, status: 'submission_unknown' })).toMatch(/reconciliation/);
    s.settings.dailyLimit = 1;
    s.events.push({
      id: 'attempt',
      at: new Date().toISOString(),
      kind: 'info',
      message: 'Submission attempt reserved. Confirmation pending.',
    });
    expect(submissionGate(s, job)).toMatch(/limit/);
  });
  it('applies location, role and company exclusions without inventing a fit score', async () => {
    const s = await demoState();
    s.profile.excludedCompanies = ['Example Company'];
    expect(assessJob(s.jobs[0], s.profile).eligible).toBe(false);
  });
  it('does not forget an uncertain receipt when the job is manually skipped', async () => {
    const s = await demoState();
    s.settings.paused = false;
    s.settings.autoSubmit = true;
    s.jobs[0].status = 'skipped';
    s.receipts.push({
      id: 'receipt',
      jobId: s.jobs[0].id,
      at: new Date().toISOString(),
      url: s.jobs[0].url,
      resumeText: '',
      answers: [],
      outcome: 'unknown',
      confirmation: '',
    });
    expect(submissionGate(s, s.jobs[0])).toMatch(/uncertain/);
  });
  it('deduplicates tracking links while preserving application identifiers', () => {
    expect(canonicalUrl('https://jobs.example.com/job?gh_jid=123&utm_source=board#apply')).toBe(
      'https://jobs.example.com/job?gh_jid=123',
    );
    expect(() => canonicalUrl('javascript:alert(1)')).toThrow();
  });
  it('requires HTTPS for remote backend credentials', () => {
    expect(() => assertBackendUrl('http://remote.example')).toThrow();
    expect(assertBackendUrl('http://127.0.0.1:4317')).toBe('http://127.0.0.1:4317');
    expect(() => assertBackendUrl('https://user:password@example.com')).toThrow();
  });
  it('starts empty and keeps autonomous submission off', () => {
    expect(initialState().profile.fullName).toBe('');
    expect(initialState().settings.autoSubmit).toBe(false);
  });
});
