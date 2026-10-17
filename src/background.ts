import { captureJob, inspectPage, fillPage, submitPage, readConfirmation } from './form';
import { getState, getConnection, mutate } from './storage';
import { handleCommand, makeJob, prepareJob, type Command } from './commands';
import {
  event,
  fingerprint,
  jobKey,
  uid,
  type AppState,
  type FieldAnswer,
  type Job,
} from './model';
import { knownAnswers, submissionGate, assessJob } from './policy';
import { attachment } from './documents';
import { reserveCloud, completeCloud, pushCloud } from './cloud';
import { api } from './api';
import { refreshDiscovery } from './discovery';
import { reconcileDiscoveryAlarm } from './discovery-schedule';
import { collectPortalPage } from './portal-page';
import { importPortalPage } from './portal-import';
import { portalForUrl, portalNames } from './portals';

void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
chrome.action.onClicked.addListener((tab) => {
  if (tab.id) {
    void chrome.sidePanel.open({ tabId: tab.id });
    // A newly created tab can activate before its URL is known. Remember the explicit
    // toolbar target so Import also works from the full extension workspace.
    if (tab.url && /^https?:/.test(tab.url))
      void chrome.storage.session.set({ lastWebTab: tab.id });
  }
});
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.url && /^https?:/.test(tab.url)) await chrome.storage.session.set({ lastWebTab: tabId });
});
const recovery = mutate((s) => {
  for (const j of s.jobs)
    if (j.status === 'running') {
      j.status = 'needs_input';
      j.note = 'Interrupted browser run. Review this application before continuing.';
    }
});
async function targetTab(): Promise<chrome.tabs.Tab> {
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (active?.id && active.url && /^https?:/.test(active.url)) return active;
  const { lastWebTab } = await chrome.storage.session.get('lastWebTab');
  if (typeof lastWebTab === 'number') return await chrome.tabs.get(lastWebTab);
  throw new Error('Open a job page and click the Fieldwork extension icon first.');
}
function allowedSite(raw: string) {
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol))
    throw new Error('This page cannot be automated.');
  if (/(^|\.)linkedin\.com$/.test(url.hostname))
    throw new Error(
      'LinkedIn blocks third-party automation. Paste the listing or use the employer application URL.',
    );
  return url;
}
async function ready(tabId: number) {
  if ((await chrome.tabs.get(tabId)).status === 'complete') return;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('Page loading timed out.'));
    }, 20000);
    function listener(id: number, change: chrome.tabs.OnUpdatedInfo) {
      if (id === tabId && change.status === 'complete') {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
let running = false;
async function runJob(id: string) {
  if (running) throw new Error('An application is already running on this device.');
  running = true;
  let attempted = false,
    cloudReserved = false,
    started = false,
    key = '',
    receiptId = '',
    reservation = '';
  const keepAlive = setInterval(() => {
    void chrome.runtime.getPlatformInfo();
  }, 20000);
  try {
    let state = await getState(),
      job = state.jobs.find((j) => j.id === id);
    if (!job) throw new Error('Job not found.');
    if (['submitted', 'submission_unknown', 'running'].includes(job.status))
      throw new Error('This application needs reconciliation or is already complete.');
    if (state.receipts.some((r) => r.jobId === id && r.outcome !== 'not_submitted'))
      throw new Error('A submission record already exists. Do not retry until reconciled.');
    if (state.settings.paused) throw new Error('Resume the agent before running an application.');
    const url = allowedSite(job.url);
    if (
      state.settings.demoMode &&
      !(job.source === 'Demo' && ['localhost', '127.0.0.1'].includes(url.hostname))
    )
      throw new Error('Demo profiles cannot be used on live applications.');
    if (!(await chrome.permissions.contains({ origins: [`${url.origin}/*`] })))
      throw new Error('Grant access to this job site before running.');
    if (!job.planId) {
      await prepareJob(id);
      state = await getState();
      job = state.jobs.find((j) => j.id === id)!;
    }
    const plan = state.plans.find((p) => p.id === job!.planId);
    if (!plan) throw new Error('Prepare application materials first.');
    if (plan.demo && !state.settings.demoMode)
      throw new Error('Demo materials cannot be used for live applications.');
    if (plan.profileFingerprint !== (await fingerprint(state.profile)))
      throw new Error('Profile changed. Prepare a new application before running.');
    const resume = state.resumes.find((r) => r.id === plan.resumeId);
    if (!resume) throw new Error('The source resume was removed. Prepare again.');
    started = true;
    await mutate((s) => {
      const j = s.jobs.find((j) => j.id === id)!;
      j.status = 'running';
      j.note = '';
      event(s, 'Opening the application page.', 'info', id);
    });
    const tab = await chrome.tabs.create({ url: job.url, active: true });
    if (!tab.id) throw new Error('Could not open an application tab.');
    await ready(tab.id);
    await pause(800);
    const [inspection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: inspectPage,
    });
    const snapshot = inspection.result;
    if (!snapshot) throw new Error('Could not inspect the page.');
    allowedSite(snapshot.url);
    if (new URL(snapshot.url).origin !== url.origin)
      throw new Error(
        'The application redirected to a different site. Add that employer URL as a new job.',
      );
    if (snapshot.blocked) throw new Error(snapshot.blocked);
    let answers = knownAnswers(snapshot.fields, state.profile);
    if (!plan.demo) {
      const remaining = snapshot.fields.filter((f) => !answers.some((a) => a.id === f.id));
      const extra = await api<{ answers: FieldAnswer[] }>('/api/answers', {
        fields: remaining,
        profile: state.profile,
        resume,
        job,
      });
      answers = [...answers, ...extra.answers];
    }
    const file = await attachment(plan.resumeText);
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: fillPage,
      args: [answers, file],
    });
    await pause(700);
    const [check] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: inspectPage,
    });
    const filled = check.result!;
    const missing = filled.fields.filter((f) => f.required && !f.value.trim());
    if (missing.length)
      throw new Error(
        `Please complete: ${missing.map((f) => f.label || f.type).join(', ')}. Filled fields have been left in the tab.`,
      );
    state = await getState();
    job = state.jobs.find((j) => j.id === id)!;
    const gate = submissionGate(state, job);
    if (gate) throw new Error(gate + ' Filled fields have been left in the tab.');
    key = jobKey(job);
    reservation = await reserveCloud(key, state.settings.dailyLimit);
    cloudReserved = true;
    receiptId = uid();
    // Persist an uncertain submission BEFORE clicking. A killed worker must never replay it.
    await mutate((s) => {
      const j = s.jobs.find((j) => j.id === id)!;
      j.status = 'submission_unknown';
      j.note = 'Final submission started. Confirmation pending; do not retry.';
      s.receipts.unshift({
        id: receiptId,
        jobId: id,
        at: new Date().toISOString(),
        url: filled.url,
        resumeText: plan.resumeText,
        answers: filled.fields
          .filter((f) => f.type !== 'file' && f.type !== 'password')
          .map((f) => ({ label: f.label, value: f.value })),
        outcome: 'unknown',
        confirmation: '',
      });
      event(s, 'Submission attempt reserved. Confirmation pending.', 'info', id);
    });
    // Re-read pause immediately before the external side effect.
    if ((await getState()).settings.paused) throw new Error('Agent was paused before submission.');
    attempted = true;
    const [submission] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: submitPage,
    });
    if (!submission.result?.clicked) {
      attempted = false;
      await completeCloud(key, 'not_submitted', reservation);
      cloudReserved = false;
      throw new Error(submission.result?.reason || 'Submit was not clicked.');
    }
    let confirmation = { confirmed: false, excerpt: '', url: filled.url };
    for (let attempt = 0; attempt < 6; attempt++) {
      await pause(1200);
      try {
        const [result] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: readConfirmation,
        });
        if (result.result?.confirmed) {
          confirmation = result.result;
          break;
        }
      } catch {
        /* Navigation may briefly remove the old document. */
      }
    }
    await mutate((s) => {
      const j = s.jobs.find((j) => j.id === id)!,
        r = s.receipts.find((r) => r.id === receiptId)!;
      j.status = confirmation.confirmed ? 'submitted' : 'submission_unknown';
      j.note = confirmation.confirmed
        ? confirmation.excerpt
        : 'Submit was clicked, but confirmation could not be verified. Check the employer portal before retrying.';
      r.outcome = confirmation.confirmed ? 'submitted' : 'unknown';
      r.confirmation = confirmation.excerpt;
      event(
        s,
        confirmation.confirmed ? 'Application submission confirmed.' : j.note,
        confirmation.confirmed ? 'success' : 'attention',
        id,
      );
    });
    await completeCloud(key, confirmation.confirmed ? 'submitted' : 'unknown', reservation);
    if ((await getConnection()).supabaseUrl)
      await pushCloud().catch(async () => {
        await mutate((s) =>
          event(
            s,
            'Application result saved locally. Cloud sync needs attention.',
            'attention',
            id,
          ),
        );
      });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Application run failed.';
    if (cloudReserved && !attempted)
      await completeCloud(key, 'not_submitted', reservation).catch(() => {});
    await mutate((s) => {
      const job = s.jobs.find((j) => j.id === id);
      if (started && job && !['submitted'].includes(job.status)) {
        job.status = attempted ? 'submission_unknown' : 'needs_input';
        job.note = message;
      }
      const receipt = s.receipts.find((r) => r.id === receiptId);
      if (receipt && !attempted) receipt.outcome = 'not_submitted';
      event(s, message, 'attention', id);
    });
    throw new Error(message);
  } finally {
    clearInterval(keepAlive);
    running = false;
  }
}
async function queueTick() {
  await recovery;
  const state = await getState();
  if (running || state.settings.paused || !state.settings.queueEnabled) return;
  const candidate = state.jobs.find(
    (j) => ['prepared', 'saved'].includes(j.status) && assessJob(j, state.profile).eligible,
  );
  if (!candidate) {
    await mutate((s) => {
      s.settings.queueEnabled = false;
      event(s, 'Queue finished. No remaining eligible saved jobs.');
    });
    await chrome.alarms.clear('fieldwork-queue');
    return;
  }
  const gate = submissionGate(state, candidate);
  if (gate) {
    await mutate((s) => {
      s.settings.queueEnabled = false;
      event(s, `Queue stopped: ${gate}`, 'attention');
    });
    await chrome.alarms.clear('fieldwork-queue');
    return;
  }
  await runJob(candidate.id).catch(() => {});
}
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'fieldwork-queue') void queueTick();
  if (alarm.name === 'fieldwork-discovery') void refreshDiscovery(false).catch(() => {});
});
chrome.runtime.onMessage.addListener((command: Command, sender, reply) => {
  if (
    sender.id !== chrome.runtime.id ||
    (sender.url && !sender.url.startsWith(chrome.runtime.getURL('')))
  )
    return false;
  const task = async () => {
    await recovery;
    if (command.type === 'QUEUE_START') {
      await mutate((s) => {
        if (!s.settings.autoSubmit)
          throw new Error('Enable automatic submission before starting the queue.');
        s.settings.queueEnabled = true;
        s.settings.paused = false;
        event(s, 'Application queue started. Eligible jobs will run one at a time.');
      });
      await chrome.alarms.create('fieldwork-queue', {
        when: Date.now() + 1000,
        periodInMinutes: 1,
      });
      return getState();
    }
    if (command.type === 'QUEUE_STOP') {
      await chrome.alarms.clear('fieldwork-queue');
      await mutate((s) => {
        s.settings.queueEnabled = false;
        s.settings.paused = true;
      });
      return getState();
    }
    if (command.type === 'RUN') {
      await runJob(String(command.payload));
      return getState();
    }
    if (command.type === 'CAPTURE_PORTAL') {
      const tab = await targetTab();
      if (!portalForUrl(tab.url || ''))
        throw new Error(
          'Open a LinkedIn, Naukri or Indeed job page and click the Fieldwork toolbar icon first.',
        );
      if ((await getState()).settings.demoMode)
        throw new Error('Exit the fictional demo before importing real jobs.');
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id! },
        func: collectPortalPage,
      });
      if (!result.result)
        throw new Error(
          'No job records returned. Open the job page and click the Fieldwork toolbar icon to grant access.',
        );
      return importPortalPage(result.result);
    }
    if (command.type === 'CAPTURE') {
      const tab = await targetTab();
      const portal = portalForUrl(tab.url || '');
      if (portal) {
        const [result] = await chrome.scripting.executeScript({
          target: { tabId: tab.id! },
          func: collectPortalPage,
        });
        const job = result.result?.rows.find((r) => r.full);
        if (!job)
          throw new Error(
            'Open an individual job description, or use Import open job page in Discover jobs for result cards.',
          );
        return { ...job, source: `${portalNames[portal]} · browser` };
      }
      allowedSite(tab.url || '');
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id! },
        func: captureJob,
      });
      if (!result.result) throw new Error('No job information found.');
      return result.result;
    }
    const result = await handleCommand(command);
    if (['DISCOVERY_CONFIG', 'IMPORT', 'RESET', 'DEMO'].includes(command.type))
      await syncDiscoveryAlarm();
    return result;
  };
  task().then(
    (data) => reply({ ok: true, data }),
    (error) => reply({ ok: false, error: error.message }),
  );
  return true;
});
chrome.runtime.onStartup.addListener(() => {
  void mutate((s) => {
    s.settings.paused = true;
    for (const j of s.jobs)
      if (j.status === 'running') {
        j.status = 'needs_input';
        j.note = 'Browser restarted. Review the application before continuing.';
      }
  });
});

async function syncDiscoveryAlarm() {
  await reconcileDiscoveryAlarm(await getState(), chrome.alarms);
}
// Chrome may discard alarms across browser restarts; reconcile at every worker start.
void recovery.then(syncDiscoveryAlarm).catch(() => {});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.state) return;
  const oldState = changes.state.oldValue as AppState | undefined;
  const newState = changes.state.newValue as AppState | undefined;
  if (
    JSON.stringify(oldState?.discovery?.config) !== JSON.stringify(newState?.discovery?.config) ||
    oldState?.discovery?.lastAttemptAt !== newState?.discovery?.lastAttemptAt ||
    oldState?.settings?.demoMode !== newState?.settings?.demoMode
  )
    void syncDiscoveryAlarm().catch(() => {});
});
