import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import type { Tool } from "./types.js";
import { displayPath, resolveWritablePath } from "./util.js";

const schema = z.object({
  path: z.string().describe("Path to the file to write (relative to cwd or absolute)."),
  content: z.string().describe("Full contents to write to the file."),
});

export const writeFileTool: Tool<typeof schema> = {
  name: "write_file",
  description:
    "Create a new file or overwrite an existing one with the given content. " +
    "Requires user approval. Prefer edit_file for small changes to existing files.",
  schema,
  requiresApproval: true,
  async preview(args, ctx) {
    const target = resolveWritablePath(ctx.cwd, args.path);
    if (!target.ok) return { kind: "none" };
    const abs = target.abs;
    const oldText = existsSync(abs) ? readFileSync(abs, "utf8") : "";
    return { kind: "diff", path: displayPath(ctx.cwd, abs), oldText, newText: args.content };
  },
  async run(args, ctx) {
    const target = resolveWritablePath(ctx.cwd, args.path);
    if (!target.ok) {
      return {
        output: `Error writing ${args.path}: ${target.reason}`,
        isError: true,
      };
    }
    const abs = target.abs;
    try {
      ctx.checkpointFile?.(abs);
      mkdirSync(dirname(abs), { recursive: true });
      const existed = existsSync(abs);
      writeFileSync(abs, args.content, "utf8");
      const lines = args.content.split("\n").length;
      return {
        output: `${existed ? "Overwrote" : "Created"} ${displayPath(ctx.cwd, abs)} (${lines} lines).`,
        summary: `${existed ? "Wrote" : "Created"} ${displayPath(ctx.cwd, abs)}`,
      };
    } catch (err) {
      return {
        output: `Error writing ${args.path}: ${(err as Error).message}`,
        isError: true,
      };
    }
  },
};
