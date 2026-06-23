# GrokCode

GrokCode is a Codex / Claude Code-style desktop coding agent powered by xAI Grok.

It runs as an Electron app with a React renderer. Each project is tied to a local
folder, and each project can have multiple chats. The assistant can read and edit
files, run shell commands, search the codebase, compact long conversations, and keep
project-scoped memory across chats.

## Features

- Agentic build mode using Grok Build and local tools.
- Chat mode using a general Grok model.
- Project sidebar with project folders, chats, and project memory state.
- Project-scoped memory saved under `~/.grokcode/project-memory`.
- Context/token meter with xAI API usage when available and estimated counts otherwise.
- Conversation compaction when the context window gets large.
- Approval gate for destructive tool calls, plus optional auto-approve.
- Black and white xAI/Grok-inspired desktop UI.
- Clickable macOS app bundle for Dock/Desktop use.

## Requirements

- Node.js 20 or newer
- An xAI API key

## Configure

Set your xAI API key:

```bash
export XAI_API_KEY=xai-...
```

Or copy `.env.example` to `.env` and fill it in.

Model IDs can be overridden with environment variables or `~/.grokcode/config.json`:

```bash
export GROKCODE_BUILD_MODEL=grok-build-0.1
export GROKCODE_CHAT_MODEL=grok-4.3
```

## Run In Development

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

## Install As A macOS App

```bash
bash scripts/install-macos-app.sh
```

This creates:

```text
~/Applications/GrokCode.app
```

You can double-click it in Finder or drag it to the Dock/Desktop.

## Package

```bash
npm run dist
```

The local package build creates an unsigned macOS `.app` directory under `release/`.
Use `npm run dist:signed` only when a valid signing identity is configured.

## Project Structure

```text
electron/
  main.ts            Electron window lifecycle
  backend.ts         IPC, sessions, agent orchestration
  preload.ts         renderer bridge

renderer/
  App.tsx            app state and IPC event wiring
  ChatArea.tsx       transcript, composer, token meter
  Sidebar.tsx        projects, chats, memory outline
  styles.css         desktop UI styling

src/
  agent/             agent loop, modes, system prompt
  api/               xAI/OpenAI-compatible streaming client
  permissions/       approval gate
  projects/          project/session store and project memory
  tools/             read/write/edit/list/glob/grep/bash tools

scripts/
  install-macos-app.sh
  generate-icon-assets.py
```

## Local Data

GrokCode stores local app data in `~/.grokcode/`:

- `state.json` for project state
- `sessions/` for chats
- `project-memory/` for project memory summaries
- `config.json` for optional local config

Do not commit local `.env` files or anything from `~/.grokcode/`.
