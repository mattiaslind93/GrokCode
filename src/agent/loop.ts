import type { GrokClient } from "../api/client.js";
import type { ChatMessage, ImageAttachment, ServerToolName, ToolCall, TokenUsage } from "../api/types.js";
import {
  contextWindowFor,
  reasoningCapabilityFor,
  type Config,
  type OutputStyle,
  type ReasoningCapability,
  type ReasoningEffort,
} from "../config.js";
import type { PermissionGate } from "../permissions/gate.js";
import { getTool, responseToolSchemasFor } from "../tools/registry.js";
import type { ApprovalPreview, ToolContext } from "../tools/types.js";
import { runHooks } from "../hooks/runner.js";
import { buildSystemPrompt } from "./systemPrompt.js";
import type { Mode } from "./modes.js";
import { formatPlanForPrompt, normalizePlan, type PlanStep } from "./plan.js";

export type ApprovalDecision = "yes" | "no" | "always";

export interface AgentCallbacks {
  onText: (delta: string) => void;
  onReasoning?: (delta: string) => void;
  onToolStart: (
    id: string,
    name: string,
    args: unknown,
    preview?: ApprovalPreview,
  ) => void;
  onToolResult: (
    id: string,
    name: string,
    summary: string,
    isError: boolean,
  ) => void;
  onServerToolStart?: (id: string, name: ServerToolName, summary?: string) => void;
  onServerToolResult?: (
    id: string,
    name: ServerToolName,
    summary: string,
    isError: boolean,
  ) => void;
  /** Ask the user to approve a destructive tool call. */
  requestApproval: (
    name: string,
    preview: ApprovalPreview,
  ) => Promise<ApprovalDecision>;
  onUsage?: (usage: TokenUsage) => void;
  /** The agent updated its task checklist (via the update_plan tool). */
  onPlan?: (plan: PlanStep[]) => void;
  /** A writable tool is about to mutate a file. */
  onCheckpointFile?: (absolutePath: string) => void;
}

const DEFAULT_STEP_LIMIT = 200;
const PLAN_STEP_LIMIT = 800;
// Step limits bound model round-trips. Tool limits separately bound how much
// one turn can execute when the model emits many tool calls per round-trip.
const DEFAULT_TOOL_CALL_LIMIT = 500;
const PLAN_TOOL_CALL_LIMIT = 2000;

function estimateTokens(messages: ChatMessage[]): number {
  let chars = 0;
  for (const m of messages) {
    chars += m.content.length + (m.toolCalls ? JSON.stringify(m.toolCalls).length : 0);
    if (m.attachments?.length) {
      chars += m.attachments.reduce((sum, image) => sum + image.name.length + 80, 0);
    }
  }
  return Math.ceil(chars / 4);
}

export class Agent {
  private history: ChatMessage[] = [];
  private mode: Mode;
  private projectMemory = "";
  /** The agent's current task checklist (shown in the UI, kept in the prompt). */
  private plan: PlanStep[] = [];
  /** Approx tokens currently in the context window (from the last API usage). */
  private contextTokens = 0;
  /** Exact usage reported by the most recent model request, when available. */
  private lastUsage: TokenUsage | null = null;

  constructor(
    private client: GrokClient,
    private config: Config,
    private gate: PermissionGate,
    private cwd: string,
    initialMode: Mode,
    private subagentDepth = 0,
  ) {
    this.mode = initialMode;
    this.resetSystem();
  }

  getMode(): Mode {
    return this.mode;
  }

  setMode(mode: Mode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.resetSystem();
    this.contextTokens = estimateTokens(this.history);
    this.lastUsage = null;
  }

  getModel(): string {
    // Plan mode researches and writes code-aware plans, so it uses the build model.
    return this.mode === "chat" ? this.config.chatModel : this.config.buildModel;
  }

  getReasoningEffort(mode = this.mode): ReasoningEffort {
    return mode === "chat" ? this.config.chatReasoning : this.config.buildReasoning;
  }

  setReasoningEffort(mode: Mode, effort: ReasoningEffort): void {
    if (mode === "build") this.config.buildReasoning = effort;
    else this.config.chatReasoning = effort;
  }

  setOutputStyle(style: OutputStyle): void {
    this.config.outputStyle = style;
    this.resetSystem();
  }

  getReasoningCapability(mode = this.mode): ReasoningCapability {
    const model = mode === "chat" ? this.config.chatModel : this.config.buildModel;
    return reasoningCapabilityFor(model);
  }

  usesMultiAgent(mode = this.mode): boolean {
    return this.getReasoningCapability(mode) === "multi-agent";
  }

  clear(): void {
    this.history = [];
    this.plan = [];
    this.resetSystem();
    this.contextTokens = estimateTokens(this.history);
    this.lastUsage = null;
  }

  getPlan(): PlanStep[] {
    return this.plan;
  }

  /** Load a saved plan (e.g. when switching sessions). */
  loadPlan(plan: PlanStep[]): void {
    this.plan = Array.isArray(plan) ? plan : [];
    this.resetSystem();
  }

  getContextTokens(): number {
    return this.contextTokens;
  }

  getLastUsage(): TokenUsage | null {
    return this.lastUsage;
  }

  hasExactContextUsage(): boolean {
    return this.lastUsage !== null;
  }

  getContextWindow(): number {
    return contextWindowFor(this.getModel());
  }

  /** 0..1 fraction of the context window currently used. */
  getContextRatio(): number {
    return Math.min(1, this.contextTokens / this.getContextWindow());
  }

  private hasPlanInFlight(): boolean {
    return this.plan.length > 0 && this.plan.some((step) => step.status !== "done");
  }

  private stepLimit(): number {
    return this.plan.length > 0 ? PLAN_STEP_LIMIT : DEFAULT_STEP_LIMIT;
  }

  private toolCallLimit(): number {
    return this.plan.length > 0 ? PLAN_TOOL_CALL_LIMIT : DEFAULT_TOOL_CALL_LIMIT;
  }

  private pauseForRunLimit(
    cb: AgentCallbacks,
    reason: "rounds" | "tool calls",
    limit: number,
    current: number,
    startedAt: number,
  ): void {
    const planNote = this.hasPlanInFlight()
      ? "The current plan still has unfinished items, so send \"continue\" and I will resume from the saved plan."
      : "Send \"continue\" and I will resume from the saved context.";
    const content =
      `Paused after a long run (${current}/${limit} ${reason}). ` +
      `${planNote}`;
    this.history.push({ role: "assistant", content, durationMs: Date.now() - startedAt });
    cb.onText(content);
  }

  /** Switch the project working directory (rebuilds the system prompt). */
  setCwd(cwd: string): void {
    this.cwd = cwd;
    this.resetSystem();
    this.contextTokens = estimateTokens(this.history);
    this.lastUsage = null;
  }

  getCwd(): string {
    return this.cwd;
  }

  setProjectMemory(memory: string): void {
    if (memory === this.projectMemory) return;
    this.projectMemory = memory;
    this.resetSystem();
    // Keep the last exact API usage as the context proxy — the memory section
    // is modest and the next turn re-measures it precisely. Without this, the
    // post-turn memory sync would downgrade the "real tokens" readout to an
    // estimate after every single turn.
    if (this.lastUsage === null) this.contextTokens = estimateTokens(this.history);
  }

  /** Load a saved conversation (system message is regenerated). */
  loadHistory(messages: ChatMessage[]): void {
    this.history = messages.filter((m) => m.role !== "system");
    this.resetSystem();
    this.contextTokens = estimateTokens(this.history);
    this.lastUsage = null;
  }

  /** Export the conversation without the system message, for persistence. */
  exportHistory(): ChatMessage[] {
    return this.history.filter((m) => m.role !== "system");
  }

  /**
   * Compact the conversation: summarize everything so far into a single note
   * and replace the history with it, freeing the context window. Like Claude
   * Code's auto-compact. Uses the chat model (large context) to summarize.
   * Returns the summary text (or null if there was nothing to compress).
   */
  async compress(
    signal: AbortSignal,
    onText?: (delta: string) => void,
  ): Promise<string | null> {
    const convo = this.history.filter((m) => m.role !== "system");
    if (convo.length < 2) return null;

    const req: ChatMessage[] = [
      {
        role: "system",
        content:
          "You compress a software-engineering conversation so the assistant can continue with full context but fewer tokens. " +
          "Write a dense summary covering: the user's goals/requests, key decisions and constraints, files created or edited (with paths and what changed), commands run and their outcomes, and any unfinished next steps. " +
          "Use compact bullet points. Do not omit anything the assistant would need to keep working.",
      },
      ...convo,
      { role: "user", content: "Produce the summary now." },
    ];

    let summary = "";
    for await (const ev of this.client.stream(this.config.chatModel, req, undefined, signal)) {
      if (ev.type === "text") {
        summary += ev.delta;
        onText?.(ev.delta);
      }
    }
    if (signal.aborted || !summary.trim()) return null;

    this.history = this.history.filter((m) => m.role === "system");
    this.history.push({
      role: "assistant",
      content: `[Earlier conversation auto-compacted to save context]\n\n${summary.trim()}`,
    });
    this.contextTokens = estimateTokens(this.history);
    return summary.trim();
  }

  private resetSystem(): void {
    const system = buildSystemPrompt(
      this.mode,
      this.cwd,
      this.projectMemory,
      formatPlanForPrompt(this.plan),
      this.config.outputStyle,
    );
    if (this.history[0]?.role === "system") {
      this.history[0] = { role: "system", content: system };
    } else {
      this.history.unshift({ role: "system", content: system });
    }
  }

  /** Run one user turn to completion (may involve several tool round-trips). */
  async run(
    userInput: string,
    cb: AgentCallbacks,
    signal: AbortSignal,
    attachments: ImageAttachment[] = [],
  ): Promise<void> {
    const startedAt = Date.now();
    this.history.push({
      role: "user",
      content: userInput,
      ...(attachments.length ? { attachments } : {}),
    });
    const tools = responseToolSchemasFor(this.mode);
    const ctx: ToolContext = {
      cwd: this.cwd,
      signal,
      updatePlan: (steps) => {
        this.plan = normalizePlan(steps);
        this.resetSystem();
        cb.onPlan?.(this.plan);
      },
      checkpointFile: (absolutePath) => cb.onCheckpointFile?.(absolutePath),
      runSubagent: (prompt) => this.runSubagent(prompt, signal),
    };
    let totalToolCalls = 0;

    for (let step = 0; ; step++) {
      if (signal.aborted) return;
      const maxSteps = this.stepLimit();
      if (step >= maxSteps) {
        this.pauseForRunLimit(cb, "rounds", maxSteps, step, startedAt);
        return;
      }

      let text = "";
      const toolCallsAcc = new Map<number, ToolCall>();

      for await (const ev of this.client.stream(
        this.getModel(),
        this.history,
        tools,
        signal,
        {
          useResponsesApi: true,
          enableWebSearch: true,
          reasoningEffort: this.getReasoningEffort(),
        },
      )) {
        if (signal.aborted) return;
        switch (ev.type) {
          case "text":
            text += ev.delta;
            cb.onText(ev.delta);
            break;
          case "reasoning":
            cb.onReasoning?.(ev.delta);
            break;
          case "server_tool_start":
            cb.onServerToolStart?.(ev.id, ev.name, ev.summary);
            break;
          case "server_tool_done":
            cb.onServerToolResult?.(
              ev.id,
              ev.name,
              ev.summary ?? `${ev.name} complete`,
              ev.isError ?? false,
            );
            break;
          case "tool_call_start":
            toolCallsAcc.set(ev.index, {
              id: ev.id,
              name: ev.name,
              arguments: "",
            });
            break;
          case "tool_call_delta": {
            const tc = toolCallsAcc.get(ev.index);
            if (tc) tc.arguments += ev.argsDelta;
            break;
          }
          case "done":
            if (ev.usage) {
              // Context that carries to the next request = prompt + completion
              // CONTENT. total_tokens also includes reasoning_tokens, which are
              // billed but NOT re-sent, so using total would overcount the
              // window and trigger auto-compact far too early.
              this.contextTokens = ev.usage.promptTokens + ev.usage.completionTokens;
              this.lastUsage = ev.usage;
              cb.onUsage?.(ev.usage);
            }
            break;
        }
      }

      const toolCalls = [...toolCallsAcc.values()];
      this.history.push({
        role: "assistant",
        content: text,
        ...(!toolCalls.length && text.trim()
          ? { durationMs: Date.now() - startedAt }
          : {}),
        ...(toolCalls.length ? { toolCalls } : {}),
      });

      if (!toolCalls.length) return; // turn complete

      totalToolCalls += toolCalls.length;
      const maxToolCalls = this.toolCallLimit();
      if (totalToolCalls > maxToolCalls) {
        this.pauseForRunLimit(cb, "tool calls", maxToolCalls, totalToolCalls, startedAt);
        return;
      }

      // Execute each requested tool call in order.
      for (const call of toolCalls) {
        if (signal.aborted) return;
        const result = await this.executeToolCall(call, ctx, cb);
        this.history.push({
          role: "tool",
          content: result,
          toolCallId: call.id,
          name: call.name,
        });
      }
    }
  }

  private async executeToolCall(
    call: ToolCall,
    ctx: ToolContext,
    cb: AgentCallbacks,
  ): Promise<string> {
    const tool = getTool(call.name);
    if (!tool) {
      cb.onToolStart(call.id, call.name, call.arguments);
      const msg = `Unknown tool: ${call.name}`;
      cb.onToolResult(call.id, call.name, msg, true);
      return msg;
    }

    // Parse + validate arguments.
    let args: unknown;
    try {
      args = call.arguments.trim() ? JSON.parse(call.arguments) : {};
    } catch {
      cb.onToolStart(call.id, call.name, call.arguments);
      const msg = `Error: could not parse arguments as JSON: ${call.arguments}`;
      cb.onToolResult(call.id, call.name, msg, true);
      return msg;
    }

    const parsed = tool.schema.safeParse(args);
    if (!parsed.success) {
      cb.onToolStart(call.id, call.name, args);
      const msg = `Error: invalid arguments: ${parsed.error.message}`;
      cb.onToolResult(call.id, call.name, msg, true);
      return msg;
    }

    // Compute the preview once: used both for the approval prompt and the
    // transcript card (so diffs show even when auto-approved).
    const preview: ApprovalPreview = tool.preview
      ? await tool.preview(parsed.data, ctx)
      : { kind: "none" };
    cb.onToolStart(call.id, call.name, parsed.data, preview);

    const preHook = await runHooks("PreToolUse", ctx.cwd, {
      toolName: tool.name,
      args: parsed.data,
    });
    if (preHook.blocked) {
      const msg = `Blocked by PreToolUse hook.\n${preHook.output}`;
      cb.onToolResult(call.id, call.name, msg, true);
      return msg;
    }

    // Approval gate.
    if (this.gate.needsApproval(tool, preview)) {
      const decision = await cb.requestApproval(tool.name, preview);
      if (decision === "no") {
        const msg = "User declined this action.";
        cb.onToolResult(call.id, call.name, msg, true);
        return msg;
      }
      if (decision === "always") this.gate.allowAlways(tool, preview);
    }

    try {
      const res = await tool.run(parsed.data, ctx);
      const postHook = await runHooks("PostToolUse", ctx.cwd, {
        toolName: tool.name,
        args: parsed.data,
        status: res.isError ? "error" : "ok",
      });
      const output = postHook.output
        ? `${res.output}\n\n[PostToolUse hooks]\n${postHook.output}`
        : res.output;
      cb.onToolResult(
        call.id,
        call.name,
        res.summary ?? res.output.split("\n")[0],
        res.isError ?? false,
      );
      return output;
    } catch (err) {
      const msg = `Tool ${call.name} threw: ${(err as Error).message}`;
      cb.onToolResult(call.id, call.name, msg, true);
      return msg;
    }
  }

  private async runSubagent(prompt: string, signal: AbortSignal): Promise<string> {
    if (this.subagentDepth >= 1) return "Subagent nesting limit reached.";

    const child = new Agent(
      this.client,
      this.config,
      this.gate,
      this.cwd,
      "build",
      this.subagentDepth + 1,
    );
    child.setProjectMemory(this.projectMemory);

    let answer = "";
    const cb: AgentCallbacks = {
      onText: (delta) => {
        answer += delta;
      },
      onReasoning: () => {},
      onToolStart: () => {},
      onToolResult: () => {},
      onServerToolStart: () => {},
      onServerToolResult: () => {},
      requestApproval: async () => "no",
      onUsage: () => {},
      onPlan: () => {},
    };
    await child.run(prompt, cb, signal);
    return answer.trim();
  }
}
