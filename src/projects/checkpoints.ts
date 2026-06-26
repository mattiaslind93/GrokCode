import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { homedir } from "node:os";
import type { ChatMessage } from "../api/types.js";
import type { Mode } from "../agent/modes.js";
import type { PlanStep } from "../agent/plan.js";
import type { Project, Session } from "./store.js";
import { scrubChatMessage, scrubPlan, scrubSecrets } from "../security/secrets.js";

const ROOT = join(homedir(), ".grokcode");
const CHECKPOINTS_DIR = join(ROOT, "checkpoints");
const MAX_CHECKPOINTS_PER_SESSION = 50;
const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;

interface CheckpointFile {
  path: string;
  existed: boolean;
  content?: string;
  skipped?: string;
}

interface StoredCheckpoint {
  id: string;
  projectId: string;
  projectPath: string;
  sessionId: string;
  title: string;
  createdAt: number;
  messageIndex: number;
  mode: Mode;
  messages: ChatMessage[];
  plan?: PlanStep[];
  files: CheckpointFile[];
}

export interface CheckpointInfo {
  id: string;
  projectId: string;
  sessionId: string;
  title: string;
  createdAt: number;
  messageIndex: number;
  fileCount: number;
  skippedFileCount: number;
}

export interface RestoredCheckpoint {
  checkpoint: StoredCheckpoint;
  restoredFiles: number;
  skippedFiles: string[];
}

function ensureDirs(sessionId?: string): void {
  mkdirSync(CHECKPOINTS_DIR, { recursive: true });
  if (sessionId) mkdirSync(join(CHECKPOINTS_DIR, sessionId), { recursive: true });
}

let idCounter = 0;
function genId(): string {
  idCounter += 1;
  return `chk_${Date.now().toString(36)}${idCounter.toString(36)}${Math.floor(
    Math.random() * 1e6,
  ).toString(36)}`;
}

function checkpointPath(sessionId: string, checkpointId: string): string {
  return join(CHECKPOINTS_DIR, sessionId, `${checkpointId}.json`);
}

function listCheckpointFiles(sessionId: string): string[] {
  ensureDirs(sessionId);
  const dir = join(CHECKPOINTS_DIR, sessionId);
  return readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .map((file) => join(dir, file));
}

function readCheckpoint(path: string): StoredCheckpoint | null {
  try {
    const checkpoint = JSON.parse(readFileSync(path, "utf8")) as StoredCheckpoint;
    if (!checkpoint?.id || !checkpoint.sessionId || !Array.isArray(checkpoint.messages)) {
      return null;
    }
    checkpoint.files = Array.isArray(checkpoint.files) ? checkpoint.files : [];
    return checkpoint;
  } catch {
    return null;
  }
}

function writeCheckpoint(checkpoint: StoredCheckpoint): void {
  ensureDirs(checkpoint.sessionId);
  writeFileSync(
    checkpointPath(checkpoint.sessionId, checkpoint.id),
    JSON.stringify(checkpoint, null, 2),
    "utf8",
  );
}

function toMeta(checkpoint: StoredCheckpoint): CheckpointInfo {
  return {
    id: checkpoint.id,
    projectId: checkpoint.projectId,
    sessionId: checkpoint.sessionId,
    title: checkpoint.title,
    createdAt: checkpoint.createdAt,
    messageIndex: checkpoint.messageIndex,
    fileCount: checkpoint.files.length,
    skippedFileCount: checkpoint.files.filter((file) => file.skipped).length,
  };
}

function pruneSessionCheckpoints(sessionId: string): void {
  const checkpoints = listCheckpointFiles(sessionId)
    .map((path) => ({ path, checkpoint: readCheckpoint(path) }))
    .filter((item): item is { path: string; checkpoint: StoredCheckpoint } => Boolean(item.checkpoint))
    .sort((a, b) => b.checkpoint.createdAt - a.checkpoint.createdAt);

  for (const item of checkpoints.slice(MAX_CHECKPOINTS_PER_SESSION)) {
    rmSync(item.path, { force: true });
  }
}

function safeRelative(root: string, absPath: string): string | null {
  const rel = relative(resolve(root), resolve(absPath));
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  return rel;
}

export function listCheckpoints(sessionId: string): CheckpointInfo[] {
  return listCheckpointFiles(sessionId)
    .map(readCheckpoint)
    .filter((checkpoint): checkpoint is StoredCheckpoint => Boolean(checkpoint))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(toMeta);
}

export function createCheckpoint({
  project,
  session,
  messages,
  plan,
  mode,
  title,
}: {
  project: Project;
  session: Session;
  messages: ChatMessage[];
  plan: PlanStep[];
  mode: Mode;
  title: string;
}): CheckpointInfo {
  const checkpoint: StoredCheckpoint = {
    id: genId(),
    projectId: project.id,
    projectPath: project.path,
    sessionId: session.id,
    title: scrubSecrets(title).replace(/\s+/g, " ").trim().slice(0, 120) || "Before changes",
    createdAt: Date.now(),
    messageIndex: messages.length,
    mode,
    messages: messages.map(scrubChatMessage),
    plan: scrubPlan(plan),
    files: [],
  };
  writeCheckpoint(checkpoint);
  pruneSessionCheckpoints(session.id);
  return toMeta(checkpoint);
}

export function recordCheckpointFile(
  sessionId: string,
  checkpointId: string,
  absPath: string,
): void {
  const path = checkpointPath(sessionId, checkpointId);
  const checkpoint = readCheckpoint(path);
  if (!checkpoint) return;

  const rel = safeRelative(checkpoint.projectPath, absPath);
  if (!rel || checkpoint.files.some((file) => file.path === rel)) return;

  const file: CheckpointFile = { path: rel, existed: existsSync(absPath) };
  if (file.existed) {
    try {
      const stat = statSync(absPath);
      if (!stat.isFile()) {
        file.skipped = "not a regular file";
      } else if (stat.size > MAX_SNAPSHOT_BYTES) {
        file.skipped = "larger than checkpoint limit";
      } else {
        file.content = readFileSync(absPath, "utf8");
      }
    } catch (err) {
      file.skipped = (err as Error).message;
    }
  }

  checkpoint.files.push(file);
  writeCheckpoint(checkpoint);
}

export function restoreCheckpoint(sessionId: string, checkpointId: string): RestoredCheckpoint {
  const checkpoint = readCheckpoint(checkpointPath(sessionId, checkpointId));
  if (!checkpoint) throw new Error("checkpoint not found");

  let restoredFiles = 0;
  const skippedFiles: string[] = [];

  for (const file of checkpoint.files) {
    const abs = resolve(checkpoint.projectPath, file.path);
    const rel = safeRelative(checkpoint.projectPath, abs);
    if (rel !== file.path) {
      skippedFiles.push(file.path);
      continue;
    }

    if (!file.existed) {
      rmSync(abs, { force: true, recursive: true });
      restoredFiles += 1;
      continue;
    }

    if (file.content === undefined) {
      skippedFiles.push(file.path);
      continue;
    }

    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, file.content, "utf8");
    restoredFiles += 1;
  }

  return { checkpoint, restoredFiles, skippedFiles };
}
