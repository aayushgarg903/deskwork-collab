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

## Verification

Run the nine checks against an isolated database with the local model available on port 11434.

    node scripts/verify_deskwork.js
