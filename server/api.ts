import { timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { jobSchema, profileSchema, resumeSchema } from '../src/model';
import { prepareAnswers, prepareApplication, ServiceError, type ProviderConfig } from './fireworks';
import { discoverJobs, discoverySchema } from './discovery';
import { refreshSources, searchSchema } from './search';
import { employerPostingDetail, postingDetailSchema } from './smartrecruiters';
export interface ApiConfig extends ProviderConfig {
  braveKey?: string;
  serpApiKey?: string;
  searchApiKey?: string;
  indexBudget?: import('./search-budget').SearchBudget;
  appToken?: string;
  supabaseUrl?: string;
  supabaseKey?: string;
  ownerId?: string;
  origins?: string[];
  development?: boolean;
}
export const configFromEnv = (): ApiConfig => ({
  apiKey: process.env.FIREWORKS_API_KEY,
  braveKey: process.env.BRAVE_SEARCH_API_KEY,
  serpApiKey: process.env.SERPAPI_API_KEY,
  searchApiKey: process.env.SEARCHAPI_API_KEY,
  model: process.env.FIREWORKS_MODEL,
  appToken: process.env.APP_TOKEN,
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseKey: process.env.SUPABASE_PUBLISHABLE_KEY,
  ownerId: process.env.SUPABASE_OWNER_ID,
  origins: (
    process.env.ALLOWED_ORIGINS ||
    (process.env.NODE_ENV === 'production' ? '' : 'http://127.0.0.1:5187,http://localhost:5187')
  )
    .split(',')
    .filter(Boolean),
  development: process.env.NODE_ENV !== 'production',
});
function equal(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
async function authenticate(request: Request, config: ApiConfig) {
  const bearer = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1] || '';
  if (config.appToken && bearer && equal(bearer, config.appToken)) return 'local-owner';
  if (bearer && config.supabaseUrl && config.supabaseKey) {
    const client = createClient(config.supabaseUrl, config.supabaseKey, {
      auth: { persistSession: false },
    });
    const { data, error } = await client.auth.getUser(bearer);
    if (!error && data.user && config.ownerId && data.user.id === config.ownerId)
      return data.user.id;
  }
  throw new ServiceError(
    'Connect a backend pairing token or sign in to your configured cloud account.',
    401,
  );
}
const prepareSchema = z.object({ profile: profileSchema, resume: resumeSchema, job: jobSchema });
const fieldSchema = z.object({
  id: z.string().max(100),
  label: z.string().max(1000),
  type: z.string().max(80),
  required: z.boolean(),
  value: z.string().max(5000),
  options: z.array(z.string().max(500)).max(200),
});
const rates = new Map<string, { at: number; count: number }>();
export async function handleApi(request: Request, config = configFromEnv()): Promise<Response> {
  const origin = request.headers.get('origin') || '';
  const allowed =
    !origin ||
    config.origins?.includes(origin) ||
    (config.development && /^chrome-extension:\/\/[a-p]{32}$/.test(origin));
  const headers: Record<string, string> = {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
    Vary: 'Origin',
    'X-Content-Type-Options': 'nosniff',
  };
  if (allowed && origin) headers['Access-Control-Allow-Origin'] = origin;
  const respond = (body: unknown, status = 200) => Response.json(body, { status, headers });
  if (!allowed) return respond({ error: 'Origin is not allowed.' }, 403);
  if (request.method === 'OPTIONS')
    return new Response(null, {
      status: 204,
      headers: {
        ...headers,
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      },
    });
  const path = new URL(request.url).pathname;
  if (path === '/api/health' && request.method === 'GET')
    return respond({
      ok: true,
      provider: 'fireworks',
      webSearchConfigured: !!config.braveKey,
      googleJobsConfigured: !!(config.searchApiKey || config.serpApiKey),
      googleJobsProvider: config.searchApiKey ? 'searchapi' : config.serpApiKey ? 'serpapi' : null,
      googleJobsRequestLimit: config.searchApiKey ? 90 : 200,
      googleJobsBudgetPeriod: config.searchApiKey ? 'lifetime' : 'month',
      aiConfigured: !!config.apiKey && !!config.model,
      authConfigured:
        !!config.appToken || (!!config.supabaseUrl && !!config.supabaseKey && !!config.ownerId),
    });
  try {
    if (request.method !== 'POST') throw new ServiceError('Not found.', 404);
    const principal = await authenticate(request, config);
    const now = Date.now(),
      bucket = rates.get(principal);
    if (!bucket || now - bucket.at > 60000) rates.set(principal, { at: now, count: 1 });
    else if (++bucket.count > 15) throw new ServiceError('Too many requests. Wait a minute.', 429);
    if (rates.size > 1000)
      for (const [key, value] of rates) if (now - value.at > 60000) rates.delete(key);
    if (Number(request.headers.get('content-length') || 0) > 5_000_000)
      throw new ServiceError('File or request is too large.', 413);
    const raw = await request.text();
    if (raw.length > 5_000_000) throw new ServiceError('File or request is too large.', 413);
    const body = JSON.parse(raw);
    if (path === '/api/prepare') {
      const { profile, resume, job } = prepareSchema.parse(body);
      return respond(await prepareApplication(profile, resume, job, config));
    }
    if (path === '/api/answers') {
      const { profile, resume, job, fields } = prepareSchema
        .extend({ fields: z.array(fieldSchema).max(100) })
        .parse(body);
      return respond({ answers: await prepareAnswers(fields, profile, resume, job, config) });
    }
    if (path === '/api/discovery/detail')
      return respond({
        job: await employerPostingDetail(postingDetailSchema.parse(body), config.fetcher),
      });
    if (path === '/api/discovery/refresh')
      return respond(
        await refreshSources(searchSchema.parse(body), {
          fetcher: config.fetcher,
          braveKey: config.braveKey,
          serpApiKey: config.serpApiKey,
          searchApiKey: config.searchApiKey,
          indexBudget: config.indexBudget,
        }),
      );
    if (path === '/api/discover')
      return respond({ jobs: await discoverJobs(discoverySchema.parse(body), config.fetcher) });
    if (path === '/api/extract') {
      const { base64, name } = z
        .object({ base64: z.string().max(4_000_000), name: z.string().max(200) })
        .parse(body);
      const buffer = Buffer.from(base64, 'base64');
      let text = '';
      if (/\.pdf$/i.test(name)) {
        const { PDFParse } = await import('pdf-parse');
        const parser = new PDFParse({ data: buffer });
        try {
          text = (await parser.getText()).text;
        } finally {
          await parser.destroy();
        }
      } else if (/\.docx$/i.test(name)) {
        const mammoth = await import('mammoth');
        text = (await mammoth.extractRawText({ buffer })).value;
      } else throw new ServiceError('Upload a PDF, DOCX or plain text resume.');
      if (!text.trim())
        throw new ServiceError(
          'No readable text found. Paste the resume text or use a text-based PDF.',
        );
      return respond({ text: text.slice(0, 50000) });
    }
    throw new ServiceError('Not found.', 404);
  } catch (error) {
    if (error instanceof ServiceError) return respond({ error: error.message }, error.status);
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      return respond({ error: 'Invalid request. Check the input fields.' }, 400);
    if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name))
      return respond({ error: 'The request timed out. No application was submitted.' }, 504);
    return respond({ error: 'The operation failed. No application was submitted.' }, 500);
  }
}
