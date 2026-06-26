import type { z } from "zod";

/** Runtime context handed to every tool. */
export interface ToolContext {
  /** Project working directory (absolute). */
  cwd: string;
  signal?: AbortSignal;
  /** Replace the agent's task checklist (used by the update_plan tool). */
  updatePlan?: (steps: { text: string; status?: "pending" | "in_progress" | "done" }[]) => void;
  /** Snapshot a writable file before a tool mutates it. */
  checkpointFile?: (absolutePath: string) => void;
  /** Run an isolated read-only subagent and return its final answer. */
  runSubagent?: (prompt: string) => Promise<string>;
}

/** What a tool returns after running. */
export interface ToolResult {
  /** Text fed back to the model as the tool result. */
  output: string;
  /** Short human-facing summary line for the transcript. */
  summary?: string;
  /** True if the tool failed; output still describes the error. */
  isError?: boolean;
}

/**
 * Describes how to preview a tool call before the user approves it.
 *  - "diff": before/after file contents (write/edit)
 *  - "command": a shell command string (bash)
 *  - "none": no destructive preview needed
 */
export interface ApprovalPreview {
  kind: "diff" | "command" | "none";
  /** File path for diff previews. */
  path?: string;
  oldText?: string;
  newText?: string;
  /** Command string for command previews. */
  command?: string;
}

export interface Tool<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  description: string;
  schema: S;
  /** Tools that can modify the system or run code require approval. */
  requiresApproval: boolean;
  /** Build an approval preview from validated args (for destructive tools). */
  preview?: (args: z.infer<S>, ctx: ToolContext) => Promise<ApprovalPreview>;
  run: (args: z.infer<S>, ctx: ToolContext) => Promise<ToolResult>;
}
