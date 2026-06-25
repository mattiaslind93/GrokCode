export type Mode = "build" | "plan" | "chat";

export function describeMode(mode: Mode): string {
  switch (mode) {
    case "build":
      return "build (agentic, all tools enabled)";
    case "plan":
      return "plan (read-only research + checklist, no changes)";
    case "chat":
      return "chat (plain conversation, no tools)";
  }
}
