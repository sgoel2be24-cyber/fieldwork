import { z } from 'zod';
import {
  event,
  profileSchema,
  resumeSchema,
  jobSchema,
  planSchema,
  stateSchema,
  initialState,
  jobKey,
  uid,
  fingerprint,
  type AppState,
  type Job,
  type Plan,
} from './model';
import { getConnection, getState, mutate, writeLocal } from './storage';
import { api } from './api';
import { demoState } from './demo';
import { assertBackendUrl } from './policy';
import { discoveryConfigSchema } from './discovery-model';
import { refreshDiscovery, effectiveConfig } from './discovery';
import { matchesDiscoveryJob } from './discovery-filter';
export interface Command {
  type: string;
  payload?: unknown;
}
export async function prepareJob(id: string) {
  const s = await getState();
  const job = s.jobs.find((j) => j.id === id);
  if (!job) throw new Error('Job not found.');
  if (['submitted', 'submission_unknown', 'running'].includes(job.status))
    throw new Error('Reconcile this application before preparing it again.');
  if (s.receipts.some((r) => r.jobId === id && r.outcome !== 'not_submitted'))
    throw new Error(
      'A submission receipt already exists. Reconcile this application before preparing it again.',
    );
  const resume = s.resumes.find((r) => r.id === s.settings.defaultResumeId) || s.resumes[0];
  if (!resume) throw new Error('Add a resume first.');
  if (s.settings.demoMode && job.source !== 'Demo')
    throw new Error('Exit the demo before preparing real applications.');
  const plan = planSchema.parse(
    await api<Plan>('/api/prepare', { profile: s.profile, resume, job }),
  );
  await mutate(async (next) => {
    if ((await fingerprint(next.profile)) !== plan.profileFingerprint)
      throw new Error('Your profile changed while preparing. Please prepare again.');
    next.plans = [plan, ...next.plans.filter((p) => p.jobId !== id)];
    const current = next.jobs.find((j) => j.id === id)!;
    current.planId = plan.id;
    current.status = 'prepared';
    current.note = '';
    event(next, 'Application materials prepared from saved evidence.', 'success', id);
  });
}
export async function handleCommand(command: Command) {
  const p = command.payload;
  switch (command.type) {
    case 'DISCOVERY_SAVE': {
      const state = await getState();
      const candidate = state.discovery.inbox.find((c) => c.job.id === z.string().parse(p));
      if (!candidate || candidate.job.source !== 'smartrecruiters')
        throw new Error('Employer posting not found. Refresh the search first.');
      const url = new URL(candidate.job.url);
      const parts = url.pathname.split('/').filter(Boolean);
      if (
        url.protocol !== 'https:' ||
        url.hostname !== 'jobs.smartrecruiters.com' ||
        parts.length !== 2
      )
        throw new Error('Unsupported employer listing URL.');
      const result = await api<{ job: Job }>('/api/discovery/detail', {
        board: parts[0],
        id: parts[1],
      });
      const job = jobSchema.parse({ ...result.job, id: candidate.job.id });
      if (!matchesDiscoveryJob(job, effectiveConfig(await getState())))
        throw new Error(
          'This posting no longer matches the search. Review it on the employer board.',
        );
      return handleCommand({ type: 'ADD_JOBS', payload: [job] });
    }
    case 'DISCOVERY_REFRESH':
      return refreshDiscovery(true);
    case 'DISCOVERY_CONFIG':
      return mutate((s) => {
        s.discovery.config = discoveryConfigSchema.parse(p);
      });
    case 'DISCOVERY_DISMISS':
      return mutate((s) => {
        const id = z.string().parse(p);
        s.discovery.inbox = s.discovery.inbox.filter((c) => c.job.id !== id);
      });
    case 'PROFILE':
      return mutate((s) => {
        s.profile = profileSchema.parse(p);
        event(s, 'Profile and preferences saved.');
      });
    case 'SETTINGS':
      return mutate((s) => {
        s.settings = stateSchema.shape.settings.parse({
          ...s.settings,
          ...z.record(z.string(), z.unknown()).parse(p),
        });
      });
    case 'ADD_RESUME':
      return mutate((s) => {
        const r = resumeSchema.parse(p);
        s.resumes.unshift(r);
        s.settings.defaultResumeId ||= r.id;
        event(s, `Resume added: ${r.name}`);
      });
    case 'DELETE_RESUME':
      return mutate((s) => {
        const id = z.string().parse(p);
        s.resumes = s.resumes.filter((r) => r.id !== id);
        if (s.settings.defaultResumeId === id) s.settings.defaultResumeId = s.resumes[0]?.id || '';
      });
    case 'ADD_JOBS':
      return mutate((s) => {
        const jobs = z.array(jobSchema).parse(p);
        if (jobs.some((j) => j.source.includes('preview') && j.description.trim().length < 80))
          throw new Error(
            'Open the original listing and provide the full job description before saving a search preview.',
          );
        let added = 0;
        for (const job of jobs)
          if (!s.jobs.some((j) => jobKey(j) === jobKey(job))) {
            s.jobs.unshift(job);
            added++;
          }
        s.discovery.inbox = s.discovery.inbox.filter(
          (c) => !s.jobs.some((j) => jobKey(j) === jobKey(c.job)),
        );
        event(s, `${added} job${added === 1 ? '' : 's'} saved; duplicates skipped.`, 'success');
      });
    case 'JOB_STATUS':
      return mutate((s) => {
        const { id, status } = z
          .object({
            id: z.string(),
            status: z.enum(['saved', 'needs_input', 'submitted', 'skipped']),
          })
          .parse(p);
        const job = s.jobs.find((j) => j.id === id);
        if (!job) throw new Error('Job not found.');
        if (job.status === 'running') throw new Error('Wait for the active run to finish.');
        if (job.status === 'submission_unknown' && status === 'saved')
          throw new Error('Check the employer portal and reconcile this attempt before retrying.');
        job.status = status;
        job.note = 'Status updated manually by the applicant.';
        event(
          s,
          `Applicant manually marked application ${status.replaceAll('_', ' ')}.`,
          'info',
          id,
        );
      });
    case 'PREPARE':
      await prepareJob(z.string().parse(p));
      return getState();
    case 'CONNECTION': {
      const c = z
        .object({
          apiUrl: z.string(),
          appToken: z.string().max(1000),
          supabaseUrl: z.string(),
          supabaseKey: z.string().max(2000),
        })
        .parse(p);
      c.apiUrl = assertBackendUrl(c.apiUrl);
      if (c.supabaseUrl && new URL(c.supabaseUrl).protocol !== 'https:')
        throw new Error('Use HTTPS for Supabase.');
      if (c.supabaseKey.startsWith('sb_secret_'))
        throw new Error('Use a publishable key, never a Supabase secret key.');
      try {
        if (JSON.parse(atob(c.supabaseKey.split('.')[1] || '')).role === 'service_role')
          throw new Error('Use a publishable key, never a service-role key.');
      } catch (e) {
        if (e instanceof Error && e.message.includes('service-role')) throw e;
      }
      await writeLocal('connection', c);
      return getState();
    }
    case 'DEMO': {
      const origin = z
        .string()
        .url()
        .parse(p || 'http://127.0.0.1:5173');
      const demo = await demoState(origin);
      return mutate((s) => {
        Object.assign(s, demo);
      });
    }
    case 'RESET':
      return mutate((s) => {
        Object.assign(s, initialState());
      });
    case 'IMPORT':
      return mutate((s) => {
        const next = stateSchema.parse(p);
        next.discovery.config.enabled = false;
        next.discovery.runningUntil = 0;
        next.settings.autoSubmit = false;
        next.settings.paused = true;
        next.settings.queueEnabled = false;
        for (const job of next.jobs)
          if (job.status === 'running') {
            job.status = 'needs_input';
            job.note = 'Imported interrupted run. Review before continuing.';
          }
        Object.assign(s, next);
        event(s, 'Backup restored. Automatic submission is off.');
      });
    default:
      throw new Error('Unknown command.');
  }
}
export function makeJob(fields: Partial<Job> & Pick<Job, 'title' | 'url'>): Job {
  return jobSchema.parse({
    id: uid(),
    company: '',
    location: '',
    description: '',
    source: 'Manual',
    savedAt: new Date().toISOString(),
    status: 'saved',
    note: '',
    ...fields,
  });
}
export async function backendHealth() {
  return api<{
    ok: boolean;
    aiConfigured: boolean;
    authConfigured: boolean;
    googleJobsConfigured: boolean;
    googleJobsProvider: 'searchapi' | 'serpapi' | null;
    googleJobsRequestLimit: number;
    googleJobsBudgetPeriod: 'lifetime' | 'month';
  }>('/api/health');
}
export { getConnection };
