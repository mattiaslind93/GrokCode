import React, { useMemo } from "react";
import { diffLines } from "diff";

interface Props {
  oldText: string;
  newText: string;
  maxLines?: number;
}

interface Line {
  type: "add" | "del" | "ctx";
  text: string;
}

function build(oldText: string, newText: string, context = 3): Line[] {
  const parts = diffLines(oldText ?? "", newText ?? "");
  const out: Line[] = [];
  parts.forEach((part, idx) => {
    const lines = part.value.split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    if (part.added) lines.forEach((l) => out.push({ type: "add", text: l }));
    else if (part.removed) lines.forEach((l) => out.push({ type: "del", text: l }));
    else {
      const first = idx === 0;
      const last = idx === parts.length - 1;
      if (lines.length <= context * 2 + 1) {
        lines.forEach((l) => out.push({ type: "ctx", text: l }));
      } else {
        (first ? [] : lines.slice(0, context)).forEach((l) =>
          out.push({ type: "ctx", text: l }),
        );
        out.push({ type: "ctx", text: "  ⋮" });
        (last ? [] : lines.slice(-context)).forEach((l) =>
          out.push({ type: "ctx", text: l }),
        );
      }
    }
  });
  return out;
}

export function DiffView({ oldText, newText, maxLines = 400 }: Props) {
  const lines = useMemo(() => build(oldText, newText), [oldText, newText]);
  const added = lines.filter((l) => l.type === "add").length;
  const removed = lines.filter((l) => l.type === "del").length;
  const shown = lines.slice(0, maxLines);

  return (
    <div className="diff">
      <div className="stat">
        {added > 0 && <span style={{ color: "var(--green)" }}>+{added} </span>}
        {removed > 0 && <span style={{ color: "var(--red)" }}>-{removed} </span>}
        lines
      </div>
      {shown.map((l, i) => (
        <div key={`${i}:${l.type}:${l.text.slice(0, 24)}`} className={`ln ${l.type}`}>
          {l.type === "add" ? "+ " : l.type === "del" ? "- " : "  "}
          {l.text}
        </div>
      ))}
      {lines.length > shown.length && (
        <div className="ctx ln">… {lines.length - shown.length} more lines</div>
      )}
    </div>
  );
}
