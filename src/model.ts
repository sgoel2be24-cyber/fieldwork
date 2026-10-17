import { z } from 'zod';
import { discoveryConfigSchema, sourceReportSchema } from './discovery-model';

export const factSchema = z.object({ id: z.string(), text: z.string().min(1).max(3000) });
export const profileSchema = z.object({
  fullName: z.string().max(150),
  email: z.string().max(200),
  phone: z.string().max(80),
  location: z.string().max(200),
  headline: z.string().max(300),
  linkedin: z.string().max(300),
  website: z.string().max(300),
  workAuthorization: z.string().max(500),
  noticePeriod: z.string().max(100),
  salaryExpectation: z.string().max(200),
  targetRoles: z.array(z.string()).max(30),
  targetLocations: z.array(z.string()).max(30),
  skills: z.array(z.string()).max(200),
  excludedCompanies: z.array(z.string()).max(100),
  facts: z.array(factSchema).max(150),
  answers: z
    .array(z.object({ question: z.string().max(500), answer: z.string().max(3000) }))
    .max(100),
});
export type Profile = z.infer<typeof profileSchema>;
export const emptyProfile: Profile = {
  fullName: '',
  email: '',
  phone: '',
  location: '',
  headline: '',
  linkedin: '',
  website: '',
  workAuthorization: '',
  noticePeriod: '',
  salaryExpectation: '',
  targetRoles: [],
  targetLocations: [],
  skills: [],
  excludedCompanies: [],
  facts: [],
  answers: [],
};
export const resumeSchema = z.object({
  id: z.string(),
  name: z.string().max(200),
  text: z.string().min(1).max(50000),
  createdAt: z.string(),
});
export type Resume = z.infer<typeof resumeSchema>;
export const jobSchema = z.object({
  id: z.string(),
  title: z.string().min(1).max(300),
  company: z.string().max(300),
  location: z.string().max(300),
  url: z.string().url().max(2000),
  description: z.string().max(50000),
  source: z.string().max(80),
  savedAt: z.string(),
  status: z.enum([
    'saved',
    'prepared',
    'running',
    'needs_input',
    'submission_unknown',
    'submitted',
    'skipped',
  ]),
  note: z.string().max(3000).default(''),
  planId: z.string().optional(),
});
export type Job = z.infer<typeof jobSchema>;
export const candidateSchema = z.object({
  job: jobSchema,
  previewOnly: z.boolean(),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
});
export type Candidate = z.infer<typeof candidateSchema>;
export const refreshResultSchema = z.object({
  candidates: z.array(candidateSchema).max(100),
  reports: z.array(sourceReportSchema),
  checkedAt: z.string(),
});
export type RefreshResult = z.infer<typeof refreshResultSchema>;
export const discoveryStateSchema = z.object({
  config: discoveryConfigSchema.prefault({}),
  inbox: z.array(candidateSchema).max(100).default([]),
  seen: z.array(z.string().max(2000)).max(3000).default([]),
  lastAttemptAt: z.string().default(''),
  lastFinishedAt: z.string().default(''),
  lastSearchKey: z.string().default(''),
  runningUntil: z.number().default(0),
  lastAdded: z.number().default(0),
  error: z.string().default(''),
  reports: z.array(sourceReportSchema).default([]),
});

export const citedTextSchema = z.object({
  text: z.string().min(1).max(3000),
  evidence: z.array(z.object({ sourceId: z.string(), quote: z.string().min(1).max(3000) })).min(1),
});
export const draftSchema = z.object({
  summary: citedTextSchema,
  highlights: z.array(citedTextSchema).max(10),
  coverLetter: z.string().max(5000),
  missingRequirements: z.array(z.string()).max(20),
  questionsForApplicant: z.array(z.string()).max(20),
});
export type Draft = z.infer<typeof draftSchema>;
export const planSchema = z.object({
  id: z.string(),
  jobId: z.string(),
  resumeId: z.string(),
  profileFingerprint: z.string(),
  resumeText: z.string(),
  draft: draftSchema,
  createdAt: z.string(),
  demo: z.boolean().default(false),
});
export type Plan = z.infer<typeof planSchema>;
export const stateSchema = z.object({
  schemaVersion: z.literal(1),
  profile: profileSchema,
  resumes: z.array(resumeSchema).max(30),
  jobs: z.array(jobSchema).max(1000),
  plans: z.array(planSchema).max(500),
  events: z
    .array(
      z.object({
        id: z.string(),
        at: z.string(),
        jobId: z.string().optional(),
        message: z.string(),
        kind: z.enum(['info', 'success', 'attention']),
      }),
    )
    .max(1000),
  receipts: z
    .array(
      z.object({
        id: z.string(),
        jobId: z.string(),
        at: z.string(),
        url: z.string(),
        resumeText: z.string(),
        answers: z.array(z.object({ label: z.string(), value: z.string() })),
        outcome: z.enum(['unknown', 'not_submitted', 'submitted']),
        confirmation: z.string(),
      }),
    )
    .max(1000)
    .default([]),
  settings: z.object({
    autoSubmit: z.boolean(),
    paused: z.boolean(),
    queueEnabled: z.boolean().default(false),
    dailyLimit: z.number().int().min(1).max(100),
    defaultResumeId: z.string(),
    demoMode: z.boolean(),
  }),
  discovery: discoveryStateSchema.prefault({}),
  updatedAt: z.string(),
});
export type AppState = z.infer<typeof stateSchema>;
export const initialState = (): AppState => ({
  schemaVersion: 1,
  profile: structuredClone(emptyProfile),
  resumes: [],
  jobs: [],
  plans: [],
  events: [],
  receipts: [],
  settings: {
    autoSubmit: false,
    paused: true,
    queueEnabled: false,
    dailyLimit: 5,
    defaultResumeId: '',
    demoMode: false,
  },
  discovery: discoveryStateSchema.parse({}),
  updatedAt: new Date().toISOString(),
});
export interface Connection {
  apiUrl: string;
  appToken: string;
  supabaseUrl: string;
  supabaseKey: string;
}
export const emptyConnection: Connection = {
  apiUrl: 'http://127.0.0.1:4317',
  appToken: '',
  supabaseUrl: '',
  supabaseKey: '',
};
export interface Field {
  id: string;
  label: string;
  type: string;
  required: boolean;
  value: string;
  options: string[];
}
export interface FieldAnswer {
  id: string;
  value: string;
}
export interface PageSnapshot {
  url: string;
  title: string;
  fields: Field[];
  blocked: string;
  hasSubmit: boolean;
}
export const uid = () => crypto.randomUUID();
export function event(
  state: AppState,
  message: string,
  kind: 'info' | 'success' | 'attention' = 'info',
  jobId?: string,
) {
  state.events = [
    { id: uid(), at: new Date().toISOString(), message, kind, jobId },
    ...state.events,
  ].slice(0, 1000);
}
export function canonicalUrl(raw: string) {
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Use an HTTP or HTTPS job URL.');
  url.hash = '';
  for (const key of [...url.searchParams.keys()])
    if (/^(utm_|trk$|trackingId$|ref$|source$)/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  return url.toString().replace(/\/$/, '');
}
export function jobKey(job: Pick<Job, 'url' | 'title' | 'company'>) {
  return canonicalUrl(job.url);
}
export async function fingerprint(profile: Profile) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(profile)),
  );
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
