import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Tool } from "../tools/types.js";
import type { ApprovalPreview } from "../tools/types.js";

const ROOT = join(homedir(), ".grokcode");
const PERMISSIONS_FILE = join(ROOT, "permissions.json");

interface PersistedPermissions {
  bashCommands?: string[];
}

export type PermissionMode = "default" | "acceptEdits" | "bypass";

function loadPersistedPermissions(): Set<string> {
  if (!existsSync(PERMISSIONS_FILE)) return new Set();
  try {
    const parsed = JSON.parse(readFileSync(PERMISSIONS_FILE, "utf8")) as PersistedPermissions;
    return new Set(
      (parsed.bashCommands ?? [])
        .filter((command) => typeof command === "string" && command.trim())
        .map((command) => `bash:${command.replace(/\s+/g, " ").trim()}`),
    );
  } catch {
    return new Set();
  }
}

function savePersistedPermissions(keys: Set<string>): void {
  const bashCommands = [...keys]
    .filter((key) => key.startsWith("bash:"))
    .map((key) => key.slice("bash:".length))
    .sort();
  try {
    mkdirSync(ROOT, { recursive: true });
    writeFileSync(PERMISSIONS_FILE, JSON.stringify({ bashCommands }, null, 2), "utf8");
  } catch {
    /* non-fatal: approval still applies in-memory for this session */
  }
}

/**
 * Decides whether a tool call needs interactive approval.
 *
 * Rules:
 *  - Read-only tools (requiresApproval=false) never prompt.
 *  - If auto-approve (YOLO) is on, nothing prompts.
 *  - If the exact action has been "always allowed" this session, it won't prompt.
 */
export class PermissionGate {
  private alwaysAllowed = loadPersistedPermissions();

  constructor(private mode: PermissionMode) {}

  setAutoApprove(on: boolean): void {
    this.mode = on ? "bypass" : "default";
  }

  isAutoApprove(): boolean {
    return this.mode === "bypass";
  }

  setPermissionMode(mode: PermissionMode): void {
    this.mode = mode;
  }

  getPermissionMode(): PermissionMode {
    return this.mode;
  }

  private allowKey(tool: Tool, preview?: ApprovalPreview): string {
    if (tool.name === "bash" && preview?.kind === "command") {
      const command = (preview.command ?? "").replace(/\s+/g, " ").trim();
      return `bash:${command}`;
    }
    if ((tool.name === "write_file" || tool.name === "edit_file") && preview?.path) {
      return `${tool.name}:${preview.path}`;
    }
    return `tool:${tool.name}`;
  }

  allowAlways(tool: Tool, preview?: ApprovalPreview): void {
    const key = this.allowKey(tool, preview);
    this.alwaysAllowed.add(key);
    if (key.startsWith("bash:")) savePersistedPermissions(this.alwaysAllowed);
  }

  needsApproval(tool: Tool, preview?: ApprovalPreview): boolean {
    if (!tool.requiresApproval) return false;
    if (this.mode === "bypass") return false;
    if (this.mode === "acceptEdits" && (tool.name === "write_file" || tool.name === "edit_file")) {
      return false;
    }
    if (this.alwaysAllowed.has(this.allowKey(tool, preview))) return false;
    return true;
  }
}
