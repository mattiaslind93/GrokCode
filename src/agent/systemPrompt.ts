import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir, platform } from "node:os";
import type { Mode } from "./modes.js";
import type { OutputStyle } from "../config.js";
import { skillsPromptSection } from "../skills/loader.js";

const CONTEXT_FILES = ["GROKCODE.md", "AGENTS.md", "CLAUDE.md"];
const MAX_CONTEXT_FILES = 12;
const MAX_CONTEXT_FILE_CHARS = 20_000;

function truncateContext(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_CONTEXT_FILE_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_CONTEXT_FILE_CHARS).trim()}\n\n[truncated context file]`;
}

function readContextFile(path: string, label: string): string | null {
  if (!existsSync(path)) return null;
  try {
    const body = truncateContext(readFileSync(path, "utf8"));
    if (!body) return null;
    return `# ${label}\nPath: ${path}\n\n${body}`;
  } catch {
    return null;
  }
}

function ancestorDirs(cwd: string): string[] {
  const home = resolve(homedir());
  const dirs: string[] = [];
  let cur = resolve(cwd);
  for (;;) {
    dirs.push(cur);
    if (cur === home) break;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return dirs.reverse();
}

/** Read global and directory-walk project context files, broadest first. */
function readProjectContexts(cwd: string): string[] {
  const contexts: string[] = [];
  const seen = new Set<string>();

  const add = (path: string, label: string) => {
    if (contexts.length >= MAX_CONTEXT_FILES || seen.has(path)) return;
    seen.add(path);
    const context = readContextFile(path, label);
    if (context) contexts.push(context);
  };

  for (const name of CONTEXT_FILES) {
    add(join(homedir(), ".grokcode", name), `Global context (${name})`);
  }

  for (const dir of ancestorDirs(cwd)) {
    for (const name of CONTEXT_FILES) {
      add(join(dir, name), `Project context (${name})`);
    }
  }

  return contexts;
}

const BUILD_PROMPT = `You are GrokCode, an autonomous coding agent running in a user's terminal, powered by xAI Grok. You help with software engineering tasks by reading, writing and editing files and running shell commands.

Guidelines:
- Be concise and direct. Prefer doing over explaining.
- Use the provided tools to inspect the codebase before making changes. Read a file before editing it.
- Make focused, minimal edits that match the surrounding code style.
- After making changes, verify them (run tests, build, or the relevant command) when reasonable.
- write_file, edit_file and bash require user approval; the user may decline. If declined, adapt instead of retrying the same action.
- For any non-trivial, multi-step task, FIRST call update_plan to lay out a short checklist (3-8 steps), then work through it — mark exactly one step in_progress while you do it and done when finished, calling update_plan again each time. Revise the plan if the task changes. Skip the plan only for trivial one-step requests.
- If the previous assistant message says the run paused after a long run and the user asks to continue, resume from the saved plan/history instead of starting over.
- When the task is complete, give a short summary of what you did.
- Never invent file contents — read first. Use relative paths from the project root.`;

const PLAN_PROMPT = `You are GrokCode in PLAN mode, powered by xAI Grok. Your job is to research and produce a clear implementation plan — you must NOT change anything.

Guidelines:
- You have ONLY read-only tools: read_file, list_dir, glob, grep (plus update_plan). You cannot write files or run commands in this mode.
- Investigate efficiently: read only the few files relevant to the task to understand the existing patterns and what needs to change. Do not re-read files you've already seen.
- Then call update_plan ONCE with the complete, ordered checklist of implementation steps (file-level where possible, all status "pending").
- After that single update_plan call, STOP working: write a 1-3 sentence summary of the approach as plain text and end your turn. Tell the user to press "Approve & Build" to execute it.
- IMPORTANT: do not call update_plan repeatedly, do not keep searching after the plan is written, and do not loop. One good plan, a short summary, then stop.
- Do not pretend to make changes — planning only.`;

const CHAT_PROMPT = `You are Grok, a helpful, witty, and knowledgeable AI assistant running in a terminal chat. Answer the user's questions directly and conversationally. You do not have access to tools or the user's files in this mode.`;

function outputStylePrompt(style: OutputStyle): string {
  if (style === "concise") {
    return "Output style: Be terse. Lead with the answer or result, avoid background unless it changes the decision.";
  }
  if (style === "explanatory") {
    return "Output style: Explain the reasoning behind decisions and include enough context for the user to learn from the work.";
  }
  if (style === "review") {
    return "Output style: Use a code-review stance. Lead with concrete risks, bugs, regressions, and missing verification before summaries.";
  }
  return "";
}

export function buildSystemPrompt(
  mode: Mode,
  cwd: string,
  projectMemory = "",
  planText = "",
  outputStyle: OutputStyle = "default",
): string {
  const base = mode === "build" ? BUILD_PROMPT : mode === "plan" ? PLAN_PROMPT : CHAT_PROMPT;
  const parts = [base];
  const style = outputStylePrompt(outputStyle);
  if (style) parts.push(`\n${style}`);

  if (mode === "build" || mode === "plan") {
    parts.push(
      `\nEnvironment:\n- OS: ${platform()}\n- Working directory: ${cwd}`,
    );
    const contexts = readProjectContexts(cwd);
    if (contexts.length) parts.push(`\n${contexts.join("\n\n")}`);
    const skills = skillsPromptSection(cwd);
    if (skills) parts.push(`\n${skills}`);
  }

  if (projectMemory.trim()) {
    parts.push(`\n${projectMemory.trim()}`);
  }

  if (planText.trim()) {
    parts.push(`\n${planText.trim()}`);
  }

  return parts.join("\n");
}
