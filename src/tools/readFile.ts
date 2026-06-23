import { readFileSync } from "node:fs";
import { z } from "zod";
import type { Tool } from "./types.js";
import { displayPath, resolvePath, truncate } from "./util.js";

const schema = z.object({
  path: z.string().describe("Path to the file to read (relative to cwd or absolute)."),
  offset: z
    .number()
    .int()
    .optional()
    .describe("1-based line number to start reading from."),
  limit: z.number().int().optional().describe("Maximum number of lines to read."),
});

export const readFileTool: Tool<typeof schema> = {
  name: "read_file",
  description:
    "Read the contents of a text file. Returns lines prefixed with line numbers. " +
    "Use offset/limit for large files.",
  schema,
  requiresApproval: false,
  async run(args, ctx) {
    const abs = resolvePath(ctx.cwd, args.path);
    try {
      const raw = readFileSync(abs, "utf8");
      const allLines = raw.split("\n");
      const start = args.offset && args.offset > 0 ? args.offset - 1 : 0;
      const end = args.limit ? start + args.limit : allLines.length;
      const slice = allLines.slice(start, end);
      const numbered = slice
        .map((line, i) => `${String(start + i + 1).padStart(5)}\t${line}`)
        .join("\n");
      return {
        output: truncate(numbered || "(empty file)"),
        summary: `Read ${displayPath(ctx.cwd, abs)} (${slice.length} lines)`,
      };
    } catch (err) {
      return {
        output: `Error reading ${args.path}: ${(err as Error).message}`,
        isError: true,
      };
    }
  },
};
