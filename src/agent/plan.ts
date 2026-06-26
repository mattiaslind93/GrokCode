// A lightweight task checklist the agent maintains while it works — the model
// writes the full list via the update_plan tool, and the UI renders it live.

export type PlanStatus = "pending" | "in_progress" | "done";

export interface PlanStep {
  id: string;
  text: string;
  status: PlanStatus;
}

export interface PlanStepInput {
  text: string;
  status?: PlanStatus;
}

let planSeq = 0;

/** Normalize raw model-supplied steps into stable PlanSteps. */
export function normalizePlan(steps: PlanStepInput[]): PlanStep[] {
  return steps
    .filter((s) => s && typeof s.text === "string" && s.text.trim())
    .slice(0, 30)
    .map((s) => ({
      id: `p${planSeq++}`,
      text: s.text.trim(),
      status:
        s.status === "in_progress" || s.status === "done" ? s.status : "pending",
    }));
}

/** Render the current plan as a compact checklist for the system prompt. */
export function formatPlanForPrompt(plan: PlanStep[]): string {
  if (!plan.length) return "";
  const lines = plan.map((s) => {
    const box = s.status === "done" ? "[x]" : s.status === "in_progress" ? "[~]" : "[ ]";
    return `${box} ${s.text}`;
  });
  return `# Current plan (your checklist — keep it updated with update_plan)\n${lines.join("\n")}`;
}
