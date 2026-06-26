import React from "react";
import type { Mode, PlanStep } from "./types.js";

interface Props {
  plan: PlanStep[];
  mode: Mode;
  busy: boolean;
  onApprove: () => void;
}

function StatusIcon({ status }: { status: PlanStep["status"] }) {
  if (status === "done") return <span className="plan-icon done">✓</span>;
  if (status === "in_progress") return <span className="plan-icon active">●</span>;
  return <span className="plan-icon pending">○</span>;
}

export function PlanSidebar({ plan, mode, busy, onApprove }: Props) {
  const done = plan.filter((s) => s.status === "done").length;

  return (
    <aside className="plan-sidebar">
      <div className="plan-sb-head">
        <span className="plan-sb-title">{mode === "plan" ? "Proposed plan" : "Tasks"}</span>
        {plan.length > 0 && (
          <span className="plan-sb-progress">
            {done}/{plan.length}
          </span>
        )}
      </div>

      {mode === "plan" && (
        <div className="plan-sb-note">Read-only research — no changes are made in plan mode.</div>
      )}

      {plan.length === 0 ? (
        <div className="plan-sb-empty">
          {mode === "plan"
            ? "Researching… the checklist will appear here."
            : "No plan yet for this chat."}
        </div>
      ) : (
        <ol className="plan-sb-steps">
          {plan.map((s) => (
            <li key={s.id} className={`plan-step ${s.status}`}>
              <StatusIcon status={s.status} />
              <span className="plan-step-text">{s.text}</span>
            </li>
          ))}
        </ol>
      )}

      {mode === "plan" && plan.length > 0 && (
        <button type="button" className="plan-sb-approve" disabled={busy} onClick={onApprove}>
          Approve &amp; Build →
        </button>
      )}
    </aside>
  );
}
