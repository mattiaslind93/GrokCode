import { globby } from "globby";
import { z } from "zod";
import type { Tool } from "./types.js";
import { resolveInsideRoot, truncate } from "./util.js";

const schema = z.object({
  pattern: z
    .string()
    .describe("Glob pattern, e.g. '**/*.ts' or 'src/**/*.{js,tsx}'."),
  cwd: z.string().optional().describe("Directory to search from. Defaults to project root."),
});

export const globTool: Tool<typeof schema> = {
  name: "glob",
  description:
    "Find files by glob pattern. Returns matching paths relative to the search directory. " +
    "Ignores node_modules, .git and dist.",
  schema,
  requiresApproval: false,
  async run(args, ctx) {
    const searchDir = args.cwd ? resolveInsideRoot(ctx.cwd, args.cwd) : ctx.cwd;
    if (!searchDir) {
      return {
        output: `Error: cwd is outside the project directory: ${args.cwd}`,
        isError: true,
      };
    }
    try {
      const matches = await globby(args.pattern, {
        cwd: searchDir,
        gitignore: true,
        dot: false,
        ignore: ["**/node_modules/**", "**/.git/**", "**/dist/**"],
      });
      matches.sort();
      return {
        output: truncate(matches.join("\n") || "(no matches)"),
        summary: `glob '${args.pattern}' → ${matches.length} files`,
      };
    } catch (err) {
      return { output: `Error in glob: ${(err as Error).message}`, isError: true };
    }
  },
};
