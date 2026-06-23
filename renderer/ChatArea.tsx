import React, { useEffect, useRef, useState } from "react";
import type { ContextInfo, Mode, ProjectMemoryInfo, TranscriptItem } from "./types.js";
import { DiffView } from "./DiffView.js";

interface Props {
  projectName: string;
  chatTitle: string;
  mode: Mode;
  model: string;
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
  onCompress: () => void;
}

function fmtTokens(n: number): string {
  if (n >= 1000) return (n / 1000).toFixed(n >= 100000 ? 0 : 1) + "k";
  return String(n);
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
  const pct = Math.round(Math.min(1, Math.max(0, context.ratio)) * 100);
  const left = Math.max(0, context.remaining ?? context.window - context.tokens);
  const color = pct >= 85 ? "var(--red)" : pct >= 65 ? "var(--yellow)" : "var(--accent)";
  const sourceLabel = context.source === "api" ? "exact" : "estimate";
  const last = context.lastUsage
    ? ` · last request: ${context.lastUsage.promptTokens.toLocaleString()} in + ${context.lastUsage.completionTokens.toLocaleString()} out`
    : "";
  return (
    <div
      className="ctx-meter"
      title={`${sourceLabel}: ${context.tokens.toLocaleString()} / ${context.window.toLocaleString()} tokens used · ${left.toLocaleString()} left${last}`}
    >
      <div className="ctx-bar">
        <div className="ctx-fill" style={{ width: `${Math.min(100, pct)}%`, background: color }} />
      </div>
      <span className="ctx-label">
        <strong>{fmtTokens(left)} left</strong>
        <small>
          {context.source === "api" ? "" : "~"}
          {fmtTokens(context.tokens)}/{fmtTokens(context.window)} · {pct}%
        </small>
      </span>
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

function ToolBlock({ item }: { item: Extract<TranscriptItem, { kind: "tool" }> }) {
  const arg =
    (item.preview?.path && item.preview.kind === "diff" ? item.preview.path : "") ||
    (item.preview?.command ?? "");
  return (
    <div className="tool">
      <div className="tool-head">
        <span className="tname">{item.name}</span>
        {arg && <span className="targ">{arg}</span>}
        <span className={`status ${item.status}`}>
          {item.status === "running" ? "running…" : item.status === "ok" ? "✓" : "✗"}
        </span>
      </div>
      {item.summary && <div className="tool-sum">{item.summary}</div>}
      {item.preview?.kind === "diff" && (
        <DiffView oldText={item.preview.oldText ?? ""} newText={item.preview.newText ?? ""} maxLines={60} />
      )}
    </div>
  );
}

function Item({ item }: { item: TranscriptItem }) {
  if (item.kind === "user")
    return (
      <div className="msg">
        <div className="avatar user">U</div>
        <div className="msg-body">
          <div className="msg-role">You</div>
          <div className="msg-text">{item.text}</div>
        </div>
      </div>
    );
  if (item.kind === "assistant")
    return (
      <div className="msg">
        <div className="avatar ai">G</div>
        <div className="msg-body">
          <div className="msg-role">Grok</div>
          <div className="msg-text">{item.text}</div>
        </div>
      </div>
    );
  if (item.kind === "tool")
    return (
      <div className="msg">
        <div className="avatar ai" style={{ background: "var(--bg-elev2)", color: "var(--accent)" }}>
          ⚙
        </div>
        <div className="msg-body">
          <ToolBlock item={item} />
        </div>
      </div>
    );
  return (
    <div className="msg">
      <div style={{ width: 26 }} />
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

  return (
    <div className="main">
      <div className="topbar">
        <div className="crumbs">
          <b>{projectName}</b> &nbsp;/&nbsp; {chatTitle}
        </div>
        <div className="spacer" />
        <MemoryChip memory={projectMemory} status={memoryStatus} />
        <ContextMeter context={context} compacting={compacting} busy={busy} onCompress={onCompress} />
        <div className="mode-switch">
          <button className={mode === "build" ? "active" : ""} onClick={() => onSetMode("build")}>
            Build
          </button>
          <button className={mode === "chat" ? "active" : ""} onClick={() => onSetMode("chat")}>
            Chat
          </button>
        </div>
        <span className="model-pill">{model}</span>
      </div>

      <div className="messages" ref={scrollRef}>
        <div className="msg-wrap">
          {items.map((it) => (
            <Item key={it.id} item={it} />
          ))}
          {streamingText && (
            <Item key="streaming" item={{ kind: "assistant", id: "streaming", text: streamingText }} />
          )}
          {busy && !streamingText && (
            <div className="msg">
              <div className="avatar ai">G</div>
              <div className="msg-body">
                <div className="spinner-row">
                  <span className="spinner" /> {thinking ? "thinking…" : "working…"}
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
            placeholder={mode === "build" ? "Describe a task or ask about the code…" : "Message Grok…"}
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
