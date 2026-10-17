# Verification — 17 October 2026

The verified story is: configure an applicant → save a job and source resume → prepare application materials → execute a supported browser form → attach a DOCX → submit → record a confirmation or preserve uncertainty.

## Automated checks

`pnpm check` passed: TypeScript, **67 tests in 10 files**, and the production Chrome-extension build. The final build has no chunk-size warnings. Packages are pinned and `pnpm-lock.yaml` is included.

| Boundary | Evidence |
|---|---|
| Backend authentication | Unauthenticated preparation fails before a provider call; disallowed origins are rejected. |
| Fireworks integration | A controlled provider double verifies the fixed Fireworks URL, request shape and parsed result. Missing configuration returns 503. No paid inference was made during the initial automated checks; see the later activation check below. |
| Evidence integrity | Fabricated citations and truncated structured outputs are rejected. Unattended resume passages come from verified source excerpts. |
| Resume files | An actual generated DOCX is exported and extracted through the API; an actual PDF is parsed through the authenticated API. |
| Application policy | No inferred sponsorship/demographic answers; existing form values are preserved; pause, activation, exclusions, daily limits and receipt history are checked. |
| Cloud schema | setup.sql executed in local PostgreSQL using PGlite. A second user cannot read or overwrite the first user's records. Anonymous access is denied. |
| Sync concurrency | Stale version writes fail; duplicate/uncertain application reservations fail; reservation ownership and a shared daily limit are enforced. |

## Browser and packaged-extension checks

Performed in separate, isolated browser profiles with fictional information.

- Desktop preview at 1440 × 1050; narrow preview at 390 × 844. No horizontal page overflow in the narrow view. Screenshots were inspected.
- Entered multiple configurable roles and locations, saved the profile, reloaded, and verified the stored arrays retained both values.
- Loaded the actual built unpacked extension into Chromium. The Manifest V3 service worker and dashboard loaded successfully.
- Loaded the fictional demo. Enabled automatic submission and resumed the agent.
- Ran the application on the local fixture. It filled contact fields and attached a generated DOCX. The browser form's required file validation passed and its submit handler executed.
- After asynchronous confirmation polling completed, recorded state was `submitted`, with one receipt whose outcome was `submitted` and an excerpt from the visible confirmation.
- A direct second RUN request was rejected. The original submitted status and single receipt remained intact.
- Ran a second isolated scenario with `?no-confirmation=1`. The form processed the test submission but deliberately omitted recognizable confirmation text. Final state was `submission_unknown` with one receipt. A retry was rejected and uncertainty was preserved.
- The browser could reach the local backend. Health correctly reported `aiConfigured: false` because no Fireworks credentials were provided.
- Eve discovery reported `ready`, zero errors/warnings, the Fireworks provider, the `prepare_application` tool and the expected application API routes.

No real job application, recruiter message or email was sent. The demo form prevents network submission.

## Not verified yet

- A live hosted Supabase project, Auth account and cross-device network sync.
- Any real employer portal, account-specific flow, or portal's acceptance of the generated DOCX.
- Universal website coverage, Workday/custom controls, cross-origin embedded forms, multistep navigation or computer-off execution.

The local browser test is evidence for the implemented standard-form flow. It is not evidence of universal job-site compatibility or hiring outcomes. See README.md for activation steps and scope boundaries.

## Activation check — 17 October 2026

- A user-supplied Fireworks credential was saved only to the backend .env.local with file permissions 0600; it is excluded by .gitignore and archives.
- The authenticated model catalog returned HTTP 200. Configured model: accounts/fireworks/models/glm-5p3-flash.
- Parsed and visually reviewed the applicant's two-page source PDF. Prepared a local import file containing the resume-derived profile and source resume, with role/location/eligibility preferences left unset.
- A real request through the authenticated backend /api/prepare returned HTTP 200 and passed source-evidence validation. The sample application is not a live vacancy and was kept out of the import's job queue.
- The import has automatic submission off, queue disabled, and agent paused. No real application was submitted.
- Automatic import into the open preview was blocked by browser security policy. No alternate browser or indirect browser-control workaround was attempted. The user can restore the prepared JSON through the application's normal import control.
- Hosted Supabase, a real employer form, and the applicant's final preferences remain unverified/unset.

## Recurring discovery — 17 October 2026

- Added Discover jobs, a persisted search/inbox, a manual live refresh, and configurable 10/15-minute schedules. Automatic discovery starts disabled. Favorites, application receipts and submission policy remain separate.
- Authenticated source adapter proof: a live Arbeitnow request returned 100 normalized postings; five sampled records contained title, employer, source URL and nonempty description. This verifies the public feed adapter, not every source or an employer's current vacancy availability.
- Automated coverage includes fixed source URLs, role/location filters, malformed links, duplicate tracking URLs, partial source failures, missing search credentials, bounded indexed search with LinkedIn previews, shortened descriptions, old-backup defaults, recent discovery history, 10/15-minute due times, active-run leases, demo gating, and Chrome alarm restoration/reconfiguration.
- Refresh coordinator tests exercise command → authenticated API → source fixture → persistent inbox, including overlapping clicks, later duplicate refreshes, saving favorites, backend outage recovery and disabled schedules after backup restore.
- Broad web search has not been exercised with a live Brave credential. It reports “Needs connection” when enabled without one. No LinkedIn page is scraped, and no real application was sent.
- No new visual/browser inspection was performed for this change: the previous browser security restriction remains. The earlier screenshots and packaged-browser checks above describe the original application flow, not the new discovery UI. The new UI and background worker are typechecked and built; Chrome schedule behavior is verified with controlled alarm API doubles rather than waiting for a live 15-minute alarm.

- Live running-backend check: refresh command → authenticated HTTP endpoint → live Arbeitnow feed → isolated in-memory inbox produced 100 candidates, released its running lease, preserved zero favorites/receipts, and reported the missing Brave credential separately. The applicant's browser workspace was not modified. Public count/status evidence is saved in `work/discovery-live-check.json` outside the source repository.


## Location-filter regression — 17 October 2026

- Root cause: refreshed results were merged with cached findings without reapplying the current role/location/source filters to the displayed inbox. Web-index previews also bypassed backend filters.
- Added one shared matcher for backend results and cached UI data. It checks whole words in source location labels, excludes unknown locations when filtering, and applies selected-source and role filters. The edited location filters the display immediately; cached history and saved favorites remain intact.
- Source reports are associated with their search criteria, so old report counts are not presented as a newer search. Unknown-location indexed previews are counted as skipped with an explicit message.
- `pnpm check` passed: TypeScript, 44 tests in six files, and the production extension build. Seven new regression tests cover cached Berlin → India after a zero-result refresh, switching back without history loss, India versus Indiana/Indianapolis, unknown/remote locations, profile defaults and multiple locations, source changes, stale reports, and both feed/index adapter filtering.
- Reloaded the installed Chrome extension with its existing storage preserved. The saved India search displayed `New finds 0`, `No matching opportunities for India`, and `100 cached finds ... are hidden`. A refresh exposed the selected web source as `Needs connection` for the missing backend Brave credential. No applicant data or favorites were deleted, and no application was sent.
- UI evidence: `work/fieldwork-india-filter.png` outside the repository. The screenshot shows the updated India form; the inbox/status assertions above were verified from Chrome's accessibility state. Further UI capture stopped when Chrome became unavailable during user interaction.


## India employer coverage — 17 October 2026

- Root cause: the selected no-key feed covered Europe, and broad indexed search had no Brave credential. The earlier location fix hid wrong-country cache entries but did not add a source that covered India. An empty selected-source result was misleading as an India market count.
- Added public SmartRecruiters starter boards for Freshworks and Bosch Group, enabled by default. Country and city filters run upstream before bounded pagination; structured country codes produce labels such as `Bengaluru, KA, India`. Other SmartRecruiters employer boards can be selected explicitly. No extra API key is required for these public postings.
- Live adapter check returned 100 India candidates. Freshworks reported 34 postings and all 34 were read in one page. Bosch reported 624; three pages returned 300, with 66 retained under the shared 100-candidate response cap. The Bosch scan is explicitly partial. These counts describe two employers at check time, not all India vacancies. Public evidence is in `work/india-employer-discovery.json` outside the repository.
- Live full-detail retrieval for a Freshworks posting returned the company, job-description and qualifications sections. Listing summaries stay previews until Save retrieves the full description through the authenticated, fixed-host backend endpoint. Controlled integration coverage verifies endpoint → provider detail → saved favorite without sending an application.
- Chrome: reloaded the installed extension, preserved the saved India search and pairing, and clicked Refresh now. Its source reports showed 100 new finds, Freshworks 34 matched, Bosch 66 matched with a three-page limit, and Arbeitnow Outside coverage. Browser scrolling was unavailable during the final card inspection, so individual job-card rendering was not visually confirmed in this check.
- `pnpm check` passed: TypeScript, 52 tests in seven files and the production extension build. New checks cover country metadata, bounded pagination, later-page failures, unsupported coverage without requests, no-key defaults, full-detail favorite saving, constrained URLs/authentication and distinct empty/error UI states.
- Broad indexed search still needs a separate Brave key. This change does not scrape authenticated LinkedIn pages or provide universal site coverage. No real application was sent.


## LinkedIn / Naukri / Indeed — 17 October 2026

- Added explicit browser-import controls and filtered Google Jobs index discovery for these three boards. Manual page import is separate from unattended index refresh. Existing user preferences and three saved Opportunities were preserved. No applications were sent.
- Verified Chrome extension reload, accessible side-panel navigation, board search links carrying the saved head/India search, toolbar-granted active-tab access and Import open job page. Live LinkedIn extraction read seven loaded public job records; all seven were filtered or duplicates under saved preferences, so no unrelated favorites were added. Public card samples included Aurrevia, Pasban, Stripe, SalesMonk and Neuralbits; browser results showed the corresponding job titles/locations. Proof screenshot is outside the repository at `work/fieldwork-portal-import.png`. Indeed and Naukri extraction are verified against HTML fixtures, not their current live layouts.
- Browser verification exposed an activation race: newly created job tabs can activate before Chrome exposes their URL. The toolbar click now explicitly remembers the tab for later full-workspace imports. A worker integration regression covers toolbar click → full workspace → source-page script → filtered inbox, without application execution.
- The self-contained browser reader uses job-card selectors and JobPosting JSON-LD, validates destination domains/job paths, caps 30 loaded records, rejects verification/login pages and labels incomplete/truncated descriptions as previews. It does not read cookies, account form fields, general page bodies or arbitrary hydration state, and performs no navigation or network calls.
- The authenticated Google Jobs adapter uses the documented fixed SerpApi endpoint, at most one 10-result page per location, validates actual destination URLs and preserves explicit job-location fields. Controlled responses verify LinkedIn, Indeed and Naukri normalization, wrong-country exclusion, malicious host rejection, unavailable credentials, cache timestamps, partial location failures and preview handling.
- Persistent local usage reservations enforce a 200-request UTC calendar-month cap before network calls; six-hour cache, concurrency coalescing, restart preservation, failures and month rollover are tested. One backend process per usage file is assumed; other apps/devices have separate usage. Keys, raw queries and provider metadata are excluded from this file.
- Running backend authenticated check: googleJobsConfigured=false, zero provider calls, source status unconfigured with setup guidance. No real SerpApi calls or subscriptions were made. Its live provider contract and index coverage remain unverified until a key is configured. Employer feed behavior is preserved.
- TypeScript, 62 tests in nine files and extension production build passed. LinkedIn and Indeed access constraints were checked against their official policies; no security or login controls were bypassed.


## Provider identification and SerpApi activation — 17 October 2026

- The first supplied search key belonged to SearchApi.io, identified from the user's dashboard screenshot. SerpApi's account endpoint rejected it with 401; the rejected value was removed. Added explicit two-provider support, endpoint/authentication/response mapping and provider-aware backend health/UI to prevent this confusion. SearchApi.io compatibility remains controlled-test verified, with no credential stored or live provider request made.
- SearchApi.io uses `https://www.searchapi.io/api/v1/search`, Bearer authentication, `jobs` / `apply_links` / `pagination`. SerpApi retains its fixed endpoint, `jobs_results` / `apply_options` / `serpapi_pagination`. Responses identify sources from validated destination hosts. SearchApi.io has an independent 90-request total cap that survives calendar-month rollover; SerpApi retains 200 requests per UTC month.
- User subsequently supplied an explicitly identified SerpApi key. Stored only in ignored backend `.env.local`, mode 600, and restarted the backend. Official account endpoint returned HTTP 200, Free Plan, 250 monthly searches remaining before the search. No credential value was printed, committed, put in an archive or copied into memory.
- Authenticated live backend refresh, head / India: HTTP 200, 10 provider records, two matched selected-board jobs, eight skipped. Matches: National Service Head – India & South Asia (Indeed, India) and Regional Sales Head – North & West India (LinkedIn, India). Original destination URLs and public evidence are in `work/serpapi-head-india-check.json` outside this repository. The provider reported a further page; scan coverage is partial. This verifies current SerpApi Google Jobs response mapping, not complete board coverage or employer vacancy acceptance.
- Reloaded Chrome's installed extension. Backend status showed SerpApi configured. Enabled the Google Jobs source and clicked Refresh now under the preserved head/India settings. Chrome displayed New finds 2 and both job cards, plus cached timestamp and 1/200 backend request reservation count. The cached browser refresh made no second index request. Preserved three saved favorites and automatic-submission-off status. Existing automatic discovery remains off/manual; no applications were sent. Connection screenshot is `work/fieldwork-serpapi-connected.png` outside the repository.
- `pnpm check` passed: TypeScript, 67 tests in ten files and production build. Five new tests cover provider-specific Bearer authentication and schema, wrong-provider credential isolation, trial cap persistence across month rollover, provider error redaction, single-link normalization, bad-domain/location exclusions and provider metadata without keys.
