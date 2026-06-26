import { z } from "zod";
import type { Tool } from "./types.js";

const schema = z.object({
  steps: z
    .array(
      z.object({
        text: z.string().describe("Short description of the step."),
        status: z
          .enum(["pending", "in_progress", "done"])
          .optional()
          .describe("Step status. Default pending."),
      }),
    )
    .describe(
      "The COMPLETE ordered checklist for the task. Always send the full list, " +
        "not a delta. Mark exactly one step in_progress while you work on it, and " +
        "done when it's finished.",
    ),
});

export const updatePlanTool: Tool<typeof schema> = {
  name: "update_plan",
  description:
    "Create or update your task checklist (plan). Call this first for any " +
    "non-trivial, multi-step task to lay out the steps, then call it again to " +
    "mark progress (in_progress / done) as you work. Keep it concise (3-8 steps). " +
    "The plan is shown to the user.",
  schema,
  requiresApproval: false,
  async run(args, ctx) {
    ctx.updatePlan?.(args.steps);
    const done = args.steps.filter((s) => s.status === "done").length;
    return {
      output: `Plan updated: ${args.steps.length} steps (${done} done).`,
      summary: `Plan · ${done}/${args.steps.length} done`,
    };
  },
};
