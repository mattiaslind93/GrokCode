import { z } from "zod";
import type { Tool } from "./types.js";
import { readSkill } from "../skills/loader.js";

const schema = z.object({
  name: z.string().describe("Name of the local skill to read."),
});

export const useSkillTool: Tool<typeof schema> = {
  name: "use_skill",
  description:
    "Read a local GrokCode skill by name. Use this before work that matches an available skill listed in the system prompt.",
  schema,
  requiresApproval: false,
  async run(args, ctx) {
    const body = readSkill(ctx.cwd, args.name);
    if (!body) return { output: `Skill not found: ${args.name}`, isError: true };
    return { output: body, summary: `Loaded skill ${args.name}` };
  },
};
