import React, { useEffect } from "react";
import type { PendingApproval } from "./types.js";
import { DiffView } from "./DiffView.js";

interface Props {
  pending: PendingApproval;
  onDecision: (d: "yes" | "no" | "always") => void;
}

export function ApprovalModal({ pending, onDecision }: Props) {
  const { preview, name } = pending;
  const alwaysLabel =
    preview.kind === "command"
      ? "Always allow this command (A)"
      : preview.kind === "diff" && preview.path
        ? "Always allow this file (A)"
        : "Always allow (A)";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") onDecision("yes");
      else if (e.key === "Escape") onDecision("no");
      else if (e.key.toLowerCase() === "a") onDecision("always");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDecision]);

  return (
    <div className="overlay">
      <div className="modal">
        <div className="modal-head">
          <span className="badge">APPROVE</span>
          <span className="tname">{name}</span>
          {preview.path && (
            <span style={{ color: "var(--text-dim)", fontFamily: "var(--mono)", fontSize: 12 }}>
              {preview.path}
            </span>
          )}
        </div>
        <div className="modal-body">
          {preview.kind === "diff" && (
            <DiffView oldText={preview.oldText ?? ""} newText={preview.newText ?? ""} />
          )}
          {preview.kind === "command" && <div className="cmd">$ {preview.command}</div>}
          {preview.kind === "none" && (
            <div style={{ color: "var(--text-dim)" }}>Run this action?</div>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn deny" onClick={() => onDecision("no")}>
            Deny (Esc)
          </button>
          <button className="btn always" onClick={() => onDecision("always")}>
            {alwaysLabel}
          </button>
          <button className="btn approve" onClick={() => onDecision("yes")}>
            Approve (⏎)
          </button>
        </div>
      </div>
    </div>
  );
}
