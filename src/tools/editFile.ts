import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { Tool } from "./types.js";
import { displayPath, resolveWritablePath } from "./util.js";

const schema = z.object({
  path: z.string().describe("Path to the file to edit."),
  old_string: z
    .string()
    .describe("Exact text to replace. Must match uniquely unless replace_all is true."),
  new_string: z.string().describe("Replacement text."),
  replace_all: z
    .boolean()
    .optional()
    .describe("Replace every occurrence instead of requiring a unique match."),
});

function applyEdit(
  content: string,
  oldStr: string,
  newStr: string,
  replaceAll: boolean,
): { result?: string; error?: string } {
  if (oldStr === newStr) return { error: "old_string and new_string are identical." };
  const count = content.split(oldStr).length - 1;
  if (count === 0) return { error: "old_string not found in file." };
  if (count > 1 && !replaceAll) {
    return {
      error: `old_string is not unique (${count} matches). Add more context or set replace_all.`,
    };
  }
  const result = replaceAll
    ? content.split(oldStr).join(newStr)
    : content.replace(oldStr, newStr);
  return { result };
}

export const editFileTool: Tool<typeof schema> = {
  name: "edit_file",
  description:
    "Replace an exact string in an existing file. The old_string must match the file " +
    "exactly (including whitespace) and be unique unless replace_all is set. Requires approval.",
  schema,
  requiresApproval: true,
  async preview(args, ctx) {
    const target = resolveWritablePath(ctx.cwd, args.path);
    if (!target.ok) return { kind: "none" };
    const abs = target.abs;
    const oldText = existsSync(abs) ? readFileSync(abs, "utf8") : "";
    const { result } = applyEdit(
      oldText,
      args.old_string,
      args.new_string,
      args.replace_all ?? false,
    );
    return {
      kind: "diff",
      path: displayPath(ctx.cwd, abs),
      oldText,
      newText: result ?? oldText,
    };
  },
  async run(args, ctx) {
    const target = resolveWritablePath(ctx.cwd, args.path);
    if (!target.ok) {
      return {
        output: `Error editing ${args.path}: ${target.reason}`,
        isError: true,
      };
    }
    const abs = target.abs;
    if (!existsSync(abs)) {
      return { output: `Error: file does not exist: ${args.path}`, isError: true };
    }
    try {
      const content = readFileSync(abs, "utf8");
      const { result, error } = applyEdit(
        content,
        args.old_string,
        args.new_string,
        args.replace_all ?? false,
      );
      if (error || result === undefined) {
        return { output: `Error editing ${args.path}: ${error}`, isError: true };
      }
      ctx.checkpointFile?.(abs);
      writeFileSync(abs, result, "utf8");
      return {
        output: `Edited ${displayPath(ctx.cwd, abs)}.`,
        summary: `Edited ${displayPath(ctx.cwd, abs)}`,
      };
    } catch (err) {
      return {
        output: `Error editing ${args.path}: ${(err as Error).message}`,
        isError: true,
      };
    }
  },
};
