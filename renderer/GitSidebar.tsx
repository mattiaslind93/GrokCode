import React from "react";
import type { GitDiffInfo, GitStatusInfo } from "./types.js";

interface Props {
  status: GitStatusInfo | null;
  diff: GitDiffInfo | null;
  loading: boolean;
  busy: boolean;
  onRefresh: () => void;
  onReview: () => void;
  onCommit: () => void;
  onPullRequest: () => void;
  onClose: () => void;
}

function statusCode(line: string): string {
  return line.slice(0, 2).trim() || "?";
}

function statusPath(line: string): string {
  return line.slice(3).trim() || line.trim();
}

function diffPreview(diff: GitDiffInfo | null): string {
  if (!diff) return "";
  if (!diff.ok) return diff.error;
  if (!diff.diff.trim()) return "No unstaged diff.";
  return diff.diff;
}

export function GitSidebar({
  status,
  diff,
  loading,
  busy,
  onRefresh,
  onReview,
  onCommit,
  onPullRequest,
  onClose,
}: Props) {
  const files = status?.files ?? [];
  const hasChanges = files.length > 0;
  const canAct = hasChanges && !busy;

  return (
    <aside className="git-sidebar">
      <div className="git-sb-head">
        <div>
          <span className="git-sb-title">Git</span>
          <span className="git-sb-branch">{status?.branch || "No branch"}</span>
        </div>
        <button type="button" className="git-sb-close" onClick={onClose} aria-label="Close Git panel">
          x
        </button>
      </div>

      <div className="git-sb-actions">
        <button type="button" onClick={onRefresh} disabled={loading}>
          {loading ? "Refreshing" : "Refresh"}
        </button>
        <button type="button" onClick={onReview} disabled={!canAct}>
          Review
        </button>
        <button type="button" onClick={onCommit} disabled={!canAct}>
          Commit
        </button>
        <button type="button" onClick={onPullRequest} disabled={busy}>
          PR
        </button>
      </div>

      {status && !status.ok && <div className="git-sb-error">{status.error}</div>}
      {diff && !diff.ok && <div className="git-sb-error">{diff.error}</div>}

      <div className="git-sb-section">
        <div className="git-sb-section-head">
          <span>Changes</span>
          <span>{files.length}</span>
        </div>
        {files.length === 0 ? (
          <div className="git-sb-empty">{loading ? "Loading changes..." : "Working tree is clean."}</div>
        ) : (
          <div className="git-file-list">
            {files.slice(0, 80).map((line) => (
              <div key={line} className="git-file-row" title={line}>
                <span className="git-file-code">{statusCode(line)}</span>
                <span className="git-file-path">{statusPath(line)}</span>
              </div>
            ))}
            {files.length > 80 && <div className="git-sb-empty">+{files.length - 80} more files</div>}
          </div>
        )}
      </div>

      <div className="git-sb-section diff-section">
        <div className="git-sb-section-head">
          <span>Diff</span>
          {diff?.truncated && <span>truncated</span>}
        </div>
        <pre className="git-diff-preview">{diffPreview(diff)}</pre>
      </div>
    </aside>
  );
}
