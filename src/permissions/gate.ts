import type { Tool } from "../tools/types.js";

/**
 * Decides whether a tool call needs interactive approval.
 *
 * Rules:
 *  - Read-only tools (requiresApproval=false) never prompt.
 *  - If auto-approve (YOLO) is on, nothing prompts.
 *  - If the tool name has been "always allowed" this session, it won't prompt.
 */
export class PermissionGate {
  private alwaysAllowed = new Set<string>();

  constructor(private autoApprove: boolean) {}

  setAutoApprove(on: boolean): void {
    this.autoApprove = on;
  }

  isAutoApprove(): boolean {
    return this.autoApprove;
  }

  allowAlways(toolName: string): void {
    this.alwaysAllowed.add(toolName);
  }

  needsApproval(tool: Tool): boolean {
    if (!tool.requiresApproval) return false;
    if (this.autoApprove) return false;
    if (this.alwaysAllowed.has(tool.name)) return false;
    return true;
  }
}
