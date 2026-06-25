import React, { useEffect, useRef, useState } from "react";
import type {
  ContextInfo,
  Mode,
  ProjectMemoryInfo,
  ReasoningCapability,
  ReasoningEffort,
  TranscriptItem,
} from "./types.js";
import { DiffView } from "./DiffView.js";
import { Markdown } from "./Markdown.js";

interface Props {
  projectName: string;
  chatTitle: string;
  mode: Mode;
  model: string;
  reasoning: ReasoningEffort;
  reasoningCapability: ReasoningCapability;
  webSearchEnabled: boolean;
  items: TranscriptItem[];
  streamingText: string;
  thinking: boolean;
  busy: boolean;
  context: ContextInfo;
  compacting: boolean;
  projectMemory: ProjectMemoryInfo | null;
  memoryStatus: "empty" | "synced" | "updating" | "error";
  onSend: (text: string) => void;
  onCancel: () => void;
  onSetMode: (m: Mode) => void;
  onSetReasoning: (effort: ReasoningEffort) => void;
  onCompress: () => void;
}

const reasoningOptions: Array<{ value: ReasoningEffort; label: string }> = [
  { value: "none", label: "None" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "X-High" },
];

function fmtTokens(n: number): string {
  if (n >= 1000) return (n / 1000).toFixed(n >= 100000 ? 0 : 1) + "k";
  return String(n);
}

type ReasoningItem = Extract<TranscriptItem, { kind: "reasoning" }>;
type ToolItem = Extract<TranscriptItem, { kind: "tool" }>;
type ActivityItem = ReasoningItem | ToolItem;
type RenderNode =
  | { kind: "item"; item: TranscriptItem }
  | { kind: "activity"; id: string; items: ActivityItem[] };
type ActivityIconType = "reasoning" | "web" | "agent" | "search" | "file" | "terminal" | "edit" | "tool";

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
      <Ring ratio={context.ratio} color="var(--accent)" title={ctxTitle} />
      <Ring ratio={context.accountRatio ?? 0} color="#ffffff" title={acctTitle} />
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

function ActivityBlock({ items }: { items: ActivityItem[] }) {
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
      <div className="msg-body">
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

function Item({ item }: { item: TranscriptItem }) {
  if (item.kind === "user")
    return (
      <div className="msg">
        <ChatAvatar kind="user" />
        <div className="msg-body">
          <div className="msg-role">You</div>
          <div className="msg-text">{item.text}</div>
        </div>
      </div>
    );
  if (item.kind === "assistant")
    return (
      <div className="msg">
        <ChatAvatar kind="ai" />
        <div className="msg-body">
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
  reasoning,
  reasoningCapability,
  webSearchEnabled,
  items,
  streamingText,
  thinking,
  busy,
  context,
  compacting,
  projectMemory,
  memoryStatus,
  onSend,
  onCancel,
  onSetMode,
  onSetReasoning,
  onCompress,
}: Props) {
  const [text, setText] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items, streamingText, thinking, busy]);

  const submit = () => {
    const v = text.trim();
    if (!v || busy) return;
    onSend(v);
    setText("");
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  const isMultiAgent = reasoningCapability === "multi-agent" || model.includes("multi-agent");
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
        <MemoryChip memory={projectMemory} status={memoryStatus} />
        <ContextMeter context={context} compacting={compacting} busy={busy} onCompress={onCompress} />
        <div className="cap-strip">
          {webSearchEnabled && <span className="cap-pill web">Web</span>}
          {isMultiAgent && <span className="cap-pill multi">Multi-agent</span>}
        </div>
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
        <span className="model-pill">{model}</span>
      </div>

      <div className="messages" ref={scrollRef}>
        <div className="msg-wrap">
          {renderNodes.map((node) => (
            node.kind === "activity" ? (
              <ActivityBlock key={node.id} items={node.items} />
            ) : (
              <Item key={node.item.id} item={node.item} />
            )
          ))}
          {streamingText && (
            <Item key="streaming" item={{ kind: "assistant", id: "streaming", text: streamingText }} />
          )}
          {busy && !streamingText && !items.some((i) => i.kind === "reasoning" && i.active) && (
            <div className="msg">
              <ChatAvatar kind="ai" />
              <div className="msg-body">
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
        <div className="composer">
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
              e.target.style.height = "auto";
              e.target.style.height = Math.min(e.target.scrollHeight, 180) + "px";
            }}
            onKeyDown={onKey}
          />
          <div className="composer-bar">
            <span className="hint">⏎ send · ⇧⏎ newline · {mode} mode</span>
            {busy ? (
              <button className="send-btn stop" onClick={onCancel}>
                Stop
              </button>
            ) : (
              <button className="send-btn" onClick={submit} disabled={!text.trim()}>
                Send
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
