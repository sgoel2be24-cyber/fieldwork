import { useEffect, useState } from 'react';
import { Cloud, KeyRound, Plug, RefreshCw, Download, Upload, LogOut } from 'lucide-react';
import { type AppState, type Connection, emptyConnection } from './model';
import { getConnection, getState, inExtension } from './storage';
import { backendHealth } from './commands';
import { dispatch } from './dispatch';
import { cloudClient, signIn, pushCloud, pullCloud } from './cloud';
import { Field, type Run } from './ui';
export function Connections({ state, run }: { state: AppState; run: Run }) {
  const [c, setC] = useState<Connection>(emptyConnection),
    [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [user, setUser] = useState(''),
    [health, setHealth] = useState('');
  useEffect(() => {
    void getConnection().then(setC);
  }, []);
  const save = async () => {
    if (inExtension()) {
      const urls = [c.apiUrl, c.supabaseUrl].filter(Boolean);
      const origins = [...new Set(urls.map((u) => new URL(u).origin + '/*'))];
      if (!(await chrome.permissions.request({ origins })))
        throw new Error('Connection access was not granted.');
    }
    await dispatch({ type: 'CONNECTION', payload: c });
  };
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">YOUR PRIVATE WORKSPACE</p>
          <h1>Connected, on your terms.</h1>
          <p>Connect Fireworks through your backend. Add cloud sync when you’re ready.</p>
        </div>
      </div>
      <form
        className="panel form-panel"
        onSubmit={(e) => {
          e.preventDefault();
          void run(save, 'Connections saved on this device.');
        }}
      >
        <h2>
          <Plug size={18} /> AI backend
        </h2>
        <p className="muted">
          Your Fireworks API key belongs in the backend’s .env.local file. It is never stored in
          this extension.
        </p>
        <div className="form-grid">
          <Field label="Backend URL">
            <input
              type="url"
              required
              value={c.apiUrl}
              onChange={(e) => setC({ ...c, apiUrl: e.target.value })}
            />
          </Field>
          <Field
            label="Backend pairing token"
            hint="APP_TOKEN from your backend. This is not your Fireworks key."
          >
            <input
              type="password"
              autoComplete="off"
              value={c.appToken}
              onChange={(e) => setC({ ...c, appToken: e.target.value })}
            />
          </Field>
        </div>
        <div className="button-row">
          <button className="button primary" type="submit">
            Save connections
          </button>
          <button
            type="button"
            className="button"
            onClick={() =>
              void run(async () => {
                await save();
                const h = await backendHealth();
                setHealth(
                  h.aiConfigured
                    ? 'Fireworks is configured on the backend.'
                    : 'Backend reachable. Fireworks key and model still need configuration.',
                );
              })
            }
          >
            <RefreshCw size={15} /> Test connection
          </button>
        </div>
        {health ? (
          <p role="status" className="inline-status">
            {health}
          </p>
        ) : null}
      </form>
      <section className="panel form-panel">
        <h2>
          <Cloud size={18} /> Sync across devices
        </h2>
        <p className="muted">
          Connect a private Supabase project using the included setup SQL. Sign in with the same
          account on each device. Sync uses explicit push and pull with conflict protection.
        </p>
        <div className="form-grid">
          <Field label="Supabase project URL">
            <input
              type="url"
              value={c.supabaseUrl}
              onChange={(e) => setC({ ...c, supabaseUrl: e.target.value })}
            />
          </Field>
          <Field label="Supabase publishable key" hint="Never enter a service-role or secret key.">
            <input
              value={c.supabaseKey}
              onChange={(e) => setC({ ...c, supabaseKey: e.target.value })}
            />
          </Field>
          <Field label="Account email">
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field label="Account password">
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        </div>
        <div className="button-row">
          <button
            className="button primary"
            onClick={() =>
              void run(async () => {
                await save();
                await signIn(email, password);
                setPassword('');
                setUser(email);
              }, 'Signed in. Push this workspace or pull your existing backup.')
            }
          >
            <KeyRound size={15} /> Sign in
          </button>
          <button
            className="button"
            onClick={() =>
              void run(async () => {
                await (await cloudClient()).auth.signOut();
                setUser('');
              }, 'Signed out.')
            }
          >
            <LogOut size={15} /> Sign out
          </button>
        </div>
        {user ? <p className="inline-status">Signed in as {user}</p> : null}
        <div className="divider" />
        <div className="button-row">
          <button
            className="button"
            onClick={() => void run(pushCloud, 'Workspace saved to cloud.')}
          >
            <Upload size={15} /> Push this device
          </button>
          <button
            className="button"
            onClick={() => {
              if (
                confirm(
                  'Replace this device’s workspace with the cloud version? Export a backup first if needed. Automatic submission will be turned off.',
                )
              )
                void run(pullCloud, 'Cloud workspace restored. Agent is paused.');
            }}
          >
            <Download size={15} /> Pull cloud version
          </button>
        </div>
        <p className="fine-print">
          If another device has newer changes, a push fails instead of overwriting them. Pulling
          restores the cloud snapshot and pauses execution.
        </p>
      </section>
      <section className="panel form-panel">
        <h2>Data portability</h2>
        <p className="muted">
          Backups contain your personal information, resumes, and application history. Connection
          credentials are excluded.
        </p>
        <div className="button-row">
          <button
            className="button"
            onClick={() =>
              void run(async () => {
                const { download } = await import('./documents');
                download(
                  new Blob([JSON.stringify(await getState(), null, 2)], {
                    type: 'application/json',
                  }),
                  'fieldwork-backup.json',
                );
              })
            }
          >
            <Download size={15} /> Export backup
          </button>
          <label className="button file-button">
            <Upload size={15} /> Restore backup
            <input
              type="file"
              accept="application/json,.json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file && confirm('Replace the current workspace with this backup?'))
                  void run(async () => {
                    if (file.size > 8_000_000) throw new Error('Backup is too large.');
                    await dispatch({ type: 'IMPORT', payload: JSON.parse(await file.text()) });
                  }, 'Backup restored.');
                e.target.value = '';
              }}
            />
          </label>
          <button
            className="button danger"
            onClick={() => {
              if (
                confirm(
                  `Clear the local workspace (${state.jobs.length} jobs)? Connection settings remain on this device.`,
                )
              )
                void run(() => dispatch({ type: 'RESET' }), 'Workspace cleared.');
            }}
          >
            Clear workspace
          </button>
        </div>
      </section>
    </>
  );
}
