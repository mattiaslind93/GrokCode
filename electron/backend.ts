import { ipcMain, dialog, type BrowserWindow } from "electron";
import { loadConfig, type Config } from "../src/config.js";
import { GrokClient } from "../src/api/client.js";
import { PermissionGate } from "../src/permissions/gate.js";
import { Agent, type AgentCallbacks } from "../src/agent/loop.js";
import type { ApprovalPreview } from "../src/tools/types.js";
import {
  getProjectMemory,
  projectMemoryPromptSection,
  refreshProjectMemory,
  type ProjectMemory,
} from "../src/projects/memory.js";
import {
  addProject,
  bootstrap,
  createSession,
  getSession,
  listProjects,
  listSessions,
  saveSession,
  titleFromMessages,
  touchProject,
  type Project,
  type Session,
} from "../src/projects/store.js";

let win: BrowserWindow;
let config: Config;
let client: GrokClient;
let gate: PermissionGate;
let agent: Agent;

let activeProject: Project | null = null;
let activeSession: Session | null = null;

let abort: AbortController | null = null;
let approvalSeq = 0;
let isCompacting = false;
let isUpdatingMemory = false;
const approvals = new Map<string, (d: "yes" | "no" | "always") => void>();

function send(channel: string, payload?: unknown) {
  if (!win.isDestroyed()) win.webContents.send(channel, payload);
}

function contextPayload() {
  const tokens = agent.getContextTokens();
  const window = agent.getContextWindow();
  return {
    tokens,
    window,
    ratio: agent.getContextRatio(),
    remaining: Math.max(0, window - tokens),
    lastUsage: agent.getLastUsage(),
    source: agent.hasExactContextUsage() ? "api" : "estimate",
  };
}

function memoryPayload(): ProjectMemory | null {
  return activeProject ? getProjectMemory(activeProject.id) : null;
}

// Auto-compact threshold: compress once the context window is ~85% full.
const COMPACT_AT = 0.85;

async function runCompress(auto: boolean) {
  if (isCompacting) {
    send("compact:skipped", { auto, reason: "already_running" });
    return null;
  }

  isCompacting = true;
  const ctl = new AbortController();
  send("compact:start", { auto });
  try {
    const summary = await agent.compress(ctl.signal, (delta) => send("compact:text", { delta }));
    if (summary) persistActive();
    send("compact:done", {
      auto,
      summary,
      skipped: !summary,
      context: contextPayload(),
      memory: memoryPayload(),
      session: activeSession,
      sessions: activeProject ? listSessions(activeProject.id) : [],
    });
    if (summary) void syncProjectMemory("compact");
    return summary;
  } catch (err) {
    send("compact:error", { auto, message: (err as Error).message });
    return null;
  } finally {
    isCompacting = false;
  }
}

function persistActive() {
  if (!activeSession || !activeProject) return;
  const messages = agent.exportHistory();
  activeSession.mode = agent.getMode();
  activeSession.messages = messages;
  activeSession.title = titleFromMessages(messages, activeSession.title);
  saveSession(activeSession);
  touchProject(activeProject.id, activeSession.id);
  send("session:updated", { session: activeSession });
}

function openSessionInternal(project: Project, session: Session) {
  activeProject = project;
  activeSession = session;
  const memory = getProjectMemory(project.id);
  agent.setCwd(project.path);
  agent.setMode(session.mode);
  agent.setProjectMemory(projectMemoryPromptSection(memory));
  agent.loadHistory(session.messages);
  touchProject(project.id, session.id);
}

async function syncProjectMemory(reason: "turn" | "compact" | "manual") {
  if (!activeProject || !activeSession || isUpdatingMemory || !config.apiKey) return null;

  isUpdatingMemory = true;
  const project = activeProject;
  const session = activeSession;
  send("memory:start", { reason });
  try {
    const memory = await refreshProjectMemory({ client, config, project, session });
    if (activeProject?.id === project.id) {
      agent.setProjectMemory(projectMemoryPromptSection(memory));
    }
    send("memory:updated", { reason, memory, context: contextPayload() });
    return memory;
  } catch (err) {
    send("memory:error", { reason, message: (err as Error).message });
    return null;
  } finally {
    isUpdatingMemory = false;
  }
}

export function setupBackend(window: BrowserWindow, startupCwd = process.cwd()) {
  win = window;
  config = loadConfig({});
  client = new GrokClient(config);
  gate = new PermissionGate(config.autoApprove);
  // cwd/mode are set properly on bootstrap; start with a safe default.
  agent = new Agent(client, config, gate, startupCwd, "build");

  ipcMain.handle("app:bootstrap", () => {
    const { project, session } = bootstrap(startupCwd, config.startInChat);
    openSessionInternal(project, session);
    return {
      hasKey: Boolean(config.apiKey),
      project,
      session,
      projects: listProjects(),
      sessions: listSessions(project.id),
      mode: agent.getMode(),
      model: agent.getModel(),
      autoApprove: gate.isAutoApprove(),
      buildModel: config.buildModel,
      chatModel: config.chatModel,
      context: contextPayload(),
      memory: memoryPayload(),
    };
  });

  ipcMain.handle("chat:compress", () => runCompress(false));

  ipcMain.handle("projects:list", () => listProjects());
  ipcMain.handle("sessions:list", (_e, projectId: string) => listSessions(projectId));

  ipcMain.handle("projects:add", async (_e, path?: string) => {
    let dir = path;
    if (!dir) {
      const res = await dialog.showOpenDialog(win, {
        title: "Select a project folder",
        properties: ["openDirectory", "createDirectory"],
      });
      if (res.canceled || !res.filePaths[0]) return null;
      dir = res.filePaths[0];
    }
    const project = addProject(dir);
    const sessions = listSessions(project.id);
    const session = sessions[0] ?? createSession(project.id, agent.getMode());
    openSessionInternal(project, session);
    return {
      project,
      projects: listProjects(),
      sessions: listSessions(project.id),
      session,
      context: contextPayload(),
      memory: memoryPayload(),
    };
  });

  ipcMain.handle("session:open", (_e, projectId: string, sessionId: string) => {
    const project = listProjects().find((p) => p.id === projectId);
    const session = getSession(sessionId);
    if (!project || !session) return null;
    openSessionInternal(project, session);
    return {
      project,
      session,
      projects: listProjects(),
      sessions: listSessions(projectId),
      context: contextPayload(),
      memory: memoryPayload(),
    };
  });

  ipcMain.handle("session:create", (_e, projectId: string) => {
    const project = listProjects().find((p) => p.id === projectId);
    if (!project) return null;
    const session = createSession(projectId, agent.getMode());
    openSessionInternal(project, session);
    return {
      project,
      session,
      sessions: listSessions(projectId),
      context: contextPayload(),
      memory: memoryPayload(),
    };
  });

  ipcMain.handle("mode:set", (_e, mode: "build" | "chat") => {
    agent.setMode(mode);
    persistActive();
    return { mode: agent.getMode(), model: agent.getModel(), context: contextPayload() };
  });

  ipcMain.handle("autoApprove:toggle", () => {
    gate.setAutoApprove(!gate.isAutoApprove());
    return gate.isAutoApprove();
  });

  ipcMain.handle("model:set", (_e, mode: "build" | "chat", id: string) => {
    if (mode === "build") config.buildModel = id;
    else config.chatModel = id;
    return {
      buildModel: config.buildModel,
      chatModel: config.chatModel,
      model: agent.getModel(),
      context: contextPayload(),
    };
  });

  ipcMain.handle("approval:respond", (_e, id: string, decision: "yes" | "no" | "always") => {
    approvals.get(id)?.(decision);
    approvals.delete(id);
  });

  ipcMain.handle("turn:cancel", () => {
    abort?.abort();
  });

  ipcMain.handle("turn:send", async (_e, text: string) => {
    if (!activeSession) return;
    abort = new AbortController();
    const cb: AgentCallbacks = {
      onText: (delta) => send("stream:text", { delta }),
      onReasoning: (delta) => send("stream:reasoning", { delta }),
      onToolStart: (id, name, args, preview) =>
        send("tool:start", { id, name, args, preview }),
      onToolResult: (id, name, summary, isError) =>
        send("tool:result", { id, name, summary, isError }),
      requestApproval: (name, preview: ApprovalPreview) =>
        new Promise((resolve) => {
          const id = `ap${approvalSeq++}`;
          approvals.set(id, resolve);
          send("approval:request", { id, name, preview });
        }),
      onUsage: (usage) => send("usage", { usage, context: contextPayload() }),
    };
    try {
      await agent.run(text, cb, abort.signal);
    } catch (err) {
      send("turn:error", { message: (err as Error).message });
    } finally {
      persistActive();
      abort = null;
      send("turn:done", {
        projects: listProjects(),
        sessions: activeProject ? listSessions(activeProject.id) : [],
        context: contextPayload(),
        memory: memoryPayload(),
      });
      void syncProjectMemory("turn");
      // Auto-compact when the context window is nearly full.
      if (!isCompacting && agent.getContextRatio() >= COMPACT_AT) {
        try {
          await runCompress(true);
        } catch {
          /* non-fatal */
        }
      }
    }
  });
}
