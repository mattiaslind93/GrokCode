import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import type { Config } from "../config.js";
import type { ChatMessage, StreamEvent, TokenUsage } from "./types.js";

type UsagePayload = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
  cost_in_usd_ticks?: number;
  prompt_tokens_details?: { cached_tokens?: number };
  completion_tokens_details?: { reasoning_tokens?: number };
};

/**
 * Thin wrapper over the OpenAI SDK pointed at xAI's OpenAI-compatible endpoint.
 * Exposes a single streaming generator that normalizes deltas into StreamEvents.
 */
export class GrokClient {
  private openai: OpenAI;

  constructor(private config: Config) {
    this.openai = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseUrl,
    });
  }

  private normalizeUsage(usage: UsagePayload): TokenUsage {
    const promptTokens = usage.prompt_tokens ?? usage.input_tokens ?? 0;
    const completionTokens = usage.completion_tokens ?? usage.output_tokens ?? 0;
    const totalTokens = usage.total_tokens ?? promptTokens + completionTokens;
    return {
      promptTokens,
      completionTokens,
      totalTokens,
      reasoningTokens: usage.completion_tokens_details?.reasoning_tokens,
      cachedTokens: usage.prompt_tokens_details?.cached_tokens,
      costInUsdTicks: usage.cost_in_usd_ticks,
    };
  }

  /** Convert our internal message shape to the wire format. */
  private toWire(messages: ChatMessage[]): ChatCompletionMessageParam[] {
    return messages.map((m): ChatCompletionMessageParam => {
      if (m.role === "assistant") {
        return {
          role: "assistant",
          content: m.content || null,
          ...(m.toolCalls && m.toolCalls.length
            ? {
                tool_calls: m.toolCalls.map((tc) => ({
                  id: tc.id,
                  type: "function" as const,
                  function: { name: tc.name, arguments: tc.arguments },
                })),
              }
            : {}),
        };
      }
      if (m.role === "tool") {
        return {
          role: "tool",
          content: m.content,
          tool_call_id: m.toolCallId ?? "",
        };
      }
      if (m.role === "system") {
        return { role: "system", content: m.content };
      }
      return { role: "user", content: m.content };
    });
  }

  /**
   * Stream a completion. Yields text/reasoning deltas and incremental tool
   * calls. `tools` is omitted entirely in chat mode.
   */
  async *stream(
    model: string,
    messages: ChatMessage[],
    tools: ChatCompletionTool[] | undefined,
    signal?: AbortSignal,
  ): AsyncGenerator<StreamEvent> {
    const stream = await this.openai.chat.completions.create(
      {
        model,
        messages: this.toWire(messages),
        stream: true,
        stream_options: { include_usage: true },
        ...(tools && tools.length ? { tools, tool_choice: "auto" } : {}),
      },
      { signal },
    );

    // Track which tool-call indices we've already announced so we can emit a
    // single tool_call_start per call.
    const started = new Set<number>();
    let usageEmitted = false;

    for await (const chunk of stream) {
      const choice = chunk.choices[0];
      if (choice) {
        const delta = choice.delta as {
          content?: string | null;
          reasoning_content?: string | null;
          tool_calls?: Array<{
            index: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };

        if (delta.reasoning_content) {
          yield { type: "reasoning", delta: delta.reasoning_content };
        }
        if (delta.content) {
          yield { type: "text", delta: delta.content };
        }
        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            if (!started.has(tc.index) && tc.id) {
              started.add(tc.index);
              yield {
                type: "tool_call_start",
                index: tc.index,
                id: tc.id,
                name: tc.function?.name ?? "",
              };
            }
            if (tc.function?.arguments) {
              yield {
                type: "tool_call_delta",
                index: tc.index,
                argsDelta: tc.function.arguments,
              };
            }
          }
        }
        if (choice.finish_reason) {
          if (chunk.usage) usageEmitted = true;
          yield {
            type: "done",
            finishReason: choice.finish_reason,
            usage: chunk.usage ? this.normalizeUsage(chunk.usage as UsagePayload) : undefined,
          };
        }
      } else if (chunk.usage && !usageEmitted) {
        // Final usage-only chunk (when include_usage is set) — emit once.
        usageEmitted = true;
        yield {
          type: "done",
          finishReason: null,
          usage: this.normalizeUsage(chunk.usage as UsagePayload),
        };
      }
    }
  }
}
