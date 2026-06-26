import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import type { FunctionTool, ResponseInput } from "openai/resources/responses/responses";
import {
  reasoningCapabilityFor,
  type Config,
  type ReasoningEffort,
} from "../config.js";
import type { ChatMessage, ImageAttachment, StreamEvent, TokenUsage } from "./types.js";
import { addUsage } from "../usage.js";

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

type ResponseUsagePayload = {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  cost_in_usd_ticks?: number;
  input_tokens_details?: { cached_tokens?: number };
  output_tokens_details?: { reasoning_tokens?: number };
};

export interface StreamOptions {
  reasoningEffort?: ReasoningEffort;
  enableWebSearch?: boolean;
  useResponsesApi?: boolean;
}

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

  updateConfig(config: Config): void {
    this.config = config;
    this.openai = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseUrl,
    });
  }

  private normalizeUsage(usage: UsagePayload): TokenUsage {
    const promptTokens = usage.prompt_tokens ?? usage.input_tokens ?? 0;
    const completionTokens = usage.completion_tokens ?? usage.output_tokens ?? 0;
    const totalTokens = usage.total_tokens ?? promptTokens + completionTokens;
    const u: TokenUsage = {
      promptTokens,
      completionTokens,
      totalTokens,
      reasoningTokens: usage.completion_tokens_details?.reasoning_tokens,
      cachedTokens: usage.prompt_tokens_details?.cached_tokens,
      costInUsdTicks: usage.cost_in_usd_ticks,
    };
    addUsage(totalTokens, usage.cost_in_usd_ticks ?? 0); // cumulative account usage
    return u;
  }

  private normalizeResponseUsage(usage: ResponseUsagePayload): TokenUsage {
    const promptTokens = usage.input_tokens ?? 0;
    const completionTokens = usage.output_tokens ?? 0;
    const totalTokens = usage.total_tokens ?? promptTokens + completionTokens;
    const u: TokenUsage = {
      promptTokens,
      completionTokens,
      totalTokens,
      reasoningTokens: usage.output_tokens_details?.reasoning_tokens,
      cachedTokens: usage.input_tokens_details?.cached_tokens,
      costInUsdTicks: usage.cost_in_usd_ticks,
    };
    addUsage(totalTokens, usage.cost_in_usd_ticks ?? 0); // cumulative account usage
    return u;
  }

  /** Convert our internal message shape to the wire format. */
  private toWire(messages: ChatMessage[]): ChatCompletionMessageParam[] {
    const textOnlyContent = (m: ChatMessage) => {
      if (!m.attachments?.length) return m.content;
      const names = m.attachments.map((a) => a.name).join(", ");
      const note = `[${m.attachments.length} image attachment${m.attachments.length === 1 ? "" : "s"}: ${names}]`;
      return [m.content, note].filter(Boolean).join("\n\n");
    };

    return messages.map((m): ChatCompletionMessageParam => {
      if (m.role === "assistant") {
        return {
          role: "assistant",
          content: textOnlyContent(m) || null,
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
          content: textOnlyContent(m),
          tool_call_id: m.toolCallId ?? "",
        };
      }
      if (m.role === "system") {
        return { role: "system", content: textOnlyContent(m) };
      }
      return { role: "user", content: textOnlyContent(m) };
    });
  }

  private responsesUserContent(message: ChatMessage) {
    const attachments = message.attachments ?? [];
    if (!attachments.length) return message.content;

    const content: Array<Record<string, unknown>> = attachments.map((image: ImageAttachment) => ({
      type: "input_image",
      image_url: image.dataUrl,
      detail: "high",
    }));
    content.push({
      type: "input_text",
      text: message.content.trim() || "Please inspect the attached image(s).",
    });
    return content;
  }

  private toResponsesInput(messages: ChatMessage[]): ResponseInput {
    const input: ResponseInput = [];
    for (const m of messages) {
      if ((m.role === "system" || m.role === "user" || m.role === "assistant") && (m.content || m.attachments?.length)) {
        input.push({
          role: m.role,
          content: m.role === "user" ? this.responsesUserContent(m) : m.content,
        } as never);
      }
      if (m.role === "assistant" && m.toolCalls?.length) {
        for (const call of m.toolCalls) {
          input.push({
            type: "function_call",
            call_id: call.id,
            name: call.name,
            arguments: call.arguments,
          });
        }
      }
      if (m.role === "tool" && m.toolCallId) {
        input.push({
          type: "function_call_output",
          call_id: m.toolCallId,
          output: m.content,
        });
      }
    }
    return input;
  }

  private reasoningPayload(model: string, effort?: ReasoningEffort) {
    if (!effort) return undefined;
    const capability = reasoningCapabilityFor(model);
    if (capability === "none") return undefined;
    if (capability === "fixed" && effort === "none") return undefined;
    if (effort === "xhigh" && capability !== "multi-agent") return { effort: "high" };
    if (effort === "none" && capability === "multi-agent") return { effort: "low" };
    return { effort };
  }

  private async createResponsesStream(
    model: string,
    messages: ChatMessage[],
    tools: FunctionTool[] | undefined,
    options: StreamOptions,
    signal?: AbortSignal,
  ): Promise<AsyncIterable<any>> {
    const responseTools: any[] = [];
    if (options.enableWebSearch) responseTools.push({ type: "web_search" });
    if (tools?.length) responseTools.push(...tools);

    const reasoning = this.reasoningPayload(model, options.reasoningEffort);
    const body: Record<string, unknown> = {
      model,
      input: this.toResponsesInput(messages),
      stream: true,
      store: false,
      parallel_tool_calls: true,
      ...(responseTools.length ? { tools: responseTools } : {}),
      ...(reasoning ? { reasoning } : {}),
    };

    try {
      return (await this.openai.responses.create(body as never, { signal })) as unknown as AsyncIterable<any>;
    } catch (err) {
      if (reasoning && /reasoning/i.test((err as Error).message)) {
        delete body.reasoning;
        return (await this.openai.responses.create(body as never, { signal })) as unknown as AsyncIterable<any>;
      }
      throw err;
    }
  }

  /**
   * Stream a completion. Yields text/reasoning deltas and incremental tool
   * calls. `tools` is omitted entirely in chat mode.
   */
  async *stream(
    model: string,
    messages: ChatMessage[],
    tools: ChatCompletionTool[] | FunctionTool[] | undefined,
    signal?: AbortSignal,
    options: StreamOptions = {},
  ): AsyncGenerator<StreamEvent> {
    if (options.useResponsesApi ?? options.enableWebSearch ?? options.reasoningEffort) {
      yield* this.streamResponses(model, messages, tools as FunctionTool[] | undefined, signal, options);
      return;
    }

    const chatTools = tools as ChatCompletionTool[] | undefined;
    const stream = await this.openai.chat.completions.create(
      {
        model,
        messages: this.toWire(messages),
        stream: true,
        stream_options: { include_usage: true },
        ...(chatTools && chatTools.length ? { tools: chatTools, tool_choice: "auto" } : {}),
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

  private async *streamResponses(
    model: string,
    messages: ChatMessage[],
    tools: FunctionTool[] | undefined,
    signal: AbortSignal | undefined,
    options: StreamOptions,
  ): AsyncGenerator<StreamEvent> {
    const stream = await this.createResponsesStream(model, messages, tools, options, signal);
    const functionCalls = new Map<number, { id: string; name: string; arguments: string }>();
    const webSearches = new Set<string>();
    const completedWebSearches = new Set<string>();
    let usageEmitted = false;

    for await (const event of stream) {
      switch (event.type) {
        case "response.output_text.delta":
          if (event.delta) yield { type: "text", delta: event.delta };
          break;
        case "response.reasoning_summary_text.delta":
        case "response.reasoning_summary.delta":
        case "response.reasoning.delta":
          if (event.delta) yield { type: "reasoning", delta: event.delta };
          break;
        case "response.output_item.added": {
          const item = event.item;
          if (item?.type === "function_call") {
            const id = item.call_id ?? item.id ?? `call_${event.output_index}`;
            functionCalls.set(event.output_index, {
              id,
              name: item.name ?? "",
              arguments: item.arguments ?? "",
            });
          } else if (item?.type === "web_search_call") {
            const id = item.id ?? event.item_id ?? `web_${event.output_index}`;
            if (!webSearches.has(id)) {
              webSearches.add(id);
              yield {
                type: "server_tool_start",
                id,
                name: "web_search",
                summary: "Searching the web…",
              };
            }
          }
          break;
        }
        case "response.function_call_arguments.delta": {
          const call = functionCalls.get(event.output_index);
          if (call) call.arguments += event.delta ?? "";
          break;
        }
        case "response.function_call_arguments.done": {
          const call = functionCalls.get(event.output_index);
          if (call) call.arguments = event.arguments ?? call.arguments;
          break;
        }
        case "response.output_item.done": {
          const item = event.item;
          if (item?.type === "function_call") {
            const id = item.call_id ?? item.id ?? `call_${event.output_index}`;
            functionCalls.set(event.output_index, {
              id,
              name: item.name ?? functionCalls.get(event.output_index)?.name ?? "",
              arguments: item.arguments ?? functionCalls.get(event.output_index)?.arguments ?? "",
            });
          } else if (item?.type === "web_search_call") {
            const id = item.id ?? `web_${event.output_index}`;
            if (!webSearches.has(id)) {
              webSearches.add(id);
              yield {
                type: "server_tool_start",
                id,
                name: "web_search",
                summary: "Searching the web…",
              };
            }
            if (!completedWebSearches.has(id)) {
              completedWebSearches.add(id);
              yield {
                type: "server_tool_done",
                id,
                name: "web_search",
                summary: item.status === "failed" ? "Web search failed" : "Web search complete",
                isError: item.status === "failed",
              };
            }
          }
          break;
        }
        case "response.web_search_call.in_progress":
        case "response.web_search_call.searching": {
          const id = event.item_id ?? `web_${event.output_index}`;
          if (!webSearches.has(id)) {
            webSearches.add(id);
            yield {
              type: "server_tool_start",
              id,
              name: "web_search",
              summary: "Searching the web…",
            };
          }
          break;
        }
        case "response.web_search_call.completed": {
          const id = event.item_id ?? `web_${event.output_index}`;
          if (!completedWebSearches.has(id)) {
            completedWebSearches.add(id);
            yield {
              type: "server_tool_done",
              id,
              name: "web_search",
              summary: "Web search complete",
            };
          }
          break;
        }
        case "response.completed": {
          if (event.response?.usage) {
            usageEmitted = true;
            yield {
              type: "done",
              finishReason: event.response.status ?? "completed",
              usage: this.normalizeResponseUsage(event.response.usage),
            };
          } else {
            yield { type: "done", finishReason: event.response?.status ?? "completed" };
          }
          break;
        }
        case "response.failed":
        case "response.error": {
          const message = event.error?.message ?? event.response?.error?.message ?? "Response failed";
          throw new Error(message);
        }
      }
    }

    for (const [index, call] of functionCalls) {
      yield { type: "tool_call_start", index, id: call.id, name: call.name };
      if (call.arguments) yield { type: "tool_call_delta", index, argsDelta: call.arguments };
    }

    if (!usageEmitted) {
      yield { type: "done", finishReason: null };
    }
  }
}
