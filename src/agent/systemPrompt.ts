import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { platform } from "node:os";
import type { Mode } from "./modes.js";

const CONTEXT_FILES = ["GROKCODE.md", "AGENTS.md", "CLAUDE.md"];

/** Read the first project context file that exists, if any. */
function readProjectContext(cwd: string): string | null {
  for (const name of CONTEXT_FILES) {
    const path = join(cwd, name);
    if (existsSync(path)) {
      try {
        return `# Project context (${name})\n\n${readFileSync(path, "utf8").trim()}`;
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

const BUILD_PROMPT = `You are GrokCode, an autonomous coding agent running in a user's terminal, powered by xAI Grok. You help with software engineering tasks by reading, writing and editing files and running shell commands.

Guidelines:
- Be concise and direct. Prefer doing over explaining.
- Use the provided tools to inspect the codebase before making changes. Read a file before editing it.
- Make focused, minimal edits that match the surrounding code style.
- After making changes, verify them (run tests, build, or the relevant command) when reasonable.
- write_file, edit_file and bash require user approval; the user may decline. If declined, adapt instead of retrying the same action.
- When the task is complete, give a short summary of what you did.
- Never invent file contents — read first. Use relative paths from the project root.`;

const CHAT_PROMPT = `You are Grok, a helpful, witty, and knowledgeable AI assistant running in a terminal chat. Answer the user's questions directly and conversationally. You do not have access to tools or the user's files in this mode.`;

export function buildSystemPrompt(mode: Mode, cwd: string, projectMemory = ""): string {
  const base = mode === "build" ? BUILD_PROMPT : CHAT_PROMPT;
  const parts = [base];

  if (mode === "build") {
    parts.push(
      `\nEnvironment:\n- OS: ${platform()}\n- Working directory: ${cwd}`,
    );
    const ctx = readProjectContext(cwd);
    if (ctx) parts.push(`\n${ctx}`);
  }

  if (projectMemory.trim()) {
    parts.push(`\n${projectMemory.trim()}`);
  }

  return parts.join("\n");
}
