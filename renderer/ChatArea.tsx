import React, { useEffect, useRef, useState } from "react";
import type {
  ContextInfo,
  ImageAttachment,
  Mode,
  OutputStyle,
  ProjectMemoryInfo,
  ReasoningCapability,
  ReasoningEffort,
  SlashCommand,
  TranscriptItem,
} from "./types.js";
import { DiffView } from "./DiffView.js";
import { Markdown } from "./Markdown.js";

interface Props {
  projectName: string;
  chatTitle: string;
  mode: Mode;
  model: string;
  outputStyle: OutputStyle;
  reasoning: ReasoningEffort;
  reasoningCapability: ReasoningCapability;
  webSearchEnabled: boolean;
  items: TranscriptItem[];
  streamingText: string;
  activeDurationMs?: number;
  thinking: boolean;
  busy: boolean;
  context: ContextInfo;
  compacting: boolean;
  queuedCount: number;
  projectMemory: ProjectMemoryInfo | null;
  memoryStatus: "empty" | "synced" | "updating" | "error";
  onSend: (text: string, attachments?: ImageAttachment[]) => void;
  onCancel: () => void;
  onSetMode: (m: Mode) => void;
  onSetModel: (id: string) => void;
  onSetOutputStyle: (style: OutputStyle) => void;
  onSetReasoning: (effort: ReasoningEffort) => void;
  onCopyTranscript: () => void;
  onCompress: () => void;
  onRewindCheckpoint: (checkpointId: string) => void;
}

const reasoningOptions: Array<{ value: ReasoningEffort; label: string }> = [
  { value: "none", label: "None" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "X-High" },
];

const buildModelOptions = [
  { value: "grok-build-0.1", label: "grok-build-0.1" },
  { value: "grok-4.3", label: "grok-4.3" },
  { value: "grok-code-fast-1", label: "grok-code-fast-1" },
];

const chatModelOptions = [
  { value: "grok-4.3", label: "grok-4.3" },
  { value: "grok-build-0.1", label: "grok-build-0.1" },
  { value: "grok-4", label: "grok-4" },
];

const MAX_IMAGE_ATTACHMENTS = 8;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg"]);

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function readImageAttachment(file: File): Promise<ImageAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      if (!dataUrl.startsWith(`data:${file.type};base64,`)) {
        reject(new Error(`${file.name} is not a valid image.`));
        return;
      }
      resolve({
        id: `img_${Date.now()}_${Math.random().toString(36).slice(2)}`,
        name: file.name || "image",
        mimeType: file.type as ImageAttachment["mimeType"],
        dataUrl,
        size: file.size,
      });
    };
    reader.readAsDataURL(file);
  });
}

function fmtTokens(n: number): string {
  if (n >= 1000) return (n / 1000).toFixed(n >= 100000 ? 0 : 1) + "k";
  return String(n);
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const sec = total % 60;
  const min = Math.floor(total / 60) % 60;
  const hr = Math.floor(total / 3600);
  if (hr > 0) return `${hr}h ${min}m`;
  if (min > 0) return `${min}m ${sec.toString().padStart(2, "0")}s`;
  return `${sec}s`;
}

function MessageTimer({
  durationMs,
  active = false,
}: {
  durationMs?: number;
  active?: boolean;
}) {
  if (durationMs === undefined) return null;
  return (
    <span className={`msg-timer ${active ? "active" : ""}`} title={active ? "Elapsed time" : "Completed in"}>
      {formatDuration(durationMs)}
    </span>
  );
}

type ReasoningItem = Extract<TranscriptItem, { kind: "reasoning" }>;
type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;
type ActivityItem = ReasoningItem | ToolItem;
type RenderNode =
  | { kind: "item"; item: TranscriptItem }
  | { kind: "activity"; id: string; items: ActivityItem[] };
type ActivityIconType = "reasoning" | "web" | "agent" | "search" | "file" | "terminal" | "edit" | "tool";
type ComposerMenu =
  | { kind: "files"; query: string; start: number; end: number }
  | { kind: "commands"; query: string; start: number; end: number }
  | null;

function isActivityItem(item: TranscriptItem): item is ActivityItem {
  return item.kind === "reasoning" || item.kind === "tool";
}

function groupTranscriptItems(items: TranscriptItem[]): RenderNode[] {
  const nodes: RenderNode[] = [];
  let activity: ActivityItem[] = [];

  const flush = () => {
    if (!activity.length) return;
    nodes.push({ kind: "activity", id: `activity-${activity[0].id}`, items: activity });
    activity = [];
  };

  for (const item of items) {
    if (isActivityItem(item)) {
      activity.push(item);
      continue;
    }
    flush();
    nodes.push({ kind: "item", item });
  }

  flush();
  return nodes;
}

function toolArg(item: ToolItem): string {
  return (
    (item.preview?.path && item.preview.kind === "diff" ? item.preview.path : "") ||
    (item.preview?.command ?? "")
  );
}

function toolMeta(name: string): { label: string; icon: ActivityIconType } {
  const normalized = name.toLowerCase();
  if (normalized.includes("web")) return { label: "Web", icon: "web" };
  if (normalized.includes("multi_agent") || normalized.includes("agent")) {
    return { label: "Agents", icon: "agent" };
  }
  if (
    normalized.includes("grep") ||
    normalized.includes("search") ||
    normalized.includes("glob") ||
    normalized.includes("find")
  ) {
    return { label: "Search", icon: "search" };
  }
  if (
    normalized.includes("read") ||
    normalized.includes("file") ||
    normalized.includes("list") ||
    normalized.includes("dir")
  ) {
    return { label: "Files", icon: "file" };
  }
  if (
    normalized.includes("bash") ||
    normalized.includes("shell") ||
    normalized.includes("terminal") ||
    normalized.includes("exec")
  ) {
    return { label: "Shell", icon: "terminal" };
  }
  if (
    normalized.includes("edit") ||
    normalized.includes("write") ||
    normalized.includes("patch") ||
    normalized.includes("apply")
  ) {
    return { label: "Edits", icon: "edit" };
  }
  return { label: name.replace(/_/g, " "), icon: "tool" };
}

function ActivityIcon({ type }: { type: ActivityIconType }) {
  if (type === "web") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" />
        <path d="M3.5 12h17M12 3.5c2.3 2.4 3.5 5.2 3.5 8.5S14.3 18.1 12 20.5M12 3.5C9.7 5.9 8.5 8.7 8.5 12s1.2 6.1 3.5 8.5" />
      </svg>
    );
  }
  if (type === "agent") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="8" cy="8" r="3" />
        <circle cx="16" cy="8" r="3" />
        <path d="M4.5 19c.7-2.7 2-4 3.5-4s2.8 1.3 3.5 4M12.5 19c.7-2.7 2-4 3.5-4s2.8 1.3 3.5 4" />
      </svg>
    );
  }
  if (type === "search") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="10.8" cy="10.8" r="6.3" />
        <path d="m16 16 4.5 4.5" />
      </svg>
    );
  }
  if (type === "file") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M7 3.5h7l4 4V20.5H7z" />
        <path d="M14 3.5V8h4M9.5 12h5M9.5 15.5h5" />
      </svg>
    );
  }
  if (type === "terminal") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 5.5h16v13H4z" />
        <path d="m7 10 2.5 2L7 14M12 14h5" />
      </svg>
    );
  }
  if (type === "edit") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 19h4l10-10-4-4L5 15zM13.5 6.5l4 4" />
      </svg>
    );
  }
  if (type === "reasoning") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M8.5 17.5h7M9 21h6M7.5 13.5a6 6 0 1 1 9 0c-1 .8-1.4 1.7-1.5 2.5H9c-.1-.8-.5-1.7-1.5-2.5Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3.5 19.5 8v8L12 20.5 4.5 16V8zM12 12l7.5-4M12 12v8.5M12 12 4.5 8" />
    </svg>
  );
}

function Ring({ ratio, color, title }: { ratio: number; color: string; title: string }) {
  const size = 22;
  const stroke = 3;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const clamped = Math.min(1, Math.max(0, ratio || 0));
  const off = circ * (1 - clamped);
  const c = size / 2;
  return (
    <svg className="ctx-ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <title>{title}</title>
      <circle cx={c} cy={c} r={r} fill="none" stroke="var(--bg-elev3)" strokeWidth={stroke} />
      <circle
        cx={c}
        cy={c}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeDasharray={circ}
        strokeDashoffset={off}
        strokeLinecap="round"
        transform={`rotate(-90 ${c} ${c})`}
      />
    </svg>
  );
}

function ContextMeter({
  context,
  compacting,
  busy,
  onCompress,
}: {
  context: ContextInfo;
  compacting: boolean;
  busy: boolean;
  onCompress: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ctxPct = Math.round(Math.min(1, Math.max(0, context.ratio)) * 100);
  const left = Math.max(0, context.remaining ?? context.window - context.tokens);
  const lu = context.lastUsage;
  const last = lu
    ? ` · last: ${lu.promptTokens.toLocaleString()} in + ${lu.completionTokens.toLocaleString()} out` +
      (lu.reasoningTokens ? ` (+${lu.reasoningTokens.toLocaleString()} reasoning)` : "")
    : "";
  const ctxTitle = `Chat context: ${ctxPct}% used · ${context.tokens.toLocaleString()}/${context.window.toLocaleString()} tokens · ${left.toLocaleString()} left${last}`;

  const acctCost = context.accountCostUsd ?? 0;
  const acctBudget = context.accountBudgetUsd ?? 0;
  const acctTokens = context.accountTokens ?? 0;
  const acctPct = Math.round(Math.min(1, Math.max(0, context.accountRatio ?? 0)) * 100);
  const acctTitle =
    acctBudget > 0
      ? `Account usage: $${acctCost.toFixed(4)} of $${acctBudget.toFixed(2)} credit budget (${acctPct}%) · ${acctTokens.toLocaleString()} tokens. ` +
        `Local estimate — xAI has no balance API. Set GROKCODE_CREDIT_USD to your credit amount.`
      : "Account usage";

  return (
    <div className="ctx-meter">
      <button
        type="button"
        className="ctx-popover-trigger"
        onClick={() => setOpen((value) => !value)}
        title="Usage details"
      >
        <Ring ratio={context.ratio} color="var(--accent)" title={ctxTitle} />
        <Ring ratio={context.accountRatio ?? 0} color="#ffffff" title={acctTitle} />
      </button>
      {open && (
        <div className="ctx-popover">
          <div className="ctx-pop-row">
            <span>Context</span>
            <b>{ctxPct}%</b>
          </div>
          <div className="ctx-pop-row">
            <span>Used</span>
            <b>{context.tokens.toLocaleString()}</b>
          </div>
          <div className="ctx-pop-row">
            <span>Left</span>
            <b>{left.toLocaleString()}</b>
          </div>
          {lu && (
            <>
              <div className="ctx-pop-sep" />
              <div className="ctx-pop-row">
                <span>Last input</span>
                <b>{lu.promptTokens.toLocaleString()}</b>
              </div>
              <div className="ctx-pop-row">
                <span>Last output</span>
                <b>{lu.completionTokens.toLocaleString()}</b>
              </div>
              <div className="ctx-pop-row">
                <span>Reasoning</span>
                <b>{(lu.reasoningTokens ?? 0).toLocaleString()}</b>
              </div>
            </>
          )}
          <div className="ctx-pop-sep" />
          <div className="ctx-pop-row">
            <span>Total tokens</span>
            <b>{acctTokens.toLocaleString()}</b>
          </div>
          <div className="ctx-pop-row">
            <span>Cost estimate</span>
            <b>${acctCost.toFixed(4)}</b>
          </div>
          {acctBudget > 0 && (
            <div className="ctx-pop-row">
              <span>Budget</span>
              <b>{acctPct}%</b>
            </div>
          )}
          <small>Local estimate. xAI does not expose a balance API.</small>
        </div>
      )}
      <button
        className="ctx-compact"
        onClick={onCompress}
        disabled={busy || compacting || context.tokens < 1000}
        title="Summarize the conversation to free up the context window"
      >
        {compacting ? "Compacting…" : "Compact"}
      </button>
    </div>
  );
}

function MemoryChip({
  memory,
  status,
}: {
  memory: ProjectMemoryInfo | null;
  status: "empty" | "synced" | "updating" | "error";
}) {
  const hasMemory = Boolean(memory?.summary?.trim());
  const label =
    status === "updating"
      ? "Memory updating"
      : status === "error"
        ? "Memory error"
        : hasMemory
          ? "Memory synced"
          : "Memory empty";
  const updated = memory?.updatedAt
    ? new Date(memory.updatedAt).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "No project memory yet";
  const title = hasMemory
    ? `Project memory updated ${updated}\n\n${memory?.summary}`
    : "Project memory will be built automatically after chats in this project.";

  return (
    <div className={`memory-chip ${status}`} title={title}>
      <span className="memory-dot" />
      <span>{label}</span>
    </div>
  );
}

function modelOptionsForMode(mode: Mode, current: string) {
  const base = mode === "chat" ? chatModelOptions : buildModelOptions;
  if (!current || base.some((option) => option.value === current)) return base;
  return [{ value: current, label: current }, ...base];
}

function findComposerTrigger(value: string, cursor: number): ComposerMenu {
  const beforeCursor = value.slice(0, cursor);
  if (beforeCursor.startsWith("/") && !beforeCursor.includes("\n")) {
    const firstSpace = beforeCursor.search(/\s/);
    const end = firstSpace === -1 ? cursor : firstSpace;
    if (cursor <= end) return { kind: "commands", query: beforeCursor.slice(1), start: 0, end };
  }

  const at = beforeCursor.lastIndexOf("@");
  if (at === -1) return null;
  const prev = at === 0 ? "" : beforeCursor[at - 1];
  const query = beforeCursor.slice(at + 1);
  if (prev && !/\s|\(|\[|\{/.test(prev)) return null;
  if (/\s/.test(query)) return null;
  return { kind: "files", query, start: at, end: cursor };
}

function commandMatches(command: SlashCommand, query: string): boolean {
  const q = query.toLowerCase();
  if (!q) return true;
  return (
    command.name.toLowerCase().includes(q) ||
    command.title.toLowerCase().includes(q) ||
    command.description.toLowerCase().includes(q)
  );
}

interface ActivityChip {
  key: string;
  label: string;
  icon: ActivityIconType;
  count: number;
  detail?: string;
  status: "running" | "ok" | "error";
}

function mergeStatus(current: ActivityChip["status"], incoming: ActivityChip["status"]) {
  if (current === "running" || incoming === "running") return "running";
  if (current === "error" || incoming === "error") return "error";
  return "ok";
}

function makeActivityChips(items: ActivityItem[]): ActivityChip[] {
  const chips = new Map<string, ActivityChip>();
  let reasoningTokens = 0;

  const addChip = (key: string, label: string, icon: ActivityIconType, status: ActivityChip["status"]) => {
    const existing = chips.get(key);
    if (existing) {
      existing.count += 1;
      existing.status = mergeStatus(existing.status, status);
      return;
    }
    chips.set(key, { key, label, icon, count: 1, status });
  };

  for (const item of items) {
    if (item.kind === "reasoning") {
      addChip("reasoning", "Thoughts", "reasoning", item.active ? "running" : "ok");
      reasoningTokens += item.tokens ?? 0;
      continue;
    }
    const meta = toolMeta(item.name);
    addChip(meta.label, meta.label, meta.icon, item.status);
  }

  const reasoning = chips.get("reasoning");
  if (reasoning && reasoningTokens > 0) reasoning.detail = `${fmtTokens(reasoningTokens)} tokens`;

  return Array.from(chips.values());
}

function activityTitle(items: ActivityItem[]): string {
  const runningTool = items.find((item): item is ToolItem => item.kind === "tool" && item.status === "running");
  if (runningTool) {
    const meta = toolMeta(runningTool.name);
    if (meta.icon === "web") return "Searching the web";
    if (meta.icon === "agent") return "Coordinating agents";
    return `Using ${meta.label.toLowerCase()}`;
  }
  if (items.some((item) => item.kind === "reasoning" && item.active)) return "Thinking";

  const toolCount = items.filter((item) => item.kind === "tool").length;
  const thoughtCount = items.filter((item) => item.kind === "reasoning").length;
  const parts = [
    toolCount ? `${toolCount} tool${toolCount === 1 ? "" : "s"}` : "",
    thoughtCount ? `${thoughtCount} thought${thoughtCount === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return parts.length ? `Activity · ${parts.join(" · ")}` : "Activity";
}

function activitySummary(items: ActivityItem[]): string {
  const latestTool = [...items].reverse().find((item): item is ToolItem => item.kind === "tool" && Boolean(item.summary));
  if (latestTool?.summary) return latestTool.summary;

  const latestReasoning = [...items].reverse().find((item): item is ReasoningItem => item.kind === "reasoning");
  if (latestReasoning?.active) return "Reasoning in progress";
  if (latestReasoning?.tokens) return `${latestReasoning.tokens.toLocaleString()} reasoning tokens`;
  return "Collapsed tool and reasoning details";
}

function activityPrimaryIcon(items: ActivityItem[]): ActivityIconType {
  const runningTool = items.find((item): item is ToolItem => item.kind === "tool" && item.status === "running");
  if (runningTool) return toolMeta(runningTool.name).icon;

  const webTool = items.find((item): item is ToolItem => item.kind === "tool" && toolMeta(item.name).icon === "web");
  if (webTool) return "web";
  const agentTool = items.find((item): item is ToolItem => item.kind === "tool" && toolMeta(item.name).icon === "agent");
  if (agentTool) return "agent";
  if (items.some((item) => item.kind === "reasoning")) return "reasoning";
  return "tool";
}

function ActivityDetailRow({ item }: { item: ActivityItem }) {
  if (item.kind === "reasoning") {
    const label = item.active
      ? "Thinking"
      : item.tokens
        ? `${item.tokens.toLocaleString()} reasoning tokens`
        : "Reasoning";
    return (
      <div className={`activity-detail-row reasoning-detail ${item.active ? "running" : ""}`}>
        <span className="activity-detail-icon">
          <ActivityIcon type="reasoning" />
        </span>
        <div className="activity-detail-main">
          <div className="activity-detail-line">
            <strong>{label}</strong>
            {item.active && <span className="activity-status running">running</span>}
          </div>
          {item.text && <pre className="activity-reasoning-text">{item.text}</pre>}
        </div>
      </div>
    );
  }

  const meta = toolMeta(item.name);
  const arg = toolArg(item);
  const label =
    item.name === "web_search"
      ? "Web search"
      : item.name === "multi_agent"
        ? "Multi-agent"
        : item.name.replace(/_/g, " ");

  return (
    <div className={`activity-detail-row tool-detail ${item.status}`}>
      <span className="activity-detail-icon">
        <ActivityIcon type={meta.icon} />
      </span>
      <div className="activity-detail-main">
        <div className="activity-detail-line">
          <strong>{label}</strong>
          {arg && <code title={arg}>{arg}</code>}
          <span className={`activity-status ${item.status}`}>
            {item.status === "running" ? "running" : item.status === "ok" ? "done" : "failed"}
          </span>
        </div>
        {item.summary && <div className="activity-detail-summary">{item.summary}</div>}
        {item.preview?.kind === "diff" && (
          <DiffView oldText={item.preview.oldText ?? ""} newText={item.preview.newText ?? ""} maxLines={60} />
        )}
      </div>
    </div>
  );
}

function ActivityBlock({
  items,
  activeDurationMs,
}: {
  items: ActivityItem[];
  activeDurationMs?: number;
}) {
  const [open, setOpen] = useState(false);
  const chips = makeActivityChips(items);
  const running = items.some(
    (item) => (item.kind === "reasoning" && item.active) || (item.kind === "tool" && item.status === "running"),
  );
  const hasError = items.some((item) => item.kind === "tool" && item.status === "error");
  const title = activityTitle(items);
  const summary = activitySummary(items);
  const primaryIcon = activityPrimaryIcon(items);
  const statusLabel = running ? "running" : hasError ? "attention" : "done";

  return (
    <div className={`msg activity-msg ${running ? "running" : ""}`}>
      <div className={`activity-marker ${running ? "running" : ""} ${hasError ? "error" : ""}`}>
        {running ? <span className="spinner sm" /> : <ActivityIcon type={primaryIcon} />}
      </div>
      <div className={`msg-body ${running && activeDurationMs !== undefined ? "timed" : ""}`}>
        {running && <MessageTimer durationMs={activeDurationMs} active />}
        <div className={`activity-card ${running ? "running" : ""} ${hasError ? "error" : ""}`}>
          <button
            type="button"
            className="activity-head"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
          >
            <span className="activity-title">{title}</span>
            <span className="activity-summary">{summary}</span>
            <span className={`activity-status ${running ? "running" : hasError ? "error" : "ok"}`}>{statusLabel}</span>
            <span className="activity-chevron">{open ? "▾" : "▸"}</span>
          </button>
          <div className="activity-chips" aria-label="Activity sources and tools">
            {chips.map((chip) => (
              <span key={chip.key} className={`activity-chip ${chip.status}`}>
                <ActivityIcon type={chip.icon} />
                <span>{chip.label}</span>
                {chip.count > 1 && <b>{chip.count}</b>}
                {chip.detail && <em>{chip.detail}</em>}
              </span>
            ))}
          </div>
          {open && (
            <div className="activity-details">
              {items.map((item) => (
                <ActivityDetailRow key={item.id} item={item} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ChatAvatar({ kind }: { kind: "user" | "ai" | "tool" }) {
  if (kind === "user") {
    return (
      <div className="avatar user" role="img" aria-label="You">
        <img src="./avatars/user-avatar.png" alt="" aria-hidden="true" />
      </div>
    );
  }

  if (kind === "ai") {
    return (
      <div className="avatar ai" role="img" aria-label="Grok">
        <img src="./avatars/grok-avatar.png" alt="" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className="avatar tool-avatar" role="img" aria-label="Tool">
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <path className="avatar-tool-ring" d="M18 9.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm0 5.2a3.3 3.3 0 1 1 0 6.6 3.3 3.3 0 0 1 0-6.6Z" />
        <path className="avatar-tool-teeth" d="M18 5.8v4M18 26.2v4M5.8 18h4M26.2 18h4M9.4 9.4l2.8 2.8M23.8 23.8l2.8 2.8M26.6 9.4l-2.8 2.8M12.2 23.8l-2.8 2.8" />
      </svg>
    </div>
  );
}

function ImageAttachmentsGrid({
  attachments,
  removable = false,
  onRemove,
}: {
  attachments?: ImageAttachment[];
  removable?: boolean;
  onRemove?: (id: string) => void;
}) {
  if (!attachments?.length) return null;
  return (
    <div className={`image-attachments ${removable ? "editable" : ""}`}>
      {attachments.map((image) => (
        <div className="image-chip" key={image.id} title={`${image.name} · ${formatBytes(image.size)}`}>
          <img src={image.dataUrl} alt={image.name} />
          <span className="image-chip-meta">
            <span>{image.name}</span>
            <small>{formatBytes(image.size)}</small>
          </span>
          {removable && (
            <button type="button" className="image-remove" onClick={() => onRemove?.(image.id)} aria-label={`Remove ${image.name}`}>
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function Item({
  item,
  activeTimer = false,
  busy = false,
  onRewindCheckpoint,
}: {
  item: TranscriptItem;
  activeTimer?: boolean;
  busy?: boolean;
  onRewindCheckpoint?: (checkpointId: string) => void;
}) {
  if (item.kind === "user")
    return (
      <div className="msg">
        <ChatAvatar kind="user" />
        <div className="msg-body">
          <div className="msg-role-row">
            <div className="msg-role">You</div>
            {item.checkpointId && (
              <button
                type="button"
                className="rewind-btn"
                disabled={busy}
                onClick={() => onRewindCheckpoint?.(item.checkpointId!)}
                title="Restore chat and file snapshots to before this request"
              >
                Rewind
              </button>
            )}
          </div>
          {item.text && <div className="msg-text">{item.text}</div>}
          <ImageAttachmentsGrid attachments={item.attachments} />
        </div>
      </div>
    );
  if (item.kind === "assistant")
    return (
      <div className="msg">
        <ChatAvatar kind="ai" />
        <div className={`msg-body ${item.durationMs !== undefined ? "timed" : ""}`}>
          <MessageTimer durationMs={item.durationMs} active={activeTimer} />
          <div className="msg-role">Grok</div>
          <Markdown text={item.text} />
        </div>
      </div>
    );
  if (item.kind === "reasoning")
    return <ActivityBlock items={[item]} />;
  if (item.kind === "tool")
    return <ActivityBlock items={[item]} />;
  return (
    <div className="msg">
      <div className="avatar-spacer" />
      <div className="msg-body">
        <div className={`notice ${item.tone === "error" ? "error" : ""}`}>{item.text}</div>
      </div>
    </div>
  );
}

export function ChatArea({
  projectName,
  chatTitle,
  mode,
  model,
  outputStyle,
  reasoning,
  reasoningCapability,
  webSearchEnabled,
  items,
  streamingText,
  activeDurationMs,
  thinking,
  busy,
  context,
  compacting,
  queuedCount,
  projectMemory,
  memoryStatus,
  onSend,
  onCancel,
  onSetMode,
  onSetModel,
  onSetOutputStyle,
  onSetReasoning,
  onCopyTranscript,
  onCompress,
  onRewindCheckpoint,
}: Props) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
  const [attachError, setAttachError] = useState("");
  const [draggingImages, setDraggingImages] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  const [composerMenu, setComposerMenu] = useState<ComposerMenu>(null);
  const [fileSuggestions, setFileSuggestions] = useState<string[]>([]);
  const [menuIndex, setMenuIndex] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items, streamingText, thinking, busy]);

  useEffect(() => {
    const focusComposer = () => taRef.current?.focus();
    window.addEventListener("grok:focus-composer", focusComposer);
    return () => window.removeEventListener("grok:focus-composer", focusComposer);
  }, []);

  useEffect(() => {
    void window.grok.listCommands().then(setCommands).catch(() => setCommands([]));
  }, [projectName]);

  useEffect(() => {
    if (composerMenu?.kind !== "files") {
      setFileSuggestions([]);
      return;
    }
    let cancelled = false;
    void window.grok
      .suggestFiles(composerMenu.query)
      .then((files) => {
        if (!cancelled) setFileSuggestions(files);
      })
      .catch(() => {
        if (!cancelled) setFileSuggestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [composerMenu]);

  const addImageFiles = async (files: File[]) => {
    if (!files.length) return;
    setAttachError("");
    const remaining = MAX_IMAGE_ATTACHMENTS - attachments.length;
    if (remaining <= 0) {
      setAttachError(`Max ${MAX_IMAGE_ATTACHMENTS} images per message.`);
      return;
    }

    const accepted: File[] = [];
    const rejected: string[] = [];
    for (const file of files) {
      if (!IMAGE_MIME_TYPES.has(file.type)) {
        rejected.push(`${file.name || "File"} is not PNG/JPG`);
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        rejected.push(`${file.name || "Image"} is larger than 20 MB`);
        continue;
      }
      accepted.push(file);
    }

    const selected = accepted.slice(0, remaining);
    if (accepted.length > remaining) {
      rejected.push(`Only ${remaining} more image${remaining === 1 ? "" : "s"} can be attached`);
    }
    if (!selected.length) {
      if (rejected.length) setAttachError(rejected[0]);
      return;
    }

    try {
      const next = await Promise.all(selected.map(readImageAttachment));
      setAttachments((prev) => [...prev, ...next]);
      if (rejected.length) setAttachError(rejected[0]);
    } catch (err) {
      setAttachError((err as Error).message);
    }
  };

  const updateComposerMenu = (value: string, cursor: number) => {
    const next = findComposerTrigger(value, cursor);
    setComposerMenu(next);
    setMenuIndex(0);
  };

  const commandOptions = composerMenu?.kind === "commands"
    ? commands.filter((command) => commandMatches(command, composerMenu.query)).slice(0, 8)
    : [];
  const menuOptions = composerMenu?.kind === "files" ? fileSuggestions : commandOptions;

  const applyMenuSelection = (index = menuIndex) => {
    if (!composerMenu || !menuOptions.length) return false;
    const selected = menuOptions[Math.max(0, Math.min(index, menuOptions.length - 1))];
    const replacement =
      composerMenu.kind === "files"
        ? `@${selected as string} `
        : `/${(selected as SlashCommand).name} `;
    const next = text.slice(0, composerMenu.start) + replacement + text.slice(composerMenu.end);
    const cursor = composerMenu.start + replacement.length;
    setText(next);
    setComposerMenu(null);
    setMenuIndex(0);
    requestAnimationFrame(() => {
      taRef.current?.focus();
      taRef.current?.setSelectionRange(cursor, cursor);
    });
    return true;
  };

  const expandSlashCommand = (value: string): string => {
    const match = value.match(/^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/);
    if (!match) return value;
    const command = commands.find((item) => item.name === match[1]);
    if (!command) return value;
    const args = (match[2] ?? "").trim();
    return command.body.replace(/\$ARGUMENTS/g, args).trim();
  };

  const submit = () => {
    const raw = text.trim();
    if (!raw && attachments.length === 0) return;
    const expanded = raw ? expandSlashCommand(raw) : raw;
    onSend(expanded, attachments);
    if (raw) {
      setHistory((prev) => (prev[prev.length - 1] === raw ? prev : [...prev.slice(-49), raw]));
      setHistoryIndex(-1);
    }
    setText("");
    setComposerMenu(null);
    setAttachments([]);
    setAttachError("");
    if (taRef.current) taRef.current.style.height = "auto";
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (composerMenu && menuOptions.length) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMenuIndex((index) => Math.min(menuOptions.length - 1, index + 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMenuIndex((index) => Math.max(0, index - 1));
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        applyMenuSelection();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setComposerMenu(null);
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
      return;
    }

    if (e.key === "ArrowUp" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const atStart = e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0;
      if ((text === "" || atStart) && history.length) {
        e.preventDefault();
        const next = historyIndex < 0 ? history.length - 1 : Math.max(0, historyIndex - 1);
        setHistoryIndex(next);
        setText(history[next]);
        requestAnimationFrame(() => taRef.current?.setSelectionRange(history[next].length, history[next].length));
      }
      return;
    }

    if (e.key === "ArrowDown" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && historyIndex >= 0) {
      e.preventDefault();
      const next = historyIndex + 1;
      if (next >= history.length) {
        setHistoryIndex(-1);
        setText("");
        return;
      }
      setHistoryIndex(next);
      setText(history[next]);
      requestAnimationFrame(() => taRef.current?.setSelectionRange(history[next].length, history[next].length));
    }
  };

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    const files = Array.from(e.dataTransfer.files ?? []);
    if (!files.length) return;
    e.preventDefault();
    setDraggingImages(false);
    void addImageFiles(files);
  };

  const onDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (Array.from(e.dataTransfer.items ?? []).some((item) => item.kind === "file")) {
      e.preventDefault();
      setDraggingImages(true);
    }
  };

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files ?? []).filter((file) => file.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    void addImageFiles(files);
  };

  const isMultiAgent = reasoningCapability === "multi-agent" || model.includes("multi-agent");
  const modelOptions = modelOptionsForMode(mode, model);
  const modelValue = modelOptions.some((option) => option.value === model) ? model : "__custom__";
  const changeModel = (value: string) => {
    if (value === "__custom__") {
      const custom = window.prompt("Model ID", model)?.trim();
      if (custom && custom !== model) onSetModel(custom);
      return;
    }
    if (value !== model) onSetModel(value);
  };
  const reasoningTitle =
    reasoningCapability === "none"
      ? "This model is documented as non-reasoning."
      : reasoningCapability === "fixed"
        ? "This model is documented as reasoning-capable; explicit effort may be handled automatically by xAI."
        : isMultiAgent
          ? "Reasoning effort controls the multi-agent depth for this model."
          : "Reasoning effort for the selected mode.";
  const renderNodes = groupTranscriptItems(items);

  return (
    <div className="main">
      <div className="topbar">
        <div className="crumbs">
          <b>{projectName}</b> &nbsp;/&nbsp; {chatTitle}
        </div>

        <div className="spacer" />

        {/* Mode grouped prominently, like Claude Code */}
        <div className="mode-switch">
          <button className={mode === "build" ? "active" : ""} onClick={() => onSetMode("build")}>
            Build
          </button>
          <button className={mode === "plan" ? "active" : ""} onClick={() => onSetMode("plan")}>
            Plan
          </button>
          <button className={mode === "chat" ? "active" : ""} onClick={() => onSetMode("chat")}>
            Chat
          </button>
        </div>

        {/* Model / Reasoning / Style grouped together */}
        <div className="controls-group">
          <label className="model-control" title="Select the model for the current mode. Plan mode uses the build model.">
            <span>Model</span>
            <select
              value={modelValue}
              onChange={(e) => changeModel(e.target.value)}
              disabled={busy || compacting}
            >
              {modelOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
              <option value="__custom__">Custom…</option>
            </select>
          </label>
          <label className="reasoning-control" title={reasoningTitle}>
            <span>Reasoning</span>
            <select
              value={reasoning}
              onChange={(e) => onSetReasoning(e.target.value as ReasoningEffort)}
              disabled={busy || compacting || reasoningCapability === "none"}
            >
              {reasoningOptions.map((opt) => (
                <option
                  key={opt.value}
                  value={opt.value}
                  disabled={
                    (reasoningCapability === "fixed" && opt.value === "none") ||
                    (reasoningCapability !== "multi-agent" && opt.value === "xhigh")
                  }
                >
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="style-control" title="Adjust response style">
            <span>Style</span>
            <select value={outputStyle} onChange={(e) => onSetOutputStyle(e.target.value as OutputStyle)} disabled={busy || compacting}>
              <option value="default">Default</option>
              <option value="concise">Concise</option>
              <option value="explanatory">Explain</option>
              <option value="review">Review</option>
            </select>
          </label>
        </div>

        <div className="topbar-right">
          <div className="cap-strip">
            {webSearchEnabled && <span className="cap-pill web">Web</span>}
            {isMultiAgent && <span className="cap-pill multi">Multi</span>}
          </div>
          <MemoryChip memory={projectMemory} status={memoryStatus} />
          <ContextMeter context={context} compacting={compacting} busy={busy} onCompress={onCompress} />
          <button type="button" className="topbar-action" onClick={onCopyTranscript} title="Copy transcript">
            Copy
          </button>
        </div>
      </div>

      <div className="messages" ref={scrollRef}>
        <div className="msg-wrap">
          {renderNodes.map((node) => (
            node.kind === "activity" ? (
              <ActivityBlock key={node.id} items={node.items} activeDurationMs={activeDurationMs} />
            ) : (
              <Item
                key={node.item.id}
                item={node.item}
                busy={busy}
                onRewindCheckpoint={onRewindCheckpoint}
              />
            )
          ))}
          {streamingText && (
            <Item
              key="streaming"
              activeTimer
              item={{
                kind: "assistant",
                id: "streaming",
                text: streamingText,
                durationMs: activeDurationMs,
              }}
              busy={busy}
              onRewindCheckpoint={onRewindCheckpoint}
            />
          )}
          {busy && !streamingText && !items.some((i) => i.kind === "reasoning" && i.active) && (
            <div className="msg">
              <ChatAvatar kind="ai" />
              <div className={`msg-body ${activeDurationMs !== undefined ? "timed" : ""}`}>
                <MessageTimer durationMs={activeDurationMs} active />
                <div className="spinner-row">
                  <span className="spinner" />{" "}
                  {isMultiAgent
                    ? "coordinating agents…"
                    : thinking
                      ? "thinking…"
                      : "working…"}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="composer-wrap">
        <div
          className={`composer ${draggingImages ? "dragging" : ""}`}
          onDrop={onDrop}
          onDragOver={onDragOver}
          onDragLeave={() => setDraggingImages(false)}
        >
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg"
            multiple
            className="image-file-input"
            onChange={(e) => {
              void addImageFiles(Array.from(e.currentTarget.files ?? []));
              e.currentTarget.value = "";
            }}
          />
          <ImageAttachmentsGrid
            attachments={attachments}
            removable
            onRemove={(id) => {
              setAttachments((prev) => prev.filter((image) => image.id !== id));
              setAttachError("");
            }}
          />
          <textarea
            ref={taRef}
            rows={1}
            value={text}
            placeholder={
              mode === "build"
                ? "Describe a task or ask about the code…"
                : mode === "plan"
                  ? "Describe what you want — Grok will research and propose a plan…"
                  : "Message Grok…"
            }
            onChange={(e) => {
              setText(e.target.value);
              setHistoryIndex(-1);
              updateComposerMenu(e.target.value, e.target.selectionStart);
              e.target.style.height = "auto";
              e.target.style.height = Math.min(e.target.scrollHeight, 180) + "px";
            }}
            onKeyDown={onKey}
            onKeyUp={(e) => updateComposerMenu(e.currentTarget.value, e.currentTarget.selectionStart)}
            onClick={(e) => updateComposerMenu(e.currentTarget.value, e.currentTarget.selectionStart)}
            onPaste={onPaste}
          />
          {composerMenu && menuOptions.length > 0 && (
            <div className="composer-menu">
              {composerMenu.kind === "files"
                ? (menuOptions as string[]).map((file, index) => (
                    <button
                      key={file}
                      type="button"
                      className={index === menuIndex ? "active" : ""}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applyMenuSelection(index);
                      }}
                    >
                      <span>@{file}</span>
                      <em>file</em>
                    </button>
                  ))
                : (menuOptions as SlashCommand[]).map((command, index) => (
                    <button
                      key={`${command.source}:${command.name}`}
                      type="button"
                      className={index === menuIndex ? "active" : ""}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applyMenuSelection(index);
                      }}
                    >
                      <span>/{command.name}</span>
                      <small>{command.description || command.title}</small>
                      <em>{command.source}</em>
                    </button>
                  ))}
            </div>
          )}
          {attachError && <div className="attach-error">{attachError}</div>}
          <div className="composer-bar">
            <span className="hint">
              {queuedCount > 0 ? `${queuedCount} queued · ` : ""}⏎ send · ⇧⏎ nl · {mode}
            </span>
            <button
              type="button"
              className="attach-btn"
              onClick={() => fileRef.current?.click()}
              disabled={busy || attachments.length >= MAX_IMAGE_ATTACHMENTS}
              title={`Attach PNG/JPG screenshots (${attachments.length}/${MAX_IMAGE_ATTACHMENTS})`}
              aria-label="Attach images"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 19h14V5H5z" />
                <path d="m8 15 2.5-3 2.2 2.5 1.5-1.7L17 16H7z" />
                <circle cx="9" cy="9" r="1.2" />
              </svg>
              {attachments.length > 0 && <span>{attachments.length}/8</span>}
            </button>
            {busy && (
              <button className="send-btn" onClick={submit} disabled={!text.trim() && attachments.length === 0}>
                Queue
              </button>
            )}
            {busy ? (
              <button className="send-btn stop" onClick={onCancel}>
                Stop
              </button>
            ) : (
              <button className="send-btn" onClick={submit} disabled={!text.trim() && attachments.length === 0}>
                Send
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
