import type { SupabaseClient } from '@supabase/supabase-js';
import { getConnection, getState, mutate, readLocal, writeLocal } from './storage';
import { stateSchema, type AppState } from './model';
let client: SupabaseClient | undefined,
  key = '';
export async function cloudClient() {
  const c = await getConnection();
  if (!c.supabaseUrl || !c.supabaseKey)
    throw new Error('Add your Supabase URL and publishable key in Connections.');
  const u = new URL(c.supabaseUrl);
  if (u.protocol !== 'https:') throw new Error('Cloud sync requires an HTTPS Supabase URL.');
  if (!client || key !== c.supabaseUrl + c.supabaseKey) {
    const { createClient } = await import('@supabase/supabase-js');
    if (client && key === c.supabaseUrl + c.supabaseKey) return client;
    key = c.supabaseUrl + c.supabaseKey;
    client = createClient(c.supabaseUrl, c.supabaseKey, {
      auth: {
        detectSessionInUrl: false,
        storage: {
          getItem: (k) => readLocal<string | null>(`auth:${k}`, null),
          setItem: (k, v) => writeLocal(`auth:${k}`, v),
          removeItem: (k) => writeLocal(`auth:${k}`, null),
        },
      },
    });
  }
  return client!;
}
export async function cloudToken() {
  const c = await getConnection();
  if (!c.supabaseUrl || !c.supabaseKey) return '';
  const { data, error } = await (await cloudClient()).auth.getSession();
  if (error) throw error;
  return data.session?.access_token || '';
}
async function account() {
  const c = await cloudClient();
  const { data, error } = await c.auth.getUser();
  if (error || !data.user) throw new Error('Sign in before syncing.');
  return { c, user: data.user };
}
export async function signIn(email: string, password: string) {
  const { error } = await (await cloudClient()).auth.signInWithPassword({ email, password });
  if (error) throw error;
}
export async function pushCloud() {
  const { c, user } = await account();
  const revision = await readLocal<{ userId: string; version: number } | null>(
    'cloudRevision',
    null,
  );
  if (revision && revision.userId !== user.id)
    throw new Error('Different cloud account. Pull that account explicitly before pushing.');
  const { data, error } = await c.rpc('save_fieldwork_state', {
    expected_version: revision?.version || 0,
    new_state: await getState(),
  });
  if (error) throw new Error(`Sync did not overwrite cloud data. ${error.message}`);
  await writeLocal('cloudRevision', { userId: user.id, version: data });
  await writeLocal('lastSync', new Date().toISOString());
}
export async function pullCloud() {
  const { c, user } = await account();
  const { data, error } = await c
    .from('fieldwork_state')
    .select('version,state')
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('No cloud backup yet. Push this device first.');
  const incoming: AppState = stateSchema.parse(data.state);
  incoming.discovery.config.enabled = false;
  incoming.discovery.runningUntil = 0;
  incoming.settings.autoSubmit = false;
  incoming.settings.paused = true;
  incoming.settings.queueEnabled = false;
  incoming.jobs = incoming.jobs.map((j) =>
    j.status === 'running'
      ? {
          ...j,
          status: 'needs_input',
          note: 'Interrupted run from another device. Review before continuing.',
        }
      : j,
  );
  await mutate((s) => {
    Object.assign(s, incoming);
  });
  await writeLocal('cloudRevision', { userId: user.id, version: data.version });
  await writeLocal('lastSync', new Date().toISOString());
}
export async function reserveCloud(jobKey: string, dailyLimit: number) {
  const connection = await getConnection();
  if (!connection.supabaseUrl) return ''; // Local-only mode is scoped to this browser installation.
  const { c } = await account();
  const owner = crypto.randomUUID();
  const { data, error } = await c.rpc('reserve_fieldwork_application', {
    application_key: jobKey,
    device: owner,
    daily_limit: dailyLimit,
  });
  if (error || !data)
    throw new Error(
      error?.message || 'Another device already reserved or submitted this application.',
    );
  return owner;
}
export async function completeCloud(
  jobKey: string,
  outcome: 'submitted' | 'not_submitted' | 'unknown',
  owner: string,
) {
  const c = await getConnection();
  if (!c.supabaseUrl) return;
  const { error } = await (
    await cloudClient()
  ).rpc('complete_fieldwork_application', { application_key: jobKey, device: owner, outcome });
  if (error)
    throw new Error('Could not reconcile the cloud submission record. Do not retry automatically.');
}
