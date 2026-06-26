import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execa } from "execa";
import { scrubSecrets } from "../security/secrets.js";
import { truncate } from "../tools/util.js";
import { shellCircuitBreaker } from "../tools/bash.js";

export type HookEvent = "PreToolUse" | "PostToolUse";

interface HookDefinition {
  command: string;
  tools?: string[];
}

interface HooksConfig {
  PreToolUse?: Array<string | HookDefinition>;
  PostToolUse?: Array<string | HookDefinition>;
}

export interface HookContext {
  toolName: string;
  args: unknown;
  status?: "ok" | "error";
}

export interface HookRunResult {
  blocked: boolean;
  output: string;
}

function hookFiles(cwd: string): string[] {
  return [join(homedir(), ".grokcode", "hooks.json"), join(cwd, ".grokcode", "hooks.json")];
}

function normalizeHook(raw: string | HookDefinition): HookDefinition | null {
  if (typeof raw === "string") return raw.trim() ? { command: raw.trim() } : null;
  if (!raw || typeof raw.command !== "string" || !raw.command.trim()) return null;
  return {
    command: raw.command.trim(),
    tools: Array.isArray(raw.tools) ? raw.tools.filter((tool) => typeof tool === "string") : undefined,
  };
}

function loadHooks(event: HookEvent, cwd: string, toolName: string): HookDefinition[] {
  const hooks: HookDefinition[] = [];
  for (const file of hookFiles(cwd)) {
    if (!existsSync(file)) continue;
    try {
      const config = JSON.parse(readFileSync(file, "utf8")) as HooksConfig;
      for (const raw of config[event] ?? []) {
        const hook = normalizeHook(raw);
        if (!hook) continue;
        if (hook.tools?.length && !hook.tools.includes(toolName)) continue;
        hooks.push(hook);
      }
    } catch {
      /* ignore malformed hook files */
    }
  }
  return hooks;
}

export async function runHooks(
  event: HookEvent,
  cwd: string,
  context: HookContext,
): Promise<HookRunResult> {
  const hooks = loadHooks(event, cwd, context.toolName);
  if (!hooks.length) return { blocked: false, output: "" };

  const lines: string[] = [];
  for (const hook of hooks) {
    const blocked = shellCircuitBreaker(hook.command);
    if (blocked) {
      const output = `Hook blocked: ${blocked}\nCommand: ${scrubSecrets(hook.command)}`;
      lines.push(output);
      if (event === "PreToolUse") return { blocked: true, output: lines.join("\n\n") };
      continue;
    }

    try {
      const result = await execa(hook.command, {
        cwd,
        shell: true,
        reject: false,
        all: true,
        timeout: 30_000,
        env: {
          GROKCODE_HOOK_EVENT: event,
          GROKCODE_TOOL_NAME: context.toolName,
          GROKCODE_TOOL_ARGS: JSON.stringify(context.args),
          GROKCODE_TOOL_STATUS: context.status ?? "",
        },
      });
      const out = scrubSecrets((result.all ?? result.stdout ?? "").toString().trim());
      if (out) lines.push(`$ ${scrubSecrets(hook.command)}\n${out}`);
      if (result.exitCode !== 0 && event === "PreToolUse") {
        const failure = `PreToolUse hook failed with exit ${result.exitCode}: ${scrubSecrets(hook.command)}`;
        return { blocked: true, output: truncate([failure, ...lines].join("\n\n")) };
      }
    } catch (err) {
      const failure = `Hook failed: ${scrubSecrets(hook.command)}\n${(err as Error).message}`;
      lines.push(failure);
      if (event === "PreToolUse") {
        return { blocked: true, output: truncate(lines.join("\n\n")) };
      }
    }
  }

  return { blocked: false, output: truncate(lines.join("\n\n")) };
}
