import { execa } from "execa";
import { z } from "zod";
import type { Tool } from "./types.js";
import { truncate } from "./util.js";

const schema = z.object({
  command: z.string().describe("The shell command to run."),
  timeout_ms: z
    .number()
    .int()
    .optional()
    .describe("Timeout in milliseconds (default 120000)."),
});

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
    try {
      const result = await execa(args.command, {
        cwd: ctx.cwd,
        shell: true,
        reject: false,
        all: true,
        timeout: args.timeout_ms ?? 120_000,
        cancelSignal: ctx.signal,
      });
      const out = (result.all ?? result.stdout ?? "").toString();
      const code = result.exitCode ?? 0;
      const body = out.trim() || "(no output)";
      return {
        output: truncate(`exit code: ${code}\n${body}`),
        summary: `$ ${args.command} (exit ${code})`,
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
