export type Mode = "build" | "chat";

export function describeMode(mode: Mode): string {
  return mode === "build"
    ? "build (agentic, tools enabled)"
    : "chat (plain conversation, no tools)";
}
