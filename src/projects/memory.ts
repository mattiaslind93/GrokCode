import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { GrokClient } from "../api/client.js";
import type { ChatMessage } from "../api/types.js";
import type { Config } from "../config.js";
import type { Project, Session } from "./store.js";
import { scrubSecrets } from "../security/secrets.js";

const ROOT = join(homedir(), ".grokcode");
const MEMORY_DIR = join(ROOT, "project-memory");
const MAX_MEMORY_CHARS = 3_500;

export interface ProjectMemory {
  projectId: string;
  summary: string;
  updatedAt: number;
  sourceSessionId?: string;
  sourceSessionTitle?: string;
  messageCount: number;
}

function ensureDirs(): void {
  mkdirSync(MEMORY_DIR, { recursive: true });
}

function memoryPath(projectId: string): string {
  const safe = projectId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return join(MEMORY_DIR, `${safe}.json`);
}

export function getProjectMemory(projectId: string): ProjectMemory {
  ensureDirs();
  const path = memoryPath(projectId);
  if (!existsSync(path)) {
    return { projectId, summary: "", updatedAt: 0, messageCount: 0 };
  }

  try {
    const memory = JSON.parse(readFileSync(path, "utf8")) as ProjectMemory;
    return {
      projectId,
      summary: sanitizeMemory(memory.summary ?? ""),
      updatedAt: Number(memory.updatedAt) || 0,
      sourceSessionId: memory.sourceSessionId,
      sourceSessionTitle: memory.sourceSessionTitle,
      messageCount: Number(memory.messageCount) || 0,
    };
  } catch {
    return { projectId, summary: "", updatedAt: 0, messageCount: 0 };
  }
}

export function saveProjectMemory(memory: ProjectMemory): ProjectMemory {
  ensureDirs();
  const next = {
    ...memory,
    summary: sanitizeMemory(memory.summary),
    updatedAt: memory.updatedAt || Date.now(),
  };
  writeFileSync(memoryPath(memory.projectId), JSON.stringify(next, null, 2), "utf8");
  return next;
}

export function projectMemoryPromptSection(memory: ProjectMemory): string {
  const summary = sanitizeMemory(memory.summary);
  if (!summary) return "";
  return [
    "Hidden project memory shared by chats in this project:",
    summary,
    "",
    "Use this only as background for the current request. Do not mention project memory unless the user asks what you remember.",
  ].join("\n");
}

export async function refreshProjectMemory({
  client,
  config,
  project,
  session,
  signal,
}: {
  client: GrokClient;
  config: Config;
  project: Project;
  session: Session;
  signal?: AbortSignal;
}): Promise<ProjectMemory> {
  const existing = getProjectMemory(project.id);
  const transcript = compactTranscript(session.messages);
  if (!transcript) return existing;

  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You maintain hidden project memory for a desktop coding agent. " +
        "The memory is shared across chats for one software project. " +
        "Keep durable project context: goals, architecture, important files, decisions, constraints, user preferences, and open tasks. " +
        "Drop greetings, stale wording, implementation noise, huge logs, and one-off details. " +
        "Never include API keys, tokens, passwords, secrets, payment data, or unsupported guesses. " +
        "Return plain text only.",
    },
    {
      role: "user",
      content: [
        `Project: ${project.name}`,
        `Path: ${project.path}`,
        "",
        "Existing hidden project memory:",
        existing.summary || "None yet.",
        "",
        `Latest chat: ${session.title}`,
        "Recent transcript from this chat:",
        transcript,
        "",
        "Update the hidden project memory so future chats in this same project can continue with useful context. Prefer concise Swedish when natural. Keep it under 1800 characters.",
      ].join("\n"),
    },
  ];

  let summary = "";
  for await (const ev of client.stream(config.chatModel, messages, undefined, signal)) {
    if (ev.type === "text") summary += ev.delta;
  }

  const cleaned = sanitizeMemory(summary);
  if (!cleaned) return existing;

  return saveProjectMemory({
    projectId: project.id,
    summary: cleaned,
    updatedAt: Date.now(),
    sourceSessionId: session.id,
    sourceSessionTitle: session.title,
    messageCount: session.messages.length,
  });
}

function compactTranscript(messages: ChatMessage[]): string {
  const lines: string[] = [];
  let chars = 0;

  for (const message of messages.filter((m) => m.role !== "system").slice(-28)) {
    const text = messageTextForMemory(message);
    if (!text) continue;
    const line = `${roleLabel(message)}: ${truncate(text, 1_200)}`;
    if (chars + line.length > 24_000) break;
    lines.push(line);
    chars += line.length;
  }

  return lines.join("\n\n");
}

function messageTextForMemory(message: ChatMessage): string {
  const text = message.content.trim();
  const attachments = message.attachments?.length
    ? `[${message.attachments.length} image attachment${message.attachments.length === 1 ? "" : "s"}: ${message.attachments
        .map((a) => a.name)
        .join(", ")}]`
    : "";
  if (message.role === "tool") {
    const first = text.split("\n").find((line) => line.trim()) ?? "";
    return first ? `${message.name ?? "tool"} -> ${first}` : "";
  }
  return [text, attachments].filter(Boolean).join("\n");
}

function roleLabel(message: ChatMessage): string {
  if (message.role === "user") return "User";
  if (message.role === "assistant") return "Assistant";
  if (message.role === "tool") return "Tool";
  return "System";
}

function sanitizeMemory(text: string): string {
  const cleaned = scrubSecrets(text)
    .replace(/```(?:text|markdown)?/gi, "")
    .replace(/```/g, "")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => !looksSensitive(line))
    .join("\n")
    .trim();
  return truncate(cleaned, MAX_MEMORY_CHARS);
}

function looksSensitive(text: string): boolean {
  const lower = text.toLowerCase();
  const sensitive = [
    "api key",
    "apikey",
    "password",
    "losenord",
    "token:",
    "secret",
    "nyckel",
    "xai-",
    "sk-",
  ];
  return sensitive.some((term) => lower.includes(term));
}

function truncate(text: string, limit: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;
  return `${trimmed.slice(0, limit).trim()}...`;
}
