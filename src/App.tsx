import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowUpRight,
  ArrowRight,
  BriefcaseBusiness,
  LayoutDashboard,
  FileText,
  UserRound,
  Activity,
  Settings2,
  Plus,
  Search,
  Pause,
  Play,
  Check,
  Sparkles,
  MapPin,
  ExternalLink,
  Download,
  Upload,
  X,
  CircleCheck,
  CircleAlert,
  ChevronRight,
  Layers3,
  PanelRightOpen,
  Globe,
  LoaderCircle,
  Trash2,
} from 'lucide-react';
import { initialState, uid, type AppState, type Job, type Resume, type Plan } from './model';
import { getState, subscribe, inExtension } from './storage';
import { dispatch } from './dispatch';
import { makeJob } from './commands';
import { api } from './api';
import { assessJob } from './policy';
import { checkResume } from './quality';
import { Profile } from './Profile';
import { Connections } from './Connections';
import { Discovery } from './DiscoveryPanel';
import { Modal, Field, Empty, type Run } from './ui';

type View = 'discovery' | 'overview' | 'jobs' | 'resumes' | 'profile' | 'activity' | 'connections';
const nav = [
  ['overview', 'Overview', LayoutDashboard],
  ['discovery', 'Discover jobs', Search],
  ['jobs', 'Opportunities', BriefcaseBusiness],
  ['resumes', 'Resume library', FileText],
  ['profile', 'Profile & preferences', UserRound],
  ['activity', 'Activity', Activity],
  ['connections', 'Connections', Settings2],
] as const;
const statusText: Record<Job['status'], string> = {
  saved: 'Saved',
  prepared: 'Ready to apply',
  running: 'In progress',
  needs_input: 'Needs attention',
  submission_unknown: 'Check submission',
  submitted: 'Applied',
  skipped: 'Skipped',
};
const date = (raw: string) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(raw));
export function App() {
  const [state, setState] = useState<AppState>(initialState),
    [loaded, setLoaded] = useState(false),
    [view, setView] = useState<View>('overview');
  const [busy, setBusy] = useState(false),
    [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  const [modal, setModal] = useState<'job' | 'resume' | 'discover' | null>(null),
    [selected, setSelected] = useState<string | null>(null),
    [captured, setCaptured] = useState<Partial<Job>>({}),
    [search, setSearch] = useState(''),
    [filter, setFilter] = useState('all');
  useEffect(() => {
    let live = true;
    const reload = () => {
      void getState()
        .then((s) => {
          if (live) {
            setState(s);
            setLoaded(true);
          }
        })
        .catch((e) => {
          if (live) {
            setToast({ text: e.message, error: true });
            setLoaded(true);
          }
        });
    };
    reload();
    const unsubscribe = subscribe(reload);
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);
  const run: Run = async (operation, success) => {
    setBusy(true);
    setToast(null);
    try {
      await operation();
      if (success) setToast({ text: success, error: false });
      return true;
    } catch (error) {
      setToast({
        text: error instanceof Error ? error.message : 'Something went wrong.',
        error: true,
      });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const jobs = state.jobs.filter(
    (j) =>
      `${j.title} ${j.company} ${j.location}`.toLowerCase().includes(search.toLowerCase()) &&
      (filter === 'all' || j.status === filter),
  );
  const activeJob = state.jobs.find((j) => j.id === selected),
    activePlan = state.plans.find((p) => p.id === activeJob?.planId);
  const profileReady = !!state.profile.fullName && !!state.profile.email;
  const setup =
    Number(profileReady) + Number(state.resumes.length > 0) + Number(state.jobs.length > 0);
  const attention = state.jobs.filter((j) =>
    ['needs_input', 'submission_unknown'].includes(j.status),
  ).length;
  const prepared = state.jobs.filter((j) => j.status === 'prepared').length;
  const applied = state.jobs.filter((j) => j.status === 'submitted').length;
  const setSettings = (settings: Partial<AppState['settings']>) =>
    run(() => dispatch({ type: 'SETTINGS', payload: settings }));
  const capture = () =>
    run(async () => {
      const job = await dispatch<Partial<Job>>({ type: 'CAPTURE' });
      setCaptured(job);
      setModal('job');
    });
  const start = (job: Job) =>
    run(async () => {
      if (!inExtension())
        throw new Error(
          'Load the Chrome extension to run browser actions. The preview can manage your profile and jobs.',
        );
      const origin = new URL(job.url).origin + '/*';
      if (!(await chrome.permissions.request({ origins: [origin] })))
        throw new Error('Site access was not granted.');
      await dispatch({ type: 'RUN', payload: job.id });
    }, 'Application run finished. See the application record for its outcome.');
  const demo = () =>
    run(async () => {
      if (state.jobs.length || state.resumes.length || state.profile.fullName) {
        if (
          !confirm(
            'Replace your local workspace with fictional demo data? Export a backup first if needed.',
          )
        )
          return;
      }
      await dispatch({
        type: 'DEMO',
        payload: inExtension() ? 'http://127.0.0.1:5187' : location.origin,
      });
      setView('overview');
    }, 'Fictional demo loaded. No Fireworks call or real application was made.');
  const queueControl = () =>
    run(async () => {
      if (state.settings.queueEnabled) {
        await dispatch({ type: 'QUEUE_STOP' });
        return;
      }
      if (!inExtension()) throw new Error('Install the Chrome extension to run the queue.');
      const candidates = state.jobs.filter(
        (j) => ['saved', 'prepared'].includes(j.status) && assessJob(j, state.profile).eligible,
      );
      if (!candidates.length) throw new Error('Save an eligible opportunity first.');
      const origins = [...new Set(candidates.map((j) => new URL(j.url).origin + '/*'))];
      if (!(await chrome.permissions.request({ origins })))
        throw new Error('Job-site access was not granted.');
      await dispatch({ type: 'QUEUE_START' });
    });
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            setView('overview');
          }}
        >
          <span className="brand-mark">
            <ArrowUpRight size={23} />
          </span>
          fieldwork<span className="brand-dot">.</span>
        </a>
        <div className="workspace-label">PERSONAL WORKSPACE</div>
        <nav aria-label="Main navigation">
          {nav.map(([key, label, Icon]) => (
            <button
              key={key}
              aria-label={label}
              title={label}
              className={`nav-item ${view === key ? 'active' : ''}`}
              aria-current={view === key ? 'page' : undefined}
              onClick={() => {
                setView(key);
                setSearch('');
                setFilter('all');
              }}
            >
              <Icon size={18} />
              <span>{label}</span>
              {key === 'jobs' && state.jobs.length ? (
                <span className="nav-count">{state.jobs.length}</span>
              ) : null}
              {key === 'activity' && attention ? <span className="attention-dot" /> : null}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="quiet-card">
            <span className="tiny-spark">
              <Sparkles size={16} />
            </span>
            <strong>A more considered search.</strong>
            <p>Your experience. Your preferences. Your next chapter.</p>
          </div>
          <button className="account" onClick={() => setView('profile')}>
            <span className="avatar">
              {state.profile.fullName ? (
                state.profile.fullName
                  .split(/\s+/)
                  .map((n) => n[0])
                  .slice(0, 2)
                  .join('')
              ) : (
                <UserRound size={18} />
              )}
            </span>
            <span>
              <strong>{state.profile.fullName || 'Your workspace'}</strong>
              <small>Personal job search</small>
            </span>
            <ChevronRight size={15} />
          </button>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            Workspace <span>/</span> <strong>{nav.find(([key]) => key === view)?.[1]}</strong>
          </div>
          <div className="topbar-right">
            <span className="local-badge">
              <span />
              {state.settings.demoMode ? 'Demo workspace' : 'Device storage'}
            </span>
            {inExtension() ? (
              <button
                className="icon-button"
                title="Open full workspace"
                aria-label="Open full workspace"
                onClick={() => chrome.tabs.create({ url: chrome.runtime.getURL('index.html') })}
              >
                <ArrowUpRight size={18} />
              </button>
            ) : (
              <span className="preview-label">Browser preview</span>
            )}
          </div>
        </header>
        <main className="content" aria-busy={busy}>
          {state.settings.demoMode ? (
            <div className="demo-banner">
              <span>
                <Sparkles size={16} /> Fictional demo · No applications go to an employer.
              </span>
              <button
                onClick={() => {
                  if (confirm('Clear the demo workspace?'))
                    void run(() => dispatch({ type: 'RESET' }), 'Demo cleared.');
                }}
              >
                Exit demo <X size={14} />
              </button>
            </div>
          ) : null}
          {view === 'overview' ? (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">YOUR NEXT CHAPTER</p>
                  <h1>
                    Good things are ahead
                    {state.profile.fullName ? `, ${state.profile.fullName.split(' ')[0]}` : ''}.
                  </h1>
                  <p>A little less busywork. A little more possibility.</p>
                </div>
                <button
                  className="button primary"
                  onClick={() => {
                    setCaptured({});
                    setModal('job');
                  }}
                >
                  <Plus size={17} /> Add opportunity
                </button>
              </div>
              <div className="hero-grid">
                <section className="hero">
                  <div className="hero-copy">
                    <span className="tag">
                      <span className="status-light" />{' '}
                      {state.settings.paused ? 'AGENT ON STANDBY' : 'AGENT READY'}
                    </span>
                    <h2>
                      Your experience.
                      <br />A world of opportunity.
                    </h2>
                    <p>
                      One thoughtful workspace to find the right roles,
                      <br className="desktop-break" /> prepare your applications, and keep moving
                      forward.
                    </p>
                    <button
                      className="hero-link"
                      onClick={() => setView(setup < 2 ? 'profile' : 'jobs')}
                    >
                      {setup < 2 ? 'Make it yours' : 'Explore your opportunities'}{' '}
                      <ArrowUpRight size={18} />
                    </button>
                  </div>
                  <div className="hero-art" aria-hidden="true">
                    <div className="orbit orbit-one" />
                    <div className="orbit orbit-two" />
                    <div className="art-paper back" />
                    <div className="art-paper front">
                      <div className="art-icon">
                        <ArrowUpRight size={34} />
                      </div>
                      <div className="art-line long" />
                      <div className="art-line" />
                      <div className="art-line short" />
                      <div className="art-stamp">
                        <Check size={16} /> NEXT CHAPTER
                      </div>
                    </div>
                    <div className="art-star">✳</div>
                    <span className="art-plus">+</span>
                  </div>
                </section>
                <section className="panel setup-panel">
                  <div className="section-heading">
                    <h2>Your starting point</h2>
                    <span className="count-label">{setup} / 3</span>
                  </div>
                  <p className="muted">A little context goes a long way.</p>
                  <div className="setup-progress">
                    <span style={{ width: `${(setup / 3) * 100}%` }} />
                  </div>
                  {[
                    {
                      done: profileReady,
                      title: 'Introduce yourself',
                      sub: 'Experience & preferences',
                      action: () => setView('profile'),
                    },
                    {
                      done: state.resumes.length > 0,
                      title: 'Add your resume',
                      sub: 'Your career, in your words',
                      action: () => setModal('resume'),
                    },
                    {
                      done: state.jobs.length > 0,
                      title: 'Save a first opportunity',
                      sub: 'Start with a role you like',
                      action: () => setModal('job'),
                    },
                  ].map((step, i) => (
                    <button className="setup-step" key={step.title} onClick={step.action}>
                      <span className={`step-number ${step.done ? 'complete' : ''}`}>
                        {step.done ? <Check size={13} /> : `0${i + 1}`}
                      </span>
                      <span>
                        <strong>{step.title}</strong>
                        <small>{step.sub}</small>
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  ))}
                </section>
              </div>
              <div className="stats-grid">
                {[
                  {
                    label: 'Opportunities saved',
                    value: state.jobs.length,
                    sub: 'Room for possibility',
                    icon: BriefcaseBusiness,
                  },
                  {
                    label: 'Ready to apply',
                    value: prepared,
                    sub: 'Materials prepared',
                    icon: FileText,
                  },
                  {
                    label: 'Applications sent',
                    value: applied,
                    sub: 'Confirmed submissions',
                    icon: ArrowUpRight,
                  },
                  {
                    label: 'Needs your attention',
                    value: attention,
                    sub: 'A little input needed',
                    icon: CircleAlert,
                  },
                ].map(({ label, value, sub, icon: Icon }) => (
                  <div className="stat" key={label}>
                    <div>
                      <span>{label}</span>
                      <Icon size={17} />
                    </div>
                    <strong>{value.toString().padStart(2, '0')}</strong>
                    <small>{sub}</small>
                  </div>
                ))}
              </div>
              <div className="lower-grid">
                <section className="panel">
                  <div className="section-heading">
                    <div>
                      <p className="eyebrow">THE SHORTLIST</p>
                      <h2>Your opportunities</h2>
                    </div>
                    <button className="text-button" onClick={() => setView('jobs')}>
                      View all <ArrowRight size={15} />
                    </button>
                  </div>
                  {state.jobs.length ? (
                    <div className="job-list compact">
                      {state.jobs.slice(0, 3).map((job) => (
                        <JobCard key={job.id} job={job} onSelect={() => setSelected(job.id)} />
                      ))}
                    </div>
                  ) : (
                    <Empty
                      title="Your next role starts here."
                      action={
                        <button
                          className="button"
                          onClick={() => {
                            setCaptured({});
                            setModal('job');
                          }}
                        >
                          <Plus size={15} /> Save an opportunity
                        </button>
                      }
                    >
                      Found something interesting? Save the listing and let Fieldwork help with the
                      next steps.
                    </Empty>
                  )}
                </section>
                <AgentDesk
                  state={state}
                  setSettings={setSettings}
                  viewActivity={() => setView('activity')}
                  queueControl={queueControl}
                />
              </div>
              <div className="demo-footer">
                <span>
                  <Layers3 size={16} /> Want to get a feel for the workspace?
                </span>
                <button className="text-button" onClick={() => void demo()}>
                  Try the demo <ArrowUpRight size={15} />
                </button>
              </div>
            </>
          ) : null}
          {view === 'discovery' ? (
            <Discovery
              state={state}
              busy={busy}
              run={run}
              save={(c) => {
                if (c.job.source === 'smartrecruiters') {
                  void run(
                    () => dispatch({ type: 'DISCOVERY_SAVE', payload: c.job.id }),
                    'Full employer posting saved.',
                  );
                } else if (c.previewOnly) {
                  setCaptured({
                    ...c.job,
                    source: c.job.source.includes('preview')
                      ? c.job.source
                      : `${c.job.source} · preview`,
                    description: c.job.source.endsWith(' · Google Jobs') ? c.job.description : '',
                    note: 'Search preview: verify the employer and review or paste the full job description.',
                  });
                  setModal('job');
                } else
                  void run(
                    () => dispatch({ type: 'ADD_JOBS', payload: [c.job] }),
                    'Opportunity saved.',
                  );
              }}
            />
          ) : null}
          {view === 'jobs' ? (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">FIND YOUR FIT</p>
                  <h1>Possibilities, in one place.</h1>
                  <p>Save, prepare, and track the roles that matter to you.</p>
                </div>
                <div className="button-row">
                  <button className="button" onClick={() => setView('discovery')}>
                    <Search size={16} /> Discover jobs
                  </button>
                  <button className="button" onClick={() => setModal('discover')}>
                    <Globe size={16} /> Company boards
                  </button>
                  <button
                    className="button primary"
                    onClick={() => {
                      setCaptured({});
                      setModal('job');
                    }}
                  >
                    <Plus size={16} /> Add job
                  </button>
                </div>
              </div>
              <div className="toolbar">
                <label className="search">
                  <Search size={17} />
                  <input
                    aria-label="Search opportunities"
                    placeholder="Search role, company or location"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
                <select
                  aria-label="Filter by application status"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="all">All stages</option>
                  {Object.entries(statusText).map(([key, value]) => (
                    <option key={key} value={key}>
                      {value}
                    </option>
                  ))}
                </select>
                <button
                  className="button"
                  disabled={busy || !inExtension()}
                  onClick={() => void capture()}
                >
                  <PanelRightOpen size={16} /> Save current tab
                </button>
              </div>
              <div className="job-list">
                {jobs.length ? (
                  jobs.map((job) => (
                    <JobCard key={job.id} job={job} onSelect={() => setSelected(job.id)} />
                  ))
                ) : (
                  <Empty
                    title={
                      state.jobs.length ? 'No matching opportunities.' : 'Build your shortlist.'
                    }
                  >
                    Add a job link, save an open tab with the extension, or import a company’s
                    public job board.
                  </Empty>
                )}
              </div>
              <p className="fine-print">
                Company imports currently support Greenhouse and Lever. Other listings can be saved
                manually. Discover jobs can refresh saved sources and optional indexed web search.
              </p>
            </>
          ) : null}
          {view === 'resumes' ? (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">YOUR CAREER, WELL TOLD</p>
                  <h1>Ready for the right role.</h1>
                  <p>
                    Keep your source resumes together. Tailored versions live with each application.
                  </p>
                </div>
                <button className="button primary" onClick={() => setModal('resume')}>
                  <Upload size={16} /> Add resume
                </button>
              </div>
              <div className="resume-grid">
                {state.resumes.map((resume) => (
                  <section className="panel resume-card" key={resume.id}>
                    <span className="document-icon">
                      <FileText size={26} />
                    </span>
                    <span className="resume-label">SOURCE RESUME</span>
                    <h2>{resume.name}</h2>
                    <p>
                      {resume.text.length.toLocaleString()} characters · Added{' '}
                      {date(resume.createdAt)}
                    </p>
                    <div className="resume-excerpt">{resume.text.slice(0, 260)}</div>
                    <div className="button-row">
                      <button
                        className={`button ${state.settings.defaultResumeId === resume.id ? 'chosen' : ''}`}
                        onClick={() => void setSettings({ defaultResumeId: resume.id })}
                      >
                        {state.settings.defaultResumeId === resume.id ? <Check size={15} /> : null}
                        {state.settings.defaultResumeId === resume.id
                          ? 'Default resume'
                          : 'Use as default'}
                      </button>
                      <button
                        className="icon-button"
                        aria-label={`Download ${resume.name}`}
                        onClick={() =>
                          void run(async () => {
                            const { download, resumeBlob } = await import('./documents');
                            download(await resumeBlob(resume.text), `${resume.name}.docx`);
                          })
                        }
                      >
                        <Download size={17} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label={`Delete ${resume.name}`}
                        onClick={() => {
                          if (
                            confirm(
                              'Remove this source resume? Existing application records remain.',
                            )
                          )
                            void run(() => dispatch({ type: 'DELETE_RESUME', payload: resume.id }));
                        }}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </section>
                ))}
              </div>
              {!state.resumes.length ? (
                <section className="panel">
                  <Empty
                    title="Start with your story."
                    action={
                      <button className="button" onClick={() => setModal('resume')}>
                        <Plus size={15} /> Add a resume
                      </button>
                    }
                  >
                    Upload a PDF or DOCX through your backend, or paste your resume text to get
                    started locally.
                  </Empty>
                </section>
              ) : null}
              <div className="info-note">
                <CircleCheck size={18} />
                <p>
                  Exports use a simple, single-column DOCX layout. Readability and job alignment
                  checks are estimates; employer ATS scores are not available here.
                </p>
              </div>
            </>
          ) : null}
          {view === 'profile' ? (
            <Profile
              key={state.settings.demoMode ? 'demo' : 'personal'}
              profile={state.profile}
              run={run}
            />
          ) : null}
          {view === 'connections' ? <Connections state={state} run={run} /> : null}
          {view === 'activity' ? (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">A CLEAR TRAIL</p>
                  <h1>Every step, accounted for.</h1>
                  <p>See what happened, what was sent, and where your input is needed.</p>
                </div>
              </div>
              <section className="panel activity-list">
                {state.events.length ? (
                  state.events.map((e) => (
                    <div className="activity-item" key={e.id}>
                      <span className={`event-icon ${e.kind}`}>
                        {e.kind === 'success' ? (
                          <Check size={16} />
                        ) : e.kind === 'attention' ? (
                          <CircleAlert size={16} />
                        ) : (
                          <Activity size={16} />
                        )}
                      </span>
                      <div>
                        <p>{e.message}</p>
                        <small>{new Date(e.at).toLocaleString()}</small>
                        {e.jobId ? (
                          <button className="text-button" onClick={() => setSelected(e.jobId!)}>
                            View application <ArrowUpRight size={13} />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))
                ) : (
                  <Empty title="A fresh start.">
                    Your activity will appear as you save jobs and prepare applications.
                  </Empty>
                )}
              </section>
            </>
          ) : null}
          {!loaded ? (
            <div className="loading">
              <LoaderCircle size={20} /> Loading your workspace…
            </div>
          ) : null}
        </main>
        <footer className="app-footer">
          <span>Made for your next chapter.</span>
          <span>FIELDWORK · PERSONAL EDITION</span>
        </footer>
      </div>
      {toast ? (
        <div
          className={`toast ${toast.error ? 'error' : ''}`}
          role={toast.error ? 'alert' : 'status'}
        >
          {toast.error ? <CircleAlert size={18} /> : <CircleCheck size={18} />}
          <span>{toast.text}</span>
          <button
            className="icon-button"
            aria-label="Dismiss message"
            onClick={() => setToast(null)}
          >
            <X size={16} />
          </button>
        </div>
      ) : null}
      {busy ? (
        <div className="working" role="status">
          <LoaderCircle size={16} className="spin" /> Working…
        </div>
      ) : null}
      {modal === 'job' ? (
        <Modal title="Save an opportunity" close={() => setModal(null)}>
          <JobForm
            initial={captured}
            save={async (fields) => {
              if (
                await run(
                  () =>
                    dispatch({
                      type: 'ADD_JOBS',
                      payload: [makeJob({ ...fields, source: captured.source || 'Manual' })],
                    }),
                  'Opportunity saved.',
                )
              )
                setModal(null);
            }}
          />
        </Modal>
      ) : null}
      {modal === 'resume' ? (
        <Modal title="Add your resume" close={() => setModal(null)}>
          <ResumeForm
            run={run}
            save={async (resume) => {
              if (
                await run(() => dispatch({ type: 'ADD_RESUME', payload: resume }), 'Resume saved.')
              )
                setModal(null);
            }}
          />
        </Modal>
      ) : null}
      {modal === 'discover' ? (
        <Modal title="Explore a company board" close={() => setModal(null)}>
          <DiscoverForm
            save={async (input) => {
              if (
                await run(async () => {
                  const result = await api<{ jobs: Job[] }>('/api/discover', input);
                  await dispatch({ type: 'ADD_JOBS', payload: result.jobs });
                }, 'Company jobs imported. Duplicates were skipped.')
              )
                setModal(null);
            }}
          />
        </Modal>
      ) : null}
      {activeJob ? (
        <Modal title="Application workspace" close={() => setSelected(null)}>
          <JobDetail
            job={activeJob}
            plan={activePlan}
            state={state}
            busy={busy}
            run={run}
            start={() => start(activeJob)}
          />
        </Modal>
      ) : null}
    </div>
  );
}
function AgentDesk({
  state,
  setSettings,
  viewActivity,
  queueControl,
}: {
  state: AppState;
  setSettings: (s: Partial<AppState['settings']>) => Promise<boolean>;
  viewActivity: () => void;
  queueControl: () => Promise<boolean>;
}) {
  return (
    <section className="panel agent-desk">
      <div className="section-heading">
        <h2>
          <span className="desk-icon">
            <Sparkles size={16} />
          </span>{' '}
          Agent desk
        </h2>
        <span className={`pill ${state.settings.paused ? 'neutral' : 'green'}`}>
          {state.settings.paused ? 'Paused' : 'Ready'}
        </span>
      </div>
      <p className="muted">You set the direction. Fieldwork handles supported application steps.</p>
      <div className="agent-control">
        <div>
          <strong>Automatic submission</strong>
          <small>Submit eligible, completed forms</small>
        </div>
        <button
          className={`switch ${state.settings.autoSubmit ? 'on' : ''}`}
          role="switch"
          aria-label="Automatic submission"
          aria-checked={state.settings.autoSubmit}
          onClick={() => void setSettings({ autoSubmit: !state.settings.autoSubmit })}
        >
          <span />
        </button>
      </div>
      <div className="agent-control">
        <label htmlFor="daily-limit">
          <strong>Daily application limit</strong>
          <small>Submission attempts · UTC day</small>
        </label>
        <input
          id="daily-limit"
          aria-label="Daily application limit"
          type="number"
          min={1}
          max={100}
          value={state.settings.dailyLimit}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (n >= 1 && n <= 100) void setSettings({ dailyLimit: n });
          }}
        />
      </div>
      <button
        className="button full-width"
        onClick={() => void setSettings({ paused: !state.settings.paused })}
      >
        {state.settings.paused ? <Play size={15} /> : <Pause size={15} />}{' '}
        {state.settings.paused ? 'Resume agent' : 'Pause agent'}
      </button>
      <button
        className="button full-width"
        disabled={!state.settings.autoSubmit && !state.settings.queueEnabled}
        onClick={() => void queueControl()}
      >
        {state.settings.queueEnabled ? 'Stop application queue' : 'Start application queue'}
      </button>
      <button className="text-button desk-footer" onClick={viewActivity}>
        View activity <ArrowRight size={14} />
      </button>
    </section>
  );
}
function JobCard({ job, onSelect }: { job: Job; onSelect: () => void }) {
  return (
    <button className="job-card" onClick={onSelect}>
      <span className="company-icon">{(job.company || job.title).slice(0, 1).toUpperCase()}</span>
      <span className="job-main">
        <strong>{job.title}</strong>
        <span>
          {job.company || 'Company not specified'} <span className="dot-separator">·</span>{' '}
          {job.location || 'Location not specified'}
        </span>
      </span>
      <span className={`pill status-${job.status}`}>{statusText[job.status]}</span>
      <ArrowUpRight className="job-arrow" size={18} />
    </button>
  );
}
function JobForm({
  initial,
  save,
}: {
  initial: Partial<Job>;
  save: (fields: Partial<Job> & Pick<Job, 'title' | 'url'>) => Promise<void>;
}) {
  const [j, setJ] = useState({
    title: initial.title || '',
    company: initial.company || '',
    location: initial.location || '',
    url: initial.url || '',
    description: initial.description || '',
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save(j);
      }}
    >
      <p className="muted">
        Paste the employer’s application URL and the job description. You can save listings from any
        source.
      </p>
      {initial.source?.includes('preview') ? (
        <p className="callout">
          Open the original posting, verify its employer and availability, and paste the full job
          description (at least 80 characters). Use the employer application URL to run an
          application from a LinkedIn result.
        </p>
      ) : null}
      <div className="form-grid">
        {(['title', 'company', 'location', 'url'] as const).map((k) => (
          <Field
            key={k}
            label={
              {
                title: 'Job title',
                company: 'Company',
                location: 'Location',
                url: 'Application URL',
              }[k]
            }
          >
            <input
              required={k === 'title' || k === 'url'}
              type={k === 'url' ? 'url' : 'text'}
              value={j[k]}
              onChange={(e) => setJ({ ...j, [k]: e.target.value })}
            />
          </Field>
        ))}
      </div>
      <Field label="Job description">
        <textarea
          className="large-textarea"
          required={initial.source?.includes('preview')}
          minLength={initial.source?.includes('preview') ? 80 : undefined}
          value={j.description}
          maxLength={50000}
          onChange={(e) => setJ({ ...j, description: e.target.value })}
        />
      </Field>
      <button type="submit" className="button primary">
        <Plus size={16} /> Save opportunity
      </button>
    </form>
  );
}
function ResumeForm({ save, run }: { save: (resume: Resume) => Promise<void>; run: Run }) {
  const [name, setName] = useState(''),
    [text, setText] = useState('');
  const importFile = async (file: File) => {
    if (file.size > 3_000_000) throw new Error('Choose a resume smaller than 3 MB.');
    setName(file.name.replace(/\.[^.]+$/, ''));
    if (/\.txt$/i.test(file.name)) setText(await file.text());
    else {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      const result = await api<{ text: string }>('/api/extract', {
        name: file.name,
        base64: btoa(binary),
      });
      setText(result.text);
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save({
          id: uid(),
          name: name.trim(),
          text: text.trim(),
          createdAt: new Date().toISOString(),
        });
      }}
    >
      <p className="muted">
        Paste text to start locally, or connect your backend to extract a PDF or DOCX. Check the
        extracted text before saving.
      </p>
      <label className="upload-zone">
        <Upload size={23} />
        <strong>Choose a resume file</strong>
        <span>PDF, DOCX, or TXT · up to 3 MB</span>
        <input
          aria-label="Choose resume file"
          type="file"
          accept=".pdf,.docx,.txt"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void run(() => importFile(file));
          }}
        />
      </label>
      <Field label="Resume name">
        <input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Resume text">
        <textarea
          required
          maxLength={50000}
          className="large-textarea"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste your resume here…"
        />
      </Field>
      <button type="submit" className="button primary">
        <Check size={16} /> Save resume
      </button>
    </form>
  );
}
function DiscoverForm({
  save,
}: {
  save: (input: { provider: string; board: string; keyword: string }) => Promise<void>;
}) {
  const [provider, setProvider] = useState('greenhouse'),
    [board, setBoard] = useState(''),
    [keyword, setKeyword] = useState('');
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save({ provider, board, keyword });
      }}
    >
      <p className="muted">
        Import a company’s public jobs. The board identifier is the company slug in its Greenhouse
        or Lever board URL.
      </p>
      <Field label="Application system">
        <select value={provider} onChange={(e) => setProvider(e.target.value)}>
          <option value="greenhouse">Greenhouse</option>
          <option value="lever">Lever</option>
        </select>
      </Field>
      <Field
        label="Company board identifier"
        hint="For example: the company part of jobs.lever.co/company"
      >
        <input
          required
          pattern="[a-zA-Z0-9_-]{1,80}"
          value={board}
          onChange={(e) => setBoard(e.target.value)}
        />
      </Field>
      <Field label="Role or location keyword (optional)">
        <input value={keyword} onChange={(e) => setKeyword(e.target.value)} />
      </Field>
      <button className="button primary" type="submit">
        <Search size={16} /> Import matching jobs
      </button>
    </form>
  );
}
function JobDetail({
  job,
  plan,
  state,
  busy,
  run,
  start,
}: {
  job: Job;
  plan?: Plan;
  state: AppState;
  busy: boolean;
  run: Run;
  start: () => Promise<boolean>;
}) {
  const fit = assessJob(job, state.profile),
    receipts = state.receipts.filter((r) => r.jobId === job.id);
  const quality = plan ? checkResume(plan.resumeText, state.profile.skills, job.description) : null;
  return (
    <div className="job-detail">
      <span className={`pill status-${job.status}`}>{statusText[job.status]}</span>
      <h2>{job.title}</h2>
      <p>
        {job.company || 'Company not specified'} · {job.location || 'Location not specified'}
      </p>
      <div className="button-row">
        <a className="button" href={job.url} target="_blank" rel="noreferrer">
          <ExternalLink size={15} /> Open listing
        </a>
        <button
          className="button primary"
          disabled={busy || ['running', 'submitted', 'submission_unknown'].includes(job.status)}
          onClick={() =>
            void run(() => dispatch({ type: 'PREPARE', payload: job.id }), 'Application prepared.')
          }
        >
          <Sparkles size={15} /> {plan ? 'Prepare again' : 'Prepare application'}
        </button>
      </div>
      {job.note ? (
        <div className="info-note">
          <CircleAlert size={17} />
          <p>{job.note}</p>
        </div>
      ) : null}
      {fit.reasons.length ? (
        <div className="callout">
          <strong>Check your preferences</strong>
          {fit.reasons.map((r) => (
            <p key={r}>{r}</p>
          ))}
        </div>
      ) : null}
      <details>
        <summary>Job description</summary>
        <pre className="text-preview">{job.description || 'No job description saved.'}</pre>
      </details>
      {plan ? (
        <>
          <section className="detail-section">
            <p className="eyebrow">APPLICATION MATERIALS</p>
            <h3>{plan.demo ? 'Example application plan' : 'Evidence-led tailoring'}</h3>
            <p>{plan.draft.summary.text}</p>
            <p className="fine-print">
              Generated narrative is a draft. The attached resume uses exact selected evidence plus
              your source career history.
            </p>
            {plan.draft.highlights.map((h, i) => (
              <div className="evidence" key={i}>
                <strong>{h.text}</strong>
                {h.evidence.map((e, j) => (
                  <blockquote key={j}>
                    {e.quote}
                    <cite>{e.sourceId}</cite>
                  </blockquote>
                ))}
              </div>
            ))}
            {plan.draft.missingRequirements.length ? (
              <div className="callout">
                <strong>Potential gaps</strong>
                {plan.draft.missingRequirements.map((r, i) => (
                  <p key={i}>{r}</p>
                ))}
              </div>
            ) : null}
            {plan.draft.questionsForApplicant.length ? (
              <div className="callout">
                <strong>Information to check</strong>
                {plan.draft.questionsForApplicant.map((q, i) => (
                  <p key={i}>{q}</p>
                ))}
              </div>
            ) : null}
            <div className="callout">
              <strong>Resume checks · not an employer ATS score</strong>
              <p>
                {quality?.matched} of {quality?.total} saved skills mentioned in this job appear in
                the resume.
              </p>
              {quality?.problems.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
              {quality?.missing.length ? (
                <p>
                  Check missing skills: {quality.missing.join(', ')}. Add only skills you actually
                  have.
                </p>
              ) : null}
            </div>
            <details>
              <summary>Tailored resume text</summary>
              <pre className="text-preview">{plan.resumeText}</pre>
            </details>
            <details>
              <summary>Cover letter draft · review before use</summary>
              <pre className="text-preview">{plan.draft.coverLetter}</pre>
            </details>
            <div className="button-row">
              <button
                className="button"
                onClick={() =>
                  void run(async () => {
                    const { download, resumeBlob } = await import('./documents');
                    download(await resumeBlob(plan.resumeText), 'Tailored-Resume.docx');
                  })
                }
              >
                <Download size={15} /> Export DOCX
              </button>
              <button
                className="button primary"
                disabled={
                  busy || ['running', 'submitted', 'submission_unknown'].includes(job.status)
                }
                onClick={() => void start()}
              >
                <Play size={15} /> Run application
              </button>
            </div>
            <p className="fine-print">
              Browser actions require the Chrome extension. Supported standard forms can submit
              automatically when the agent is resumed and automatic submission is enabled. Complex
              forms stop for your input.
            </p>
          </section>
        </>
      ) : (
        <p className="fine-print">
          Add your profile and a source resume, then prepare this application with Fireworks.
        </p>
      )}
      {receipts.map((r) => (
        <details key={r.id}>
          <summary>
            Application record · {date(r.at)} · {r.outcome.replace('_', ' ')}
          </summary>
          <p>{r.confirmation || 'No confirmation was captured.'}</p>
          {r.answers.map((a, i) => (
            <p key={i}>
              <strong>{a.label}:</strong> {a.value}
            </p>
          ))}
          <pre className="text-preview">{r.resumeText}</pre>
        </details>
      ))}
      <div className="divider" />
      <div className="button-row">
        <button
          className="button"
          disabled={job.status === 'running'}
          onClick={() =>
            void run(
              () => dispatch({ type: 'JOB_STATUS', payload: { id: job.id, status: 'submitted' } }),
              'Manually marked as submitted.',
            )
          }
        >
          Mark applied manually
        </button>
        <button
          className="button"
          disabled={job.status === 'running'}
          onClick={() =>
            void run(
              () => dispatch({ type: 'JOB_STATUS', payload: { id: job.id, status: 'skipped' } }),
              'Opportunity skipped.',
            )
          }
        >
          Skip opportunity
        </button>
      </div>
    </div>
  );
}
