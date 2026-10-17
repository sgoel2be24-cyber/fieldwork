import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
let db: PGlite;
const first = '00000000-0000-4000-8000-000000000001',
  second = '00000000-0000-4000-8000-000000000002';
const attempt = '00000000-0000-4000-8000-000000000010';
async function asUser(id: string) {
  await db.exec(
    `reset role; select set_config('request.jwt.claim.sub', '${id}', false); set role authenticated;`,
  );
}
beforeAll(async () => {
  db = new PGlite();
  await db.waitReady;
  await db.exec(
    `create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key); insert into auth.users values('${first}'),('${second}'); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; grant usage on schema auth, public to authenticated, anon; grant execute on function auth.uid() to authenticated, anon;`,
  );
  await db.exec(await readFile(new URL('../supabase/setup.sql', import.meta.url), 'utf8'));
}, 30000);
afterAll(async () => {
  await db?.close();
});
describe('cloud persistence and submission reservations', () => {
  it('prevents a second account from reading or modifying the first account snapshot', async () => {
    await asUser(first);
    await db.query(`select public.save_fieldwork_state(0, '{"schemaVersion":1}'::jsonb)`);
    await asUser(second);
    expect((await db.query('select * from public.fieldwork_state')).rows).toHaveLength(0);
    await expect(
      db.query(
        `insert into public.fieldwork_state(user_id,state) values('${first}','{"schemaVersion":1}')`,
      ),
    ).rejects.toThrow();
  });
  it('rejects stale cloud writes', async () => {
    await asUser(first);
    await db.query(`select public.save_fieldwork_state(1, '{"schemaVersion":1}'::jsonb)`);
    await expect(
      db.query(`select public.save_fieldwork_state(1, '{"schemaVersion":1}'::jsonb)`),
    ).rejects.toThrow(/Cloud version/);
  });
  it('blocks duplicate attempts even when a submission is uncertain', async () => {
    await asUser(first);
    await db.query(
      `select public.reserve_fieldwork_application('https://example.com/job/1','${attempt}',5)`,
    );
    await expect(
      db.query(
        `select public.reserve_fieldwork_application('https://example.com/job/1','${attempt}',5)`,
      ),
    ).rejects.toThrow(/already/);
  });
  it('enforces attempt ownership and a limit shared across devices', async () => {
    await asUser(first);
    await expect(
      db.query(
        `select public.complete_fieldwork_application('https://example.com/job/1','${second}','submitted')`,
      ),
    ).rejects.toThrow(/belong/);
    await db.query(
      `select public.complete_fieldwork_application('https://example.com/job/1','${attempt}','not_submitted')`,
    );
    await expect(
      db.query(
        `select public.reserve_fieldwork_application('https://example.com/job/2','${attempt}',1)`,
      ),
    ).rejects.toThrow(/limit/);
  });
  it('has no anonymous access to applicant data', async () => {
    await db.exec('reset role; set role anon;');
    await expect(db.query('select * from public.fieldwork_state')).rejects.toThrow(
      /permission denied/,
    );
  });
});
