# Deskwork

Deskwork is a local Windows dashboard for running automations, reviewing approvals, and using a local AI assistant.

## Setup

Install Node.js 22.18 or newer, Python 3.11 or newer with the Windows Python launcher, FFmpeg, and Ollama. Add FFmpeg to PATH.

    npm ci
    npm ci --prefix widget
    node widget/node_modules/electron/install.js
    py -m pip install av Pillow openai-whisper yt-dlp
    ollama pull qwen3-vl:2b

To use a standard Ollama installation on port 11434, run these commands in PowerShell.

    $env:DESKWORK_OLLAMA_PORT = '11434'
    node server.mjs

Open [Deskwork](http://127.0.0.1:4381/). To launch the Windows widget while Deskwork is running, open Start-Deskwork-Widget.cmd. The tray menu controls Windows login startup. Workflow data lives under LOCALAPPDATA\Deskwork by default.

The MCP registry ships with a local test server and an empty environment map. Keep provider credentials outside this repository.

## My AI Team

Open **AI Team → + Hire Agent** or ask Jerry to “Plan a clinic website from a business listing”.
Builder drafts a local plan using enabled agents, saved workflows and connected MCP tools.
If Ollama is unavailable or its plan is incomplete, explicit planning requests use a local catalog outline.
Review the exact proposal in AI Team, Home, Jerry or the widget. Approval registers the specialist
with no tool access. No scripts, commands or proposed steps execute. Reject stale plans and draft again.
Planning counts track drafts by the author, including drafts that were later rejected.
Use **View trace** to inspect the decision.

## Secure Builder execution

On Windows the runner prefers **WSL 2** with a trusted default Linux distribution.
When WSL or bubblewrap is unavailable, Deskwork stages reviewed code and a local runtime
in a fresh **Windows AppContainer** with no network capabilities. A Job Object blocks
child processes and kills the worker on timeout. The native Python path requires a
standard per-user Python installation under LOCALAPPDATA, and the helper uses the
Windows .NET Framework C# compiler. Trace block 3 identifies the backend as
windows-restricted-process, wsl-bubblewrap, or linux-bubblewrap.
Use a current Debian distribution with unprivileged user namespaces available.
Install the local sandbox tools inside Linux (including WSL). The Linux host
uses the running Node binary. WSL uses its own /usr/bin/node and /usr/bin/python3.

    sudo apt install bubblewrap util-linux coreutils python3 nodejs

Bubblewrap must support --disable-userns and --ro-bind-data. If neither sandbox can initialize, the worker fails closed.

1. Hire or enable a specialist. In **AI Team → Worker request**, select Builder
   and supply a short goal for local Ollama or paste exact Python or Node source.
   Use a new lowercase path such as `workers/custom/summary.py`.
2. Review the absolute path, digest and full source. Approve creation once.
   Only new files can be created. No script runs at this stage.
3. Open another request for the same specialist and choose **Request one run**.
   Custom workers accept `[]`, `["--dry-run"]`, or `["--label","Clinic"]`
   with optional trailing `"--dry-run"`. The worker should print its result.
   Review the arguments, source and destination and approve separately.
4. For the bundled `workers/custom/gmaps_scraper.py`, select a fresh output
   such as `clients/preview` and pass the following JSON array.

       ["https://www.google.com/maps/place/Example+Clinic","clients/preview","--dry-run"]

The bundled collector supports only offline validation in the dashboard. The
standalone live collection and browser modes are outside this permission.
Dry runs leave client files untouched. For custom script runs with output, the backend
exclusively creates `clients/<slug>/result.txt` from stdout. Direct host writes
and general workflow-folder exports are unavailable. Bubblewrap receives code
over stdin. Windows runs a read-only staged copy. Both runners scrub application
credentials, restrict network access, and cap execution at 60 seconds and
combined output at 64 KiB. Use **Recent delegations → View trace** to inspect stdout and stderr.

Trust the OS, installed runtimes, WSL distribution and Deskwork workspace owner.
Keep workspace directories private and avoid sharing them with concurrent local
writers. Approval is local to this dashboard. It does not authenticate other
users of the same Windows session. Review generated code and avoid secrets in
scripts, arguments or results because the local database retains them.

## Local websites and pitches

Ask Jerry to **Build a sample dental clinic website**. Review the worker, arguments
and destination, then approve once. Open **View trace → Open Preview** to see the
site in a browser tab. For a sample pitch ask **Generate a sample client pitch**.
The default sample folder is `clients/sample-dental-clinic`.

For a real client, put their UTF-8 business profile in `clients/fern-dental/profile.json`
and ask **Build a website for clients/fern-dental** or **Generate a pitch for
clients/fern-dental**. Each action requires separate approval. A changed profile
or script requires a fresh request. Use a new slug if the destination exists.

Both runners generate a text bundle in the sandbox. Deskwork validates the file
list and exclusively creates either `site/index.html`, `site/styles.css` and
`site/script.js` or `pitch.md` under the approved client. Only the profile is
passed in, so standalone photo imports are excluded. The same 64 KiB combined
output limit applies. No site is deployed and no pitch is sent. The read-only
preview at `/preview/fern-dental/` runs with an isolated browser origin.

## Verification

Run the eleven checks against an isolated database with the local model available on port 11434.

    node scripts/verify_deskwork.js

## Personal workspace

Open [Today](http://127.0.0.1:4381/#/overview) in the dashboard. The ten routes are overview, calendar, life, goals, sprints, clients, workflows, history, team and settings. Use the plus in the rail for Quick Add. The selected day controls personal logs. Jerry's natural-language logs use today and require confirmation. Client builds still require approval.

- The first start seeds a profile, essentials, focus map and three daily DSA reminders. They are editable. Completing one occurrence leaves the other dates untouched. Drag a recurring block to move that occurrence only. Editing the repeating item in its form changes the series.
- Meal estimates are editable. Enter actual portions and macros for foods without estimates. Targets are personal preferences. Missing logs do not count as observed zeroes.
- The Look tab includes the original floral palette. Save a theme to keep the changes. Widgets can be reordered or hidden from Today.
- The dashboard uses the existing workspace SQLite database. The widget, dashboard and workers run locally. Personal quick-log parsing and advice use local rules. Free Cloud Boost remains optional for planning.

### Local recovery

Use Settings → Backup & restore to create a full SQLite snapshot under the active data directory's snapshots folder. Treat snapshots as private. They can include credentials. These are local unencrypted files and do not include client folders, models, scripts or exported reports. Back those up separately.

Restore personal data replaces only the personal tables after making a safety snapshot. Recover workspace creates a complete separate directory and leaves the current database active. To switch to a recovered copy, stop the original dashboard server first. Review the recovered workflow schedules and approvals before allowing normal use. In a fresh PowerShell session set DESKWORK_DATA to the recovered directory shown in Settings, then start the server.

    $env:DESKWORK_DATA = 'D:\path\to\recovered-folder'
    node server.mjs

Close that session and use your original launcher to switch back.

### Personal checks

    node scripts/test_personal_os.mjs

The optional Edge smoke suite uses a disposable workspace and requires a locally installed Playwright package and Microsoft Edge. It starts its own test server on port 4497. Override DESKWORK_SMOKE_PORT if that port is in use.

    node scripts/smoke_personal_os.cjs

## Focus and weekly time

Use **Start Focus** by a Top 3 priority or the play button on a calendar occurrence. Select a category and review the optional sprint. Only one timer can be open across tabs. Pause before a break or shutdown. Running time continues while the dashboard is closed. The floating timer reopens the screen.

Finish saves actual time, excluding pauses, and completes only the selected item if its title and date still match. A linked sprint receives one check-in on the finish date, subject to its normal rules. Discard saves nothing. Calendar and Life → Week show a Focus report for the selected week by finish date.

Ask Jerry “Schedule DSA tomorrow at 6 pm” or “Focus report”. Jerry uses the median of the last ten finished sessions of at least a minute in each named category. It needs two samples. Explicit minutes take precedence. Check the proposed end time before confirming. Existing blocks stay unchanged.

## Strategic advisor

Register trusted absolute local project paths in Settings → Project folders. Deskwork is registered at startup. The scanner samples source text, three project guides and Git metadata. It does not execute project scripts. A root-level test-results.json with a status of passed, failed or skipped, or a boolean success field, supplies the recorded test result. Missing Git data, tests and pitch delivery stay unknown.

In Goals, add a short or long horizon, a measurable outcome and a project or route link. Activity labels reflect linked evidence only. Ask Jerry “What should I do next?” or “My 30-day goal is three paying clients; my 1-year goal is a sustainable SaaS”. Review and confirm goal drafts. A calendar action chooses a free daytime slot. A sprint action starts a seven-day challenge. Do it adds the suggestion to today's Top 3. Open in Code shows local project evidence and a prompt for your editor. No recommendation edits a repository or contacts clients.

Reviews and feedback are stored in the local workspace, including project paths, commit summaries and client slugs. Removing a folder stops future reads and leaves historical reviews intact. Dismiss hides a suggestion, snooze delays it until tomorrow and completed hides it for seven days. Cloud Boost, if explicitly configured for a free tier, can rank anonymous option indexes with topics, weights and horizon counts. File contents, names and raw prompts are excluded from that ranking request. Local structured ranking and offline rules remain available. Full workspace backups include the advisor tables. Personal-only restores do not replace the advisor registry or reviews.

    node scripts/test_focus.mjs
    node scripts/test_advisor_engine.mjs
    node scripts/smoke_advisor.cjs
