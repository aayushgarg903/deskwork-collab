# Working on Deskwork

Follow [the Windows setup guide](README.md#setup) after cloning. Each machine has its own database, AI models, credentials and client files. Cloning the code does not restore another person's workspace.

## Making changes

In a fresh clone of deskwork-collab, start each change from the latest main branch.

    git switch main
    git pull --ff-only
    git switch -c feature/short-description

Run the relevant checks below, review the diff, stage specific files and push your branch. Open a pull request against main. Include what changed, how you tested it and any remaining issues so another contributor can pick up the work.

## Checks

    node --check server.mjs
    node --check live.js
    node --check bloom.js
    node scripts/test_daily_brief.mjs
    node scripts/test_sprints_module.mjs
    node scripts/test_client_workspace.mjs

For UI changes, check the overview, workflow list and detail, sprints, AI Team, Settings, dialogs and /widget at desktop and narrow widths using sample data. See the README for full integration verification.

## Project map

- server.mjs serves dashboard.html and injects live.js. Start the server to test the dashboard.
- bloom.css and bloom.js provide the floral theme and overview. The widget has separate styles in widget/index.html.
- src/ contains the workflow, team, sprint and sandbox modules.
- Keep data/, clients/, API keys, backups and local MCP credentials out of commits. Review staged files with git diff --cached before committing.
