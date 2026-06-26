import { execa } from "execa";
import { z } from "zod";
import type { Tool } from "./types.js";
import { truncate } from "./util.js";
import { scrubSecrets } from "../security/secrets.js";

const schema = z.object({
  command: z.string().describe("The shell command to run."),
  timeout_ms: z
    .number()
    .int()
    .optional()
    .describe("Timeout in milliseconds (default 120000)."),
});

function normalizeCommand(command: string): string {
  return command.replace(/\s+/g, " ").trim();
}

export function shellCircuitBreaker(command: string): string | null {
  const normalized = normalizeCommand(command);
  const lower = normalized.toLowerCase();

  if (/(^|[;&|]\s*)(sudo|doas)\b/.test(lower) || /(^|[;&|]\s*)su\s+/.test(lower)) {
    return "refusing to run commands as another user or root";
  }

  if (/:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;/.test(normalized)) {
    return "refusing to run a fork bomb";
  }

  const recursiveForceRm =
    /(^|[;&|]\s*)rm\s+(?=[^;&|]*-[^\s;&|]*r)(?=[^;&|]*-[^\s;&|]*f)[^;&|]*(\s|^)(--\s*)?(["']?\/["']?(?=\s|$)|\/\*(?=\s|$)|["']?~["']?(\/|\s|$)|["']?\$HOME["']?(\/|\s|$)|["']?\.\.["']?(\/|\s|$))/i;
  if (recursiveForceRm.test(normalized)) {
    return "refusing destructive recursive deletion outside the project";
  }

  if (/(^|[;&|]\s*)(mkfs|fdisk|parted|gparted|sfdisk|wipefs)\b/.test(lower)) {
    return "refusing disk formatting or partitioning commands";
  }

  if (/(^|[;&|]\s*)diskutil\s+(erase|partition|apfs\s+delete|unmountdisk)\b/.test(lower)) {
    return "refusing destructive diskutil command";
  }

  if (/(^|[;&|]\s*)dd\s+[^;&|]*(\bof=\/dev\/|\bof=\/(\s|$)|\bof=~|\bof=\$HOME)/i.test(normalized)) {
    return "refusing dd writes to devices or protected roots";
  }

  if (
    /(^|[\s"'=])(~\/\.ssh|\/users\/[^/\s"']+\/\.ssh|\/etc\/(passwd|shadow|sudoers)|\/dev\/(disk|rdisk|sd[a-z]|nvme\d)|~\/\.(zshrc|bashrc|bash_profile|profile))(\b|\/|[\s"'])/i.test(
      normalized,
    )
  ) {
    return "refusing command that touches protected system or secret paths";
  }

  if (/(^|[;&|]\s*)(chmod|chown)\s+[^;&|]*-r[^;&|]*(\s\/(\s|$)|\s~|\s\$HOME)(\s|$)/i.test(normalized)) {
    return "refusing recursive permission changes on protected roots";
  }

  return null;
}

export const bashTool: Tool<typeof schema> = {
  name: "bash",
  description:
    "Run a shell command in the project directory and return its combined stdout/stderr. " +
    "Requires approval. Use for builds, tests, git, package managers, etc.",
  schema,
  requiresApproval: true,
  async preview(args) {
    return { kind: "command", command: args.command };
  },
  async run(args, ctx) {
    const blocked = shellCircuitBreaker(args.command);
    if (blocked) {
      const safeCommand = scrubSecrets(args.command);
      return {
        output: `Blocked unsafe command: ${blocked}\nCommand: ${safeCommand}`,
        summary: `$ ${safeCommand} (blocked)`,
        isError: true,
      };
    }

    try {
      const result = await execa(args.command, {
        cwd: ctx.cwd,
        shell: true,
        reject: false,
        all: true,
        timeout: args.timeout_ms ?? 120_000,
        cancelSignal: ctx.signal,
      });
      const out = scrubSecrets((result.all ?? result.stdout ?? "").toString());
      const code = result.exitCode ?? 0;
      const body = out.trim() || "(no output)";
      const safeCommand = scrubSecrets(args.command);
      return {
        output: truncate(`exit code: ${code}\n${body}`),
        summary: `$ ${safeCommand} (exit ${code})`,
        isError: code !== 0,
      };
    } catch (err) {
      return {
        output: `Error running command: ${(err as Error).message}`,
        summary: `$ ${args.command} (failed)`,
        isError: true,
      };
    }
  },
};
