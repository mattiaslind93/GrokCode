import { readFileSync, statSync } from "node:fs";
import { z } from "zod";
import type { Tool } from "./types.js";
import { displayPath, protectedPathReason, resolveInsideRoot, truncate } from "./util.js";
import { scrubSecrets } from "../security/secrets.js";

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
    const abs = resolveInsideRoot(ctx.cwd, args.path);
    if (!abs) {
      return {
        output: `Error: path is outside the project directory: ${args.path}`,
        isError: true,
      };
    }
    const protectedReason = protectedPathReason(ctx.cwd, abs, "read");
    if (protectedReason) {
      return {
        output: `Error: refusing to read protected path: ${protectedReason}`,
        isError: true,
      };
    }
    try {
      const stat = statSync(abs);
      if (stat.size > 5_000_000) {
        return {
          output: `Error: file is too large to read (${Math.round(stat.size / 1e6)} MB). Use offset/limit or grep instead.`,
          isError: true,
        };
      }
      const raw = readFileSync(abs, "utf8");
      const allLines = raw.split("\n");
      const start = args.offset && args.offset > 0 ? args.offset - 1 : 0;
      const end = args.limit ? start + args.limit : allLines.length;
      const slice = allLines.slice(start, end);
      const numbered = slice
        .map((line, i) => `${String(start + i + 1).padStart(5)}\t${line}`)
        .join("\n");
      return {
        output: truncate(scrubSecrets(numbered || "(empty file)")),
        summary: `Read ${displayPath(ctx.cwd, abs)} (${slice.length} lines)`,
      };
    } catch (err) {
      return {
        output: `Error reading ${displayPath(ctx.cwd, abs)}: ${(err as Error).message}`,
        isError: true,
      };
    }
  },
};
