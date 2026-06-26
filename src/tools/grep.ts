import { readFileSync } from "node:fs";
import { globby } from "globby";
import { z } from "zod";
import type { Tool } from "./types.js";
import { truncate } from "./util.js";
import { scrubSecrets } from "../security/secrets.js";

const schema = z.object({
  pattern: z.string().describe("Regular expression to search for in file contents."),
  include: z
    .string()
    .optional()
    .describe("Optional glob to limit which files are searched, e.g. '**/*.ts'."),
  ignore_case: z.boolean().optional().describe("Case-insensitive match."),
});

const MAX_MATCHES = 200;

export const grepTool: Tool<typeof schema> = {
  name: "grep",
  description:
    "Search file contents with a regular expression. Returns matching lines as " +
    "'path:line: text'. Skips node_modules, .git, dist and binary files.",
  schema,
  requiresApproval: false,
  async run(args, ctx) {
    let regex: RegExp;
    try {
      regex = new RegExp(args.pattern, args.ignore_case ? "i" : "");
    } catch (err) {
      return { output: `Invalid regex: ${(err as Error).message}`, isError: true };
    }

    const files = await globby(args.include ?? "**/*", {
      cwd: ctx.cwd,
      gitignore: true,
      absolute: true,
      ignore: ["**/node_modules/**", "**/.git/**", "**/dist/**"],
    });

    const results: string[] = [];
    let truncatedEarly = false;
    for (const file of files) {
      if (results.length >= MAX_MATCHES) {
        truncatedEarly = true;
        break;
      }
      let content: string;
      try {
        content = readFileSync(file, "utf8");
      } catch {
        continue; // unreadable / binary
      }
      if (content.includes("\u0000")) continue; // skip NUL-containing (binary) files
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (regex.test(lines[i])) {
          const rel = file.startsWith(ctx.cwd) ? file.slice(ctx.cwd.length + 1) : file;
          results.push(`${rel}:${i + 1}: ${lines[i].trim()}`);
          if (results.length >= MAX_MATCHES) {
            truncatedEarly = true;
            break;
          }
        }
      }
    }

    const body = scrubSecrets(results.join("\n") || "(no matches)");
    const note = truncatedEarly ? `\n\n... [stopped at ${MAX_MATCHES} matches]` : "";
    return {
      output: truncate(body + note),
      summary: `grep '${args.pattern}' → ${results.length}${truncatedEarly ? "+" : ""} matches`,
    };
  },
};
