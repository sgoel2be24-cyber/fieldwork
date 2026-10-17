import { useEffect, useState } from 'react';
import { ExternalLink, PanelRightOpen } from 'lucide-react';
import type { DiscoveryConfig } from './discovery-model';
import { portalNames, portalSearchUrl, type Portal } from './portals';
import { inExtension } from './storage';
import { dispatch } from './dispatch';
import type { Run } from './ui';
import { backendHealth } from './commands';
const portals: Portal[] = ['linkedin', 'naukri', 'indeed'];
export function PortalSources({
  config,
  roles,
  locations,
  update,
  persist,
  run,
  busy,
}: {
  config: DiscoveryConfig;
  roles: string[];
  locations: string[];
  update: (config: DiscoveryConfig) => void;
  persist: () => Promise<unknown>;
  run: Run;
  busy: boolean;
}) {
  const [message, setMessage] = useState('');
  const [health, setHealth] = useState<Awaited<ReturnType<typeof backendHealth>> | null>(null);
  useEffect(() => {
    let active = true;
    void backendHealth()
      .then((h) => {
        if (active) setHealth(h);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  return (
    <section className="panel form-panel">
      <div className="section-heading">
        <h2>LinkedIn, Naukri & Indeed</h2>
        <span className="pill neutral">Browser import + optional index</span>
      </div>
      <p className="muted">
        Search a board, open Fieldwork from Chrome’s toolbar on that page, then import its loaded
        listings. Result cards enter New finds for review; a full open job description can be saved
        directly. No extra API key is needed for browser imports.
      </p>
      <div className="button-row">
        {portals.map((p) => (
          <a
            key={p}
            className="button"
            href={portalSearchUrl(p, roles, locations[0])}
            target="_blank"
            rel="noreferrer"
          >
            Search {portalNames[p]} <ExternalLink size={14} />
          </a>
        ))}
        <button
          className="button primary"
          disabled={busy || !inExtension()}
          onClick={() =>
            void run(async () => {
              setMessage('');
              await persist();
              const r = await dispatch<{ added: number; skipped: number; limited: boolean }>({
                type: 'CAPTURE_PORTAL',
              });
              setMessage(
                `${r.added} new finds imported; ${r.skipped} filtered or duplicate records.${r.limited ? ' First 30 loaded listings only.' : ''} Check New finds below.`,
              );
            })
          }
        >
          <PanelRightOpen size={15} /> Import open job page
        </button>
      </div>
      <p className="fine-print">
        Search links use the first location and Naukri uses the first role. Imports read up to 30
        loaded job records without navigating, scrolling or submitting. Finish any login or human
        verification yourself. Unknown job locations stay hidden when a location filter is set.
      </p>
      {!inExtension() ? (
        <p className="fine-print">Open the installed Chrome extension to import a browser page.</p>
      ) : null}
      {message ? (
        <p role="status" className="inline-status">
          {message}
        </p>
      ) : null}
      <label className="discovery-option">
        <input
          type="checkbox"
          checked={config.googleJobs}
          onChange={(e) => update({ ...config, googleJobs: e.target.checked })}
        />
        Scheduled discovery through Google Jobs
      </label>
      <p className="fine-print">
        Connect SearchApi.io (SEARCHAPI_API_KEY) or SerpApi (SERPAPI_API_KEY) on your backend. They
        are different services and their keys cannot be interchanged. Uses indexed postings with
        links to the boards selected below; it does not crawl these sites directly. First 10 results
        per location, up to 3 locations. Identical searches use a six-hour cache. SearchApi.io has a
        conservative 90-request trial cap with no automatic reset; SerpApi has a 200-request UTC
        calendar-month cap. Refresh now respects these limits. Employer feeds keep their usual
        10/15-minute schedule.
      </p>
      <div className="button-row">
        <button
          className="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              setHealth(await backendHealth());
            })
          }
        >
          Check search connection
        </button>
        {health ? (
          <span role="status" className="fine-print">
            {health.googleJobsConfigured
              ? `${health.googleJobsProvider === 'searchapi' ? 'SearchApi.io' : 'SerpApi'} key configured on backend · ${health.googleJobsRequestLimit} requests ${health.googleJobsBudgetPeriod === 'lifetime' ? 'total trial cap' : 'per UTC month'}. Refresh to verify provider access.`
              : 'No search-provider key configured on backend. Browser imports remain available.'}
          </span>
        ) : null}
      </div>
      <div className="button-row" role="group" aria-label="Job boards to include">
        {portals.map((p) => (
          <label key={p} className="discovery-option">
            <input
              type="checkbox"
              checked={config.portals.includes(p)}
              onChange={(e) =>
                update({
                  ...config,
                  portals: e.target.checked
                    ? [...config.portals, p]
                    : config.portals.filter((v) => v !== p),
                })
              }
            />
            {portalNames[p]}
          </label>
        ))}
      </div>
      <p className="fine-print">
        Board selections also filter browser imports. These settings are saved by Refresh now, Save
        search settings or Import open job page. Index coverage and job availability vary; no source
        guarantees every vacancy.
      </p>
    </section>
  );
}
