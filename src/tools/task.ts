import { z } from "zod";
import type { Tool } from "./types.js";
import { truncate } from "./util.js";

const schema = z.object({
  description: z.string().describe("Short label for the delegated research task."),
  prompt: z.string().describe("Detailed instructions for the read-only subagent."),
});

export const taskTool: Tool<typeof schema> = {
  name: "task",
  description:
    "Delegate focused read-only codebase research to an isolated subagent. Use this to inspect a separate area without losing the main thread.",
  schema,
  requiresApproval: false,
  async run(args, ctx) {
    if (!ctx.runSubagent) {
      return { output: "Error: subagents are not available in this context.", isError: true };
    }
    const result = await ctx.runSubagent(
      `${args.description}\n\n${args.prompt}\n\nReturn concise findings with file paths and concrete evidence. Do not modify files.`,
    );
    return {
      output: truncate(result || "Subagent returned no findings."),
      summary: `Subagent: ${args.description}`,
    };
  },
};
