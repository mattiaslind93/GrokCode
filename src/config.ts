import { homedir } from "node:os";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import dotenv from "dotenv";

// xAI is OpenAI-compatible. Base URL is stable; model IDs rotate, so they're
// configurable via env / config file.
export const XAI_BASE_URL = "https://api.x.ai/v1";

// Verified against this account's `GET /models` (June 2026):
//   grok-build-0.1  → Grok Build, the coding/agentic model (256k ctx)
//   grok-4.3        → recommended general model for chat (1M ctx)
// Legacy IDs (grok-code-fast-1, grok-4) still resolve but aren't current.
export const DEFAULT_BUILD_MODEL = "grok-build-0.1";
export const DEFAULT_CHAT_MODEL = "grok-4.3";

/** Context window (in tokens) for a given model id. */
export function contextWindowFor(model: string): number {
  if (model.includes("build")) return 256_000; // grok-build-0.1
  if (/grok-(4|3)/.test(model)) return 1_000_000; // grok-4.x / grok-3 family
  return 256_000;
}

export interface Config {
  apiKey: string;
  baseUrl: string;
  buildModel: string;
  chatModel: string;
  /** Start in chat mode instead of build/agent mode. */
  startInChat: boolean;
  /** Auto-approve all tool calls (set via --yolo or /approve). */
  autoApprove: boolean;
}

interface FileConfig {
  apiKey?: string;
  baseUrl?: string;
  buildModel?: string;
  chatModel?: string;
}

function loadDotenvFiles(): void {
  // Load .env from the cwd, then fall back to the BotTrader groq.env that
  // already holds the user's XAI_API_KEY. Existing process env wins.
  dotenv.config({ override: false });
  const fallbacks = [
    join(process.cwd(), ".env"),
    join(homedir(), "Documents", "GItHub", "BotTrader5", "BotTrader", "groq.env"),
  ];
  for (const path of fallbacks) {
    if (existsSync(path)) dotenv.config({ path, override: false });
  }
}

function loadFileConfig(): FileConfig {
  const path = join(homedir(), ".grokcode", "config.json");
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as FileConfig;
  } catch {
    return {};
  }
}

export interface CliFlags {
  chat?: boolean;
  yolo?: boolean;
  model?: string;
}

export function loadConfig(flags: CliFlags = {}): Config {
  loadDotenvFiles();
  const file = loadFileConfig();

  const apiKey = process.env.XAI_API_KEY ?? file.apiKey ?? "";

  return {
    apiKey,
    baseUrl: process.env.GROKCODE_BASE_URL ?? file.baseUrl ?? XAI_BASE_URL,
    buildModel:
      flags.model ??
      process.env.GROKCODE_BUILD_MODEL ??
      file.buildModel ??
      DEFAULT_BUILD_MODEL,
    chatModel:
      process.env.GROKCODE_CHAT_MODEL ?? file.chatModel ?? DEFAULT_CHAT_MODEL,
    startInChat: flags.chat ?? false,
    autoApprove: flags.yolo ?? false,
  };
}
