import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Tool } from "./types.js";
import { displayPath, resolveInsideRoot, truncate } from "./util.js";

const schema = z.object({
  path: z.string().optional().describe("Directory to list. Defaults to the current directory."),
});

const IGNORE = new Set([".git", "node_modules", "dist", ".DS_Store"]);

export const listDirTool: Tool<typeof schema> = {
  name: "list_dir",
  description: "List the files and subdirectories in a directory (non-recursive).",
  schema,
  requiresApproval: false,
  async run(args, ctx) {
    const abs = resolveInsideRoot(ctx.cwd, args.path ?? ".");
    if (!abs) {
      return {
        output: `Error: path is outside the project directory: ${args.path}`,
        isError: true,
      };
    }
    try {
      const entries = readdirSync(abs)
        .filter((e) => !IGNORE.has(e))
        .sort()
        .map((name) => {
          let isDir = false;
          try {
            isDir = statSync(join(abs, name)).isDirectory();
          } catch {
            /* ignore */
          }
          return isDir ? `${name}/` : name;
        });
      return {
        output: truncate(entries.join("\n") || "(empty directory)"),
        summary: `Listed ${displayPath(ctx.cwd, abs)} (${entries.length} entries)`,
      };
    } catch (err) {
      return {
        output: `Error listing ${args.path ?? "."}: ${(err as Error).message}`,
        isError: true,
      };
    }
  },
};
