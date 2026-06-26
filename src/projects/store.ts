import { homedir } from "node:os";
import { basename, join } from "node:path";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { ChatMessage } from "../api/types.js";
import type { Mode } from "../agent/modes.js";
import type { PlanStep } from "../agent/plan.js";
import { scrubChatMessage, scrubPlan, scrubSecrets } from "../security/secrets.js";

const ROOT = join(homedir(), ".grokcode");
const SESSIONS_DIR = join(ROOT, "sessions");
const STATE_FILE = join(ROOT, "state.json");

export interface Project {
  id: string;
  name: string;
  path: string;
  createdAt: number;
  lastOpenedAt: number;
  lastSessionId?: string;
}

export interface Session {
  id: string;
  projectId: string;
  title: string;
  mode: Mode;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
  plan?: PlanStep[];
}

interface State {
  projects: Project[];
  lastProjectId?: string;
}

function ensureDirs(): void {
  mkdirSync(SESSIONS_DIR, { recursive: true });
}

let idCounter = 0;
function genId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.floor(
    Math.random() * 1e6,
  ).toString(36)}`;
}

export function loadState(): State {
  ensureDirs();
  if (!existsSync(STATE_FILE)) return { projects: [] };
  try {
    const s = JSON.parse(readFileSync(STATE_FILE, "utf8")) as State;
    if (!Array.isArray(s.projects)) s.projects = [];
    return s;
  } catch {
    return { projects: [] };
  }
}

function saveState(state: State): void {
  ensureDirs();
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
}

export function listProjects(): Project[] {
  return loadState().projects.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
}

export function getProject(id: string): Project | undefined {
  return loadState().projects.find((p) => p.id === id);
}

export function getLastProjectId(): string | undefined {
  return loadState().lastProjectId;
}

/** Add a project for the given directory, or return the existing one. */
export function addProject(path: string, name?: string): Project {
  const state = loadState();
  const existing = state.projects.find((p) => p.path === path);
  if (existing) return existing;
  const now = Date.now();
  const project: Project = {
    id: genId("proj"),
    name: name ?? (basename(path) || path),
    path,
    createdAt: now,
    lastOpenedAt: now,
  };
  state.projects.push(project);
  saveState(state);
  return project;
}

export function removeProject(id: string): void {
  const state = loadState();
  state.projects = state.projects.filter((p) => p.id !== id);
  if (state.lastProjectId === id) state.lastProjectId = state.projects[0]?.id;
  saveState(state);
  for (const s of listSessions(id)) deleteSession(s.id);
}

export function touchProject(id: string, lastSessionId?: string): void {
  const state = loadState();
  const p = state.projects.find((x) => x.id === id);
  if (!p) return;
  p.lastOpenedAt = Date.now();
  if (lastSessionId) p.lastSessionId = lastSessionId;
  state.lastProjectId = id;
  saveState(state);
}

function sessionPath(id: string): string {
  return join(SESSIONS_DIR, `${id}.json`);
}

export function listSessions(projectId: string): Session[] {
  ensureDirs();
  const out: Session[] = [];
  for (const file of readdirSync(SESSIONS_DIR)) {
    if (!file.endsWith(".json")) continue;
    try {
      const s = JSON.parse(readFileSync(join(SESSIONS_DIR, file), "utf8")) as Session;
      if (s.projectId === projectId) out.push(s);
    } catch {
      /* skip corrupt */
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getSession(id: string): Session | undefined {
  const p = sessionPath(id);
  if (!existsSync(p)) return undefined;
  try {
    return JSON.parse(readFileSync(p, "utf8")) as Session;
  } catch {
    return undefined;
  }
}

export function createSession(projectId: string, mode: Mode): Session {
  const now = Date.now();
  const session: Session = {
    id: genId("sess"),
    projectId,
    title: "New chat",
    mode,
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
  saveSession(session);
  return session;
}

export function forkSession(source: Session): Session {
  const now = Date.now();
  const session: Session = {
    id: genId("sess"),
    projectId: source.projectId,
    title: `${source.title} copy`,
    mode: source.mode,
    createdAt: now,
    updatedAt: now,
    messages: JSON.parse(JSON.stringify(source.messages)) as ChatMessage[],
    plan: source.plan ? (JSON.parse(JSON.stringify(source.plan)) as PlanStep[]) : undefined,
  };
  saveSession(session);
  return session;
}

export function saveSession(session: Session): void {
  ensureDirs();
  session.updatedAt = Date.now();
  const storedSession: Session = {
    ...session,
    title: scrubSecrets(session.title),
    messages: session.messages.map(scrubChatMessage),
    plan: scrubPlan(session.plan),
  };
  writeFileSync(sessionPath(session.id), JSON.stringify(storedSession, null, 2), "utf8");
}

export function deleteSession(id: string): void {
  const p = sessionPath(id);
  if (existsSync(p)) rmSync(p);
}

/**
 * Resolve which project + session to open on startup:
 *  - resume the last-used project, or register the current directory,
 *  - resume that project's last session, or its most recent, or create one.
 */
export function bootstrap(
  cwd: string,
  startInChat: boolean,
): { project: Project; session: Session } {
  const state = loadState();
  let project =
    (state.lastProjectId
      ? state.projects.find((p) => p.id === state.lastProjectId)
      : undefined) ?? state.projects[0];
  if (!project) project = addProject(cwd);

  const sessions = listSessions(project.id);
  let session =
    (project.lastSessionId ? getSession(project.lastSessionId) : undefined) ?? sessions[0];
  if (!session) session = createSession(project.id, startInChat ? "chat" : "build");

  touchProject(project.id, session.id);
  return { project, session };
}

/** Derive a short title from the first user message. */
export function titleFromMessages(messages: ChatMessage[], fallback = "New chat"): string {
  const firstUser = messages.find((m) => m.role === "user");
  if (!firstUser) return fallback;
  const t =
    firstUser.content.replace(/\s+/g, " ").trim() ||
    (firstUser.attachments?.length
      ? `${firstUser.attachments.length} image attachment${firstUser.attachments.length === 1 ? "" : "s"}`
      : "");
  const safeTitle = scrubSecrets(t);
  return safeTitle.length > 40 ? safeTitle.slice(0, 40) + "…" : safeTitle || fallback;
}
