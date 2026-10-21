# Install Fieldwork 0.1.0

This is an early personal-use preview for desktop Chrome on Windows, macOS or Linux. Chrome on phones cannot run this extension. The release contains no API keys, pairing token, resumes, profile or saved applications.

## Which download do I need?

- **Fieldwork-0.1.0-setup.zip**: recommended for a new computer. Includes a prebuilt `extension` folder, the `backend` source and this guide. No extension build is needed.
- **Fieldwork-0.1.0-extension.zip**: extension only, for someone who already has a configured backend.
- **SHA256SUMS.txt**: checksums of these downloads.

The repository is private. Sign in to a GitHub account with access, or ask Shikhar to pass you the downloads privately. GitHub's automatic source-code archives do not contain the prebuilt extension.

## 1. Install the Chrome extension

1. Download and extract **Fieldwork-0.1.0-setup.zip**. Move the extracted `Fieldwork-0.1.0` folder somewhere permanent, such as Documents. Keep it there while using Fieldwork.
2. Open desktop Google Chrome and type `chrome://extensions` in the address bar.
3. Turn on **Developer mode**, click **Load unpacked**, and select the `extension` folder inside `Fieldwork-0.1.0`. It contains `manifest.json`.
4. Click Chrome's puzzle-piece Extensions button and pin **Fieldwork — Personal Job Agent**.
5. Click the Fieldwork icon to open the side panel. Use its top-right arrow for the full workspace.

For the extension-only ZIP, extract it and select the extracted folder containing `manifest.json` instead. Do not select the ZIP itself. If an extraction utility creates an extra folder level, open it until you see `manifest.json`.

Chrome does not provide one-click installation from a GitHub ZIP. This uses Chrome's [documented unpacked-extension workflow](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked); Web Store distribution is a separate future step.

## 2. Set up the backend on this computer

Shikhar can help with this one-time step. The backend supplies Fireworks AI, document extraction and job-source access. Installing only the extension does not connect it to Shikhar's computer or transfer his keys.

1. Install **Node.js 24 or newer** from [nodejs.org](https://nodejs.org/en/download). Restart Terminal/PowerShell after installation.
2. Open Terminal on macOS/Linux or PowerShell on Windows **in the extracted `backend` folder**. Run:

   ```sh
   npm install --global pnpm@10.32.1
   pnpm install --frozen-lockfile
   pnpm run setup
   ```

   On Windows, if PowerShell blocks the pnpm script, use `pnpm.cmd` in place of `pnpm`, or run the commands in Command Prompt. Installation needs internet access. Dependencies are not bundled with the release.

3. Open `backend/.env.local` in a text editor. It is a hidden file on macOS/Linux. Setup generated a new private `APP_TOKEN`; keep it. Fill in:

   ```dotenv
   FIREWORKS_API_KEY=your-fireworks-key
   FIREWORKS_MODEL=your-enabled-full-model-id
   ```

   Copy the full model identifier from your Fireworks account, choosing a model supporting structured JSON output. These are placeholders, not working credentials. For optional Google Jobs discovery, also set `SERPAPI_API_KEY` to a SerpApi key. SearchApi.io uses the separate `SEARCHAPI_API_KEY` variable. Public employer sources do not require either search key.

4. Start the backend from that same folder:

   ```sh
   pnpm run server
   ```

   Leave this terminal open while using AI or job discovery. It should say `Fieldwork API: http://127.0.0.1:4317`. Close it or press Ctrl+C to stop the backend. On future days, run only `pnpm run server`; dependency installation and setup are one-time steps.

5. In Fieldwork, open **Connections**, set the backend URL to `http://127.0.0.1:4317`, copy the `APP_TOKEN` from your own `.env.local` into **Backend pairing token**, save and test the connection. The Fireworks API key stays in `.env.local`, never in the extension's pairing field.

The local backend only listens on this computer. The default local configuration permits unpacked Chrome extension origins. A hosted HTTPS backend requires additional origin/authentication configuration; this release does not provision one.

## 3. Set up your workspace

1. Fill out **Profile & preferences**, including target roles, locations and exact answers to work-authorization/sponsorship questions.
2. Add a resume in **Resume library**. Review extracted PDF/DOCX text before using it.
3. In **Discover jobs**, choose sources, roles and locations, then **Refresh now**. Google Jobs needs the optional search key above. Browser imports read loaded LinkedIn/Naukri/Indeed listings after you open Fieldwork from that page.
4. Review and save a matching opportunity. **Prepare application** creates a source-based resume draft.
5. Keep automatic submission off while checking the setup and supported form behavior. Unknown answers and unsupported forms require input. No real application has been sent as part of this release's verification.

An existing workspace can be transferred using Fieldwork's export/import controls. Keep that personal backup separate from release files. Backend credentials are not included in workspace backups. Cloud sync needs a separately configured Supabase project and currently uses explicit push/pull actions.

## What to expect in this preview

- Discovery checks selected, bounded sources. It does not search every vacancy on the internet or guarantee a listing is still open.
- The starter employer network checks Freshworks and Bosch Group. Google Jobs can supply indexed LinkedIn, Naukri and Indeed destinations when configured. Browser imports are separate, manual actions.
- Searches can return cached results. Google Jobs uses a six-hour cache and local request limits to conserve quota. Provider usage from separate computers is not coordinated.
- Scheduled checks and application runs need desktop Chrome open; AI/discovery also need the backend running. Nothing runs while the computer is off.
- Standard forms are supported; Workday, custom controls and multi-step portals need further validation. LinkedIn application execution is blocked; use the employer application URL.
- Resume checks assess basic structure and skill coverage. They do not certify an employer's ATS score.
- This release was tested on the development macOS environment. Installation on Windows/Linux and hosted sync still need live validation.

## Updates and troubleshooting

- **Pairing-token message:** start the backend, save the `APP_TOKEN` from this computer's `.env.local` in Connections and test again.
- **Cannot connect:** confirm the terminal is still running and the backend URL is `http://127.0.0.1:4317`. Opening `http://127.0.0.1:4317/api/health` should show a small JSON health response without secrets.
- **AI not configured:** fill in both Fireworks settings in `.env.local`, then stop and restart the backend.
- **No jobs:** inspect the per-source results, selected location/role filters and optional provider connection. A partial scan is not a count of all available jobs.
- **Update the extension:** export a workspace backup first. Replace the contents of the existing extension folder with the new extension release, keeping the same path, then click **Reload** on its `chrome://extensions` card. Unpacked releases do not update automatically. Removing the extension can delete its local workspace.
- **Update the backend:** stop it, back up `.env.local` and `.local/` privately, replace its source with the new setup bundle, preserve those two local paths, and rerun `pnpm install --frozen-lockfile` before restarting. `.local/` holds search-budget history; deleting it loses the local usage record.

Do not upload `.env.local`, personal workspace backups or `.local/` to GitHub.
