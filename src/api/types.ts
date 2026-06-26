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

export interface ImageAttachment {
  id: string;
  name: string;
  mimeType: "image/png" | "image/jpeg";
  dataUrl: string;
  size: number;
}

export interface ChatMessage {
  role: Role;
  content: string;
  /** Duration of the user turn that produced this assistant message. */
  durationMs?: number;
  /** User-supplied images, encoded as data URLs for xAI image understanding. */
  attachments?: ImageAttachment[];
  /** Present on assistant messages that requested tool calls. */
  toolCalls?: ToolCall[];
  /** Present on tool-result messages; ties the result back to a tool call. */
  toolCallId?: string;
  /** Present on tool-result messages, for display. */
  name?: string;
}

export type ServerToolName = "web_search" | "multi_agent";

/** Events yielded by the streaming chat generator. */
export type StreamEvent =
  | { type: "text"; delta: string }
  | { type: "reasoning"; delta: string }
  | { type: "server_tool_start"; id: string; name: ServerToolName; summary?: string }
  | { type: "server_tool_done"; id: string; name: ServerToolName; summary?: string; isError?: boolean }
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
