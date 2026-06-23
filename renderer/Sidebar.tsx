import React from "react";
import type { Project, ProjectMemoryInfo, Session } from "./types.js";

interface Props {
  projects: Project[];
  sessions: Session[];
  activeProjectId: string;
  activeSessionId: string;
  autoApprove: boolean;
  projectMemory: ProjectMemoryInfo | null;
  memoryStatus: "empty" | "synced" | "updating" | "error";
  onSelectProject: (p: Project) => void;
  onOpenSession: (s: Session) => void;
  onNewChat: () => void;
  onAddProject: () => void;
  onToggleApprove: () => void;
}

function formatSessionTime(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function formatProjectPath(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return path;
  return `.../${parts.slice(-2).join("/")}`;
}

export function Sidebar({
  projects,
  sessions,
  activeProjectId,
  activeSessionId,
  autoApprove,
  projectMemory,
  memoryStatus,
  onSelectProject,
  onOpenSession,
  onNewChat,
  onAddProject,
  onToggleApprove,
}: Props) {
  const hasMemory = Boolean(projectMemory?.summary?.trim());
  const memoryLabel =
    memoryStatus === "updating"
      ? "Updating"
      : memoryStatus === "error"
        ? "Error"
        : hasMemory
          ? "Synced"
          : "Empty";
  const memoryUpdated = projectMemory?.updatedAt
    ? new Date(projectMemory.updatedAt).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Learns after chats";
  const sessionCountLabel = `${sessions.length} ${sessions.length === 1 ? "chat" : "chats"}`;

  return (
    <div className="sidebar">
      <div className="sidebar-head">
        <span className="brand">
          Grok<span className="dot">Code</span>
        </span>
      </div>

      <div className="sidebar-scroll">
        <div className="sidebar-section-title">
          <span>Projects</span>
          <span>{projects.length}</span>
        </div>

        <div className="project-list">
          {projects.map((p) => {
            const active = p.id === activeProjectId;
            return (
              <div key={p.id} className={`project-block ${active ? "active" : ""}`}>
                <button
                  type="button"
                  className={`proj-row ${active ? "active" : ""}`}
                  onClick={() => onSelectProject(p)}
                  title={p.path}
                >
                  <span className="caret">{active ? "v" : ">"}</span>
                  <span className="project-icon" aria-hidden="true" />
                  <span className="project-copy">
                    <span className="pname">{p.name}</span>
                    <span className="ppath">{formatProjectPath(p.path)}</span>
                  </span>
                </button>

                {active && (
                  <div className="project-children">
                    <div
                      className="project-memory-strip"
                      title={
                        hasMemory
                          ? projectMemory?.summary
                          : "Project memory is built automatically after chats."
                      }
                    >
                      <span className={`memory-state-dot ${memoryStatus}`} />
                      <span className="memory-strip-copy">
                        <span className="memory-strip-label">Project memory</span>
                        <span className="memory-strip-value">
                          {memoryLabel} · {memoryUpdated}
                        </span>
                      </span>
                    </div>

                    <div className="chat-section-head">
                      <span>
                        Chats <em>{sessionCountLabel}</em>
                      </span>
                      <button type="button" onClick={onNewChat}>
                        + New
                      </button>
                    </div>

                    <div className="chat-list">
                      {sessions.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          className={`chat-row ${s.id === activeSessionId ? "active" : ""}`}
                          onClick={() => onOpenSession(s)}
                          title={s.title}
                        >
                          <span className="chat-marker" />
                          <span className="chat-copy">
                            <span className="ttl">{s.title}</span>
                            <span className="chat-meta">
                              {s.mode === "build" ? "Build" : "Chat"} · {formatSessionTime(s.updatedAt)}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <button type="button" className="add-project-btn" onClick={onAddProject}>
          + Add project
        </button>
      </div>

      <div className="sidebar-foot">
        <div className="foot-row">
          <span>Auto-approve</span>
          <span
            className={`toggle ${autoApprove ? "on" : ""}`}
            onClick={onToggleApprove}
          >
            {autoApprove ? "ON" : "OFF"}
          </span>
        </div>
      </div>
    </div>
  );
}
