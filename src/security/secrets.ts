import type { ChatMessage } from "../api/types.js";
import type { PlanStep } from "../agent/plan.js";

const REDACTED = "[REDACTED]";

const SECRET_NAME =
  "(?:api[_-]?key|apikey|token|secret|password|passwd|pwd|private[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|xai_api_key|openai_api_key|anthropic_api_key|github_token|npm_token|database_url|db_url)";

const LINE_SECRET_RE = new RegExp(
  `^(\\s*(?:export\\s+)?${SECRET_NAME}\\s*=\\s*).+$`,
  "i",
);
const JSON_SECRET_RE = new RegExp(
  `(["']?${SECRET_NAME}["']?\\s*:\\s*)(["']).*?\\2`,
  "gi",
);
const INLINE_SECRET_RE = new RegExp(
  `\\b(${SECRET_NAME}\\s*(?:=|:)\\s*)([^\\s'",}]+)`,
  "gi",
);

export function scrubSecrets(text: string): string {
  if (!text) return text;

  let out = text
    .replace(
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
      "[REDACTED PRIVATE KEY]",
    )
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, REDACTED)
    .replace(/\bxai-[A-Za-z0-9_-]{16,}\b/g, REDACTED)
    .replace(/\bsk-ant-[A-Za-z0-9_-]{16,}\b/g, REDACTED)
    .replace(/\bgh[pousr]_[A-Za-z0-9_]{24,}\b/g, REDACTED)
    .replace(/\bglpat-[A-Za-z0-9_-]{20,}\b/g, REDACTED)
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g, REDACTED)
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, "[REDACTED AWS_ACCESS_KEY_ID]")
    .replace(
      /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
      "[REDACTED JWT]",
    )
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi, `$1 ${REDACTED}`)
    .replace(/(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, `$1${REDACTED}@`);

  out = out
    .split("\n")
    .map((line) =>
      line
        .replace(LINE_SECRET_RE, `$1${REDACTED}`)
        .replace(JSON_SECRET_RE, (_match, prefix: string, quote: string) => `${prefix}${quote}${REDACTED}${quote}`)
        .replace(INLINE_SECRET_RE, `$1${REDACTED}`),
    )
    .join("\n");

  return out;
}

export function scrubChatMessage(message: ChatMessage): ChatMessage {
  return {
    ...message,
    content: scrubSecrets(message.content),
    attachments: message.attachments?.map((attachment) => ({
      ...attachment,
      name: scrubSecrets(attachment.name),
    })),
    toolCalls: message.toolCalls?.map((call) => ({
      ...call,
      arguments: scrubSecrets(call.arguments),
    })),
  };
}

export function scrubPlan(plan: PlanStep[] | undefined): PlanStep[] | undefined {
  return plan?.map((step) => ({ ...step, text: scrubSecrets(step.text) }));
}
