# Deskwork project instructions

Deskwork is an existing local-first, ₹0 personal life and work OS for Windows 11. Continue from the latest verified project state. Preserve the product, personal data and existing functionality. Make only the changes the user requests.

## Starting a task

- Read this file, README.md and CONTRIBUTING.md. Inspect Git status, branches, remote URLs, recent commits and uncommitted changes. Fetch both repositories where accessible and check for newer collaborator commits before editing.
- The usual local directory is D:\Deskwork. The dashboard runs at http://127.0.0.1:4381 and the desktop widget loads /widget. Commit 99de127 restored Floral Glass. This is a historical reference. Always check the latest branches.
- Inspect the relevant architecture, database, APIs, frontend and tests first. Never overwrite local edits or another account's work.
- When no specific task has been assigned, inspect and summarize the current state, then wait for the user's request. When assigned a task, carry it through implementation, testing, debugging and verification. Ask only necessary questions.

## Approved design

Keep Floral Glass as the default unless the user explicitly requests a redesign. Preserve the lavender, pink and pastel gradients, frosted glass cards, floral wreath artwork, typography, spacing, rounded corners, soft shadows, glows, subtle animation, navigation rail, dashboard layout and responsive behavior.

Apply this design to every page, component, chart, button, popup, drawer, dialog and desktop widget. Keep existing optional themes functional and preserve saved preferences. Avoid replacing the default with emerald, dark green, black, blue SaaS or unrelated styling. Leave unrelated visual styling alone during backend changes.

Check bloom.css, bloom.js, wreath.png, dashboard.html and widget/index.html. The Electron widget has its own styles and can retain an older page while running. Verify it separately when changing the design.

## Features to preserve

- #/overview — interactive dashboard, configurable widgets, daily priorities, Brain Dump and natural-language quick logging.
- #/calendar — Day, Week and Month, drag and resize, recurring reminders and DSA scheduling.
- #/life — hydration, vegetarian nutrition, workouts, sleep, recovery, essentials, habits, reading, streaks, journaling and custom trackers.
- #/goals — Mind Maps, Life Wheel, milestones and Year-in-Pixels.
- #/sprints — challenges, check-ins and Joker protection.
- #/clients — CRM, isolated website previews and pitches.
- #/workflows — builder, draft assistant, automation schedules, execution, MCP tools and reel research.
- #/history — run logs and overnight digest.
- #/team — specialists, delegation, approvals and execution traces.
- #/settings — profile, targets, optional themes, widgets, AI configuration, SQLite backup and recovery.

Preserve Jerry, contextual recommendations, confirmation before logging, notifications, the Windows desktop widget and all existing settings. Every control must perform its intended action. Avoid dead buttons, placeholder functionality, invented statistics and unintended redirects.

## Architecture and security

Use the existing Node.js, SQLite, HTML, CSS, JavaScript, Python worker and Electron architecture. Keep local Ollama with qwen3-vl:2b and optional free Cloud Boost. Avoid new frameworks, unnecessary rewrites, paid APIs, subscriptions, mandatory cloud services, external font or icon CDNs and unnecessary external dependencies.

Start with server.mjs, dashboard.html, live.js, bloom.js, bloom.css, engine.mjs and planner.mjs. Relevant modules include src/personalOs.mjs, src/sprints.mjs, src/dailyBrief.mjs, src/cloudBoost.mjs, src/clientWorkspace.mjs, src/team.mjs, src/workers.mjs, src/sandbox.mjs and src/windowsSandbox.mjs.

Preserve CEO approval gates, worker execution restrictions, the native Windows AppContainer and Job Object sandbox, file and directory containment, isolated client previews, credential protection and execution traces. Never bypass safeguards to make a feature or test work.

## Personal data

- Never delete, reset or replace the live database or overwrite existing logs, workflows or client projects during development. Use additive, idempotent migrations and create a verified backup before structural changes.
- Test writes and destructive operations in temporary, isolated workspaces. Keep personal information out of screenshots and test fixtures.
- Respect .gitignore. Never commit databases, credentials, API keys, personal logs, client files, models, local snapshots or private backups.
- Preserve existing profile, targets and preferences. Nutrition is strictly vegetarian with no protein powder. Derive statistics and recommendations from real logs. Show "Not logged yet" when observations are missing.

## Verification

Run relevant tests and add regression coverage. For substantial work run all of the following from the repository root on Windows.

    node scripts/test_personal_os.mjs
    node scripts/test_client_workspace.mjs
    node scripts/test_sprints_module.mjs
    node scripts/test_daily_brief.mjs
    node scripts/verify_deskwork.js
    node scripts/smoke_personal_os.cjs

Historical baseline at the Floral Glass handoff was 12 personal checks, 7 client workspace checks with 1 Windows file-symlink privilege skip, 5 sprint checks, 6 daily brief checks, 12 integration checks and a passing Edge smoke run. Report actual results each time.

Verify UI changes in Edge or Chromium. Check all ten routes, Floral Glass, navigation, browser history, forms, buttons, persistence after refresh, new functionality, responsive layout, horizontal overflow, redirects and console errors. Exercise the actual widget for widget changes. Fix regressions before completion. Never claim checks that were not run.

## Multiple accounts and publishing

The two private repositories are

- https://github.com/aayushgarg903/deskwork.git
- https://github.com/aayushgarg903/deskwork-collab.git

Check remote URLs because origin can point to either one. Multiple Codex accounts may work concurrently. Coordinate overlapping files, use a separate feature branch where conflicts are likely and keep changes focused and maintainable. The main account usually handles integration, another account can handle personal planning and fitness, and another can handle AI, CRM and automation. Follow the user's current assignment.

Before publishing, fetch both repositories again. Integrate compatible changes safely, preserve collaborator work and resolve conflicts without discarding functionality. Never force-push, use destructive resets or blindly overwrite a newer branch. Review staged changes and exclude unrelated edits.

Unless the user directs otherwise, commit completed, verified Deskwork changes and push the same intended commit to main on BOTH repositories. Check both remote main hashes against the intended commit. If only one is accessible, push there and report which repository still needs synchronization. Never claim synchronization without verification.

## Handoff

Report what changed, files affected, test and browser results, remaining limitations, latest commit hash, synchronization status for both repositories and local server status when accessible. Leave the next account enough context to continue without rebuilding the project.
