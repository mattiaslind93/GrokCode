// Message + streaming types shared across the agent.
// These mirror the OpenAI/xAI chat-completions wire format closely so we can
// hand them straight to the SDK.

export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON string of arguments as emitted by the model. */
  arguments: string;
}

export type Role = "system" | "user" | "assistant" | "tool";

export interface ChatMessage {
  role: Role;
  content: string;
  /** Present on assistant messages that requested tool calls. */
  toolCalls?: ToolCall[];
  /** Present on tool-result messages; ties the result back to a tool call. */
  toolCallId?: string;
  /** Present on tool-result messages, for display. */
  name?: string;
}

/** Events yielded by the streaming chat generator. */
export type StreamEvent =
  | { type: "text"; delta: string }
  | { type: "reasoning"; delta: string }
  | { type: "tool_call_start"; index: number; id: string; name: string }
  | { type: "tool_call_delta"; index: number; argsDelta: string }
  | { type: "done"; finishReason: string | null; usage?: TokenUsage };

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Reasoning/thinking tokens — billed as output but NOT kept in context. */
  reasoningTokens?: number;
  /** Cached input tokens (subset of promptTokens, billed cheaper). */
  cachedTokens?: number;
  costInUsdTicks?: number;
}
