import { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw, Save, Search, X } from 'lucide-react';
import { jobKey, type AppState, type Candidate } from './model';
import { type DiscoveryConfig } from './discovery-model';
import { dispatch } from './dispatch';
import { effectiveConfig } from './discovery';
import { discoveryQueryKey, matchingDiscoveryCandidates } from './discovery-filter';
import { inExtension } from './storage';
import { Empty, Field, type Run } from './ui';

const time = (s: string) => (s ? new Date(s).toLocaleString() : 'Not checked yet');
const lines = (s: string) => [
  ...new Set(
    s
      .split('\n')
      .map((v) => v.trim())
      .filter(Boolean),
  ),
];
export function Discovery({
  state,
  busy,
  run,
  save,
}: {
  state: AppState;
  busy: boolean;
  run: Run;
  save: (candidate: Candidate) => void;
}) {
  const [settings, setSettings] = useState(state.discovery.config);
  const [roles, setRoles] = useState(settings.roles.join('\n'));
  const [locations, setLocations] = useState(settings.locations.join('\n'));
  const [boards, setBoards] = useState(
    settings.boards.map((b) => `${b.provider}/${b.board}`).join('\n'),
  );
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);
  const configKey = JSON.stringify(state.discovery.config);
  // Restore/pull may replace settings while this page is open.
  useEffect(() => {
    setSettings(state.discovery.config);
    setRoles(state.discovery.config.roles.join('\n'));
    setLocations(state.discovery.config.locations.join('\n'));
    setBoards(state.discovery.config.boards.map((b) => `${b.provider}/${b.board}`).join('\n'));
  }, [configKey]);
  const config = (): DiscoveryConfig => ({
    ...settings,
    roles: lines(roles),
    locations: lines(locations),
    boards: lines(boards).map((line) => {
      const match = /^(greenhouse|lever)\/([a-zA-Z0-9_-]{1,80})$/.exec(line);
      if (!match) throw new Error('Use greenhouse/company or lever/company, one per line.');
      return { provider: match[1] as 'greenhouse' | 'lever', board: match[2] };
    }),
  });
  const persist = () => dispatch({ type: 'DISCOVERY_CONFIG', payload: config() });
  const active = state.discovery.runningUntil > now;
  // Filter immediately against the edited fields, even before Save/Refresh.
  const draftState = {
    ...state,
    discovery: {
      ...state.discovery,
      config: {
        ...settings,
        roles: lines(roles),
        locations: lines(locations),
      },
    },
  };
  const effective = effectiveConfig(draftState);
  const reportsCurrent = state.discovery.lastSearchKey === discoveryQueryKey(effective);
  const next = state.discovery.lastAttemptAt
    ? Date.parse(state.discovery.lastAttemptAt) + state.discovery.config.intervalMinutes * 60_000
    : now;
  const savedKeys = new Set(state.jobs.map(jobKey));
  const cached = state.discovery.inbox.filter((c) => !savedKeys.has(jobKey(c.job)));
  const unsaved = matchingDiscoveryCandidates(cached, effective);
  const hidden = cached.length - unsaved.length;
  const linkedin = new URL('https://www.linkedin.com/jobs/search/');
  linkedin.searchParams.set('keywords', effective.roles.join(' OR '));
  if (effective.locations.length) linkedin.searchParams.set('location', effective.locations[0]);
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">KEEP YOUR SEARCH MOVING</p>
          <h1>Discover new opportunities.</h1>
          <p>Refresh selected sources, review new finds, and save your favorites.</p>
        </div>
        <button
          className="button primary"
          disabled={busy || active || state.settings.demoMode}
          onClick={() =>
            void run(async () => {
              await persist();
              await dispatch({ type: 'DISCOVERY_REFRESH' });
            }, 'Refresh finished. Check the source results below.')
          }
        >
          <RefreshCw size={16} className={active ? 'spin' : ''} />{' '}
          {active ? 'Refreshing…' : 'Refresh now'}
        </button>
      </div>
      <section className="panel form-panel">
        <div className="section-heading">
          <h2>
            <Search size={18} /> Your live search
          </h2>
          <span className={`pill ${state.discovery.config.enabled ? 'green' : 'neutral'}`}>
            {state.discovery.config.enabled
              ? `Every ${state.discovery.config.intervalMinutes} min`
              : 'Manual refresh'}
          </span>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(persist, 'Discovery settings saved.');
          }}
        >
          <div className="form-grid">
            <Field
              label="Roles or keywords"
              hint="One per line, up to 3. Leave blank to use the first 3 profile target roles."
            >
              <textarea
                rows={3}
                value={roles}
                onChange={(e) => setRoles(e.target.value)}
                placeholder="Operations Manager"
              />
            </Field>
            <Field
              label="Locations"
              hint="One per line, up to 3. Leave blank to use profile locations. Use Remote for remote roles."
            >
              <textarea
                rows={3}
                value={locations}
                onChange={(e) => setLocations(e.target.value)}
                placeholder="Choose any city or country"
              />
            </Field>
            <Field label="Refresh interval">
              <select
                value={settings.intervalMinutes}
                onChange={(e) =>
                  setSettings({ ...settings, intervalMinutes: Number(e.target.value) as 10 | 15 })
                }
              >
                <option value={10}>Every 10 minutes</option>
                <option value={15}>Every 15 minutes</option>
              </select>
            </Field>
            <Field label="Automatic discovery">
              <select
                value={String(settings.enabled)}
                onChange={(e) => setSettings({ ...settings, enabled: e.target.value === 'true' })}
              >
                <option value="false">Off — refresh manually</option>
                <option value="true">On — keep checking</option>
              </select>
            </Field>
          </div>
          <label className="discovery-option">
            <input
              type="checkbox"
              checked={settings.arbeitnow}
              onChange={(e) => setSettings({ ...settings, arbeitnow: e.target.checked })}
            />{' '}
            Arbeitnow public feed · Europe · latest 100 postings
          </label>
          <label className="discovery-option">
            <input
              type="checkbox"
              checked={settings.webSearch}
              onChange={(e) => setSettings({ ...settings, webSearch: e.target.checked })}
            />{' '}
            Broader web search · indexed previews, including LinkedIn
          </label>
          <p className="fine-print">
            Web search needs BRAVE_SEARCH_API_KEY on your backend and uses one search request per
            refresh. Indexed previews without a structured job location are excluded when a location
            filter is set. It returns up to 20 indexed pages from the past week. These may include
            expired jobs or results that are not individual vacancies.
          </p>
          <Field
            label="Company boards to watch"
            hint="Up to 6, one per line: greenhouse/company or lever/company. Use the company slug from its careers URL."
          >
            <textarea
              rows={3}
              value={boards}
              onChange={(e) => setBoards(e.target.value)}
              placeholder={'greenhouse/company\nlever/company'}
            />
          </Field>
          <button className="button" type="submit" disabled={busy || active}>
            <Save size={15} /> Save search settings
          </button>
        </form>
        <p className="fine-print">
          {inExtension()
            ? 'Scheduled checks continue when the side panel is closed, while Chrome and your backend are running.'
            : 'Preview checks run while this page is open. Install the extension to check with the side panel closed.'}{' '}
          Sleeping devices may delay checks. This searches the selected sources; it cannot scan
          every website or bypass login screens.
        </p>
        <div className="discovery-status" role="status">
          <span>Last checked: {time(state.discovery.lastFinishedAt)}</span>
          {reportsCurrent ? (
            <span>{state.discovery.lastAdded} new in the last completed refresh</span>
          ) : (
            <span>Refresh to check the current search filters.</span>
          )}
          {state.discovery.config.enabled ? (
            <span>
              Next check:{' '}
              {active
                ? 'Refresh in progress'
                : next <= now
                  ? 'Due shortly'
                  : time(new Date(next).toISOString())}
            </span>
          ) : null}
        </div>
        {state.discovery.error ? (
          <p role="alert" className="callout">
            {state.discovery.error}
          </p>
        ) : null}
        {state.discovery.reports.length && reportsCurrent ? (
          <div className="source-results" aria-label="Source refresh results">
            {state.discovery.reports.map((r) => (
              <div key={r.source} className="source-result">
                <strong>{r.source}</strong>
                <span className={`pill ${r.status === 'ok' ? 'green' : 'neutral'}`}>
                  {r.status === 'ok'
                    ? `${r.fetched} fetched · ${r.matched} matched · ${r.skipped} skipped`
                    : r.status === 'unconfigured'
                      ? 'Needs connection'
                      : 'Unavailable'}
                </span>
                <p className="fine-print">{r.message}</p>
              </div>
            ))}
          </div>
        ) : null}
      </section>
      <section className="panel form-panel">
        <div className="section-heading">
          <h2>
            New finds <span className="count-label">{unsaved.length}</span>
          </h2>
          <a className="text-button" href={linkedin.toString()} target="_blank" rel="noreferrer">
            Search LinkedIn <ExternalLink size={14} />
          </a>
        </div>
        {effective.locations.length ? (
          <p className="info-note" role="status">
            Showing locations matching: {effective.locations.join(' or ')}. Jobs with unknown
            locations are hidden.
          </p>
        ) : null}
        {hidden ? (
          <p className="fine-print" role="status">
            {hidden} cached {hidden === 1 ? 'find does' : 'finds do'} not match the current filters
            or selected sources and {hidden === 1 ? 'is' : 'are'} hidden. Your saved Opportunities
            are unchanged.
          </p>
        ) : null}
        <p className="muted">
          New means first found by Fieldwork. Check the original posting for its date and
          availability. The inbox keeps the latest 100 finds; saving a favorite moves it into
          Opportunities.
        </p>
        {unsaved.length ? (
          <div className="discovery-list">
            {unsaved.map((c) => (
              <article key={c.job.id} className="discovery-card">
                <div className="section-heading">
                  <span className="pill neutral">{c.job.source}</span>
                  <button
                    className="icon-button"
                    aria-label={`Dismiss ${c.job.title}`}
                    onClick={() =>
                      void run(() => dispatch({ type: 'DISCOVERY_DISMISS', payload: c.job.id }))
                    }
                  >
                    <X size={16} />
                  </button>
                </div>
                <h3>{c.job.title}</h3>
                <p>
                  {[c.job.company, c.job.location].filter(Boolean).join(' · ') ||
                    'Check employer and location on the listing'}
                </p>
                <p className="discovery-excerpt">
                  {c.job.description.slice(0, 250)}
                  {c.job.description.length > 250 ? '…' : ''}
                </p>
                <small>First found {time(c.firstSeenAt)}</small>
                {c.previewOnly ? (
                  <p className="fine-print">
                    Preview or shortened description · open the listing and provide the full job
                    description before saving.
                  </p>
                ) : null}
                <div className="button-row">
                  <a href={c.job.url} className="button" target="_blank" rel="noreferrer">
                    <ExternalLink size={15} /> Open listing
                  </a>
                  <button className="button primary" onClick={() => save(c)}>
                    <Save size={15} /> {c.previewOnly ? 'Review & save' : 'Save opportunity'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <Empty
            title={
              effective.locations.length
                ? `No matching opportunities for ${effective.locations.join(' or ')}.`
                : 'No opportunities match this search.'
            }
          >
            Choose roles, locations, and sources above, then refresh. Arbeitnow mainly covers
            Europe; no matching location may be available. Check each source result for connection
            errors. Favorites and dismissed jobs will not reappear during the recent discovery
            history.
          </Empty>
        )}
      </section>
    </>
  );
}
