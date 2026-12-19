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

## Verification

Run the eight checks against an isolated database with the local model available on port 11434.

    node scripts/verify_deskwork.js
