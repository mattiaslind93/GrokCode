# Project Context For GrokCode

GrokCode is a Codex / Claude Code-style desktop coding agent powered by xAI Grok.

## Overview

The app is an Electron + React + TypeScript desktop app. It manages local projects,
project-scoped chats, project memory, context/token tracking, tool approvals, and an
agentic coding loop backed by xAI's OpenAI-compatible API.

## Architecture

- `electron/main.ts` creates the app window and loads the renderer.
- `electron/backend.ts` owns IPC, project/session selection, memory sync, compacting,
  agent execution, and approval prompts.
- `renderer/` contains the React UI: sidebar, chat area, approval modal, diff view,
  and styling.
- `src/agent/` contains the agent loop and system prompt.
- `src/api/client.ts` wraps xAI streaming chat completions and normalizes usage.
- `src/projects/` persists project state, sessions, and project memory.
- `src/tools/` contains local tools for file and shell operations.

## Conventions

- TypeScript with ESM (`"type": "module"`).
- Keep edits scoped and follow the existing Electron IPC pattern.
- Destructive tools (`write_file`, `edit_file`, `bash`) must go through the
  `PermissionGate`.
- Project memory must never store secrets, API keys, passwords, or payment data.
- Model IDs should stay config-driven in `src/config.ts`.

## Commands

- `npm run dev` starts the renderer and Electron app for development.
- `npm run build` builds renderer, main, and preload bundles.
- `npm run typecheck` runs TypeScript checks.
- `bash scripts/install-macos-app.sh` builds and installs `~/Applications/GrokCode.app`.

## Next Session

- Add user-selectable reasoning levels so the user can make the model "think
  harder" when needed.
- Design the control so it works naturally with Build/Chat modes, persists per
  session or project if that fits the existing state model, and is visible in the
  top bar or composer without cluttering the minimal Grok-style UI.
- Check xAI's current API parameters before implementation; model/reasoning
  controls may change over time.
