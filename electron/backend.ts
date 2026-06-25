import { ipcMain, dialog, type BrowserWindow } from "electron";
import {
  isReasoningEffort,
  loadConfig,
  reasoningCapabilityFor,
  type Config,
  type ReasoningEffort,
} from "../src/config.js";
import { GrokClient } from "../src/api/client.js";
import { getTotalTokensUsed, getTotalCostUsd } from "../src/usage.js";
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
let isRunningTurn = false;
const approvals = new Map<string, (d: "yes" | "no" | "always") => void>();

function send(channel: string, payload?: unknown) {
  if (!win.isDestroyed()) win.webContents.send(channel, payload);
}

// Resolve any approval prompts still pending (e.g. on cancel / turn end) so the
// agent loop and renderer never hang waiting for a response that won't come.
function rejectPendingApprovals() {
  for (const resolve of approvals.values()) resolve("no");
  approvals.clear();
}

function contextPayload() {
  const tokens = agent.getContextTokens();
  const window = agent.getContextWindow();
  const accountTokens = getTotalTokensUsed();
  const accountCostUsd = getTotalCostUsd();
  const accountBudgetUsd = config.creditBudgetUsd;
  return {
    tokens,
    window,
    ratio: agent.getContextRatio(),
    remaining: Math.max(0, window - tokens),
    lastUsage: agent.getLastUsage(),
    source: agent.hasExactContextUsage() ? "api" : "estimate",
    accountTokens,
    accountCostUsd,
    accountBudgetUsd,
    accountRatio: accountBudgetUsd > 0 ? Math.min(1, accountCostUsd / accountBudgetUsd) : 0,
  };
}

function modelSettingsPayload() {
  return {
    buildReasoning: config.buildReasoning,
    chatReasoning: config.chatReasoning,
    buildReasoningCapability: reasoningCapabilityFor(config.buildModel),
    chatReasoningCapability: reasoningCapabilityFor(config.chatModel),
    webSearchEnabled: true,
  };
}

function memoryPayload(): ProjectMemory | null {
  return activeProject ? getProjectMemory(activeProject.id) : null;
}

function planPayload() {
  return agent.getPlan();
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
  activeSession.plan = agent.getPlan();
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
  agent.loadPlan(session.plan ?? []);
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
      ...modelSettingsPayload(),
      context: contextPayload(),
      memory: memoryPayload(),
      plan: planPayload(),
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
      plan: planPayload(),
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
      plan: planPayload(),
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
      plan: planPayload(),
    };
  });

  ipcMain.handle("mode:set", (_e, mode: unknown) => {
    if (mode !== "build" && mode !== "plan" && mode !== "chat") throw new Error("invalid mode");
    agent.setMode(mode);
    persistActive();
    return { mode: agent.getMode(), model: agent.getModel(), context: contextPayload() };
  });

  ipcMain.handle("autoApprove:toggle", () => {
    gate.setAutoApprove(!gate.isAutoApprove());
    return gate.isAutoApprove();
  });

  ipcMain.handle("model:set", (_e, mode: unknown, id: unknown) => {
    if (mode !== "build" && mode !== "plan" && mode !== "chat") throw new Error("invalid mode");
    const clean = String(id ?? "").trim();
    if (!clean || clean.length > 100 || /\s/.test(clean)) throw new Error("invalid model id");
    // Plan mode shares the build model.
    if (mode === "chat") config.chatModel = clean;
    else config.buildModel = clean;
    return {
      buildModel: config.buildModel,
      chatModel: config.chatModel,
      model: agent.getModel(),
      ...modelSettingsPayload(),
      context: contextPayload(),
    };
  });

  ipcMain.handle("reasoning:set", (_e, mode: unknown, effort: unknown) => {
    if (mode !== "build" && mode !== "chat") throw new Error("invalid mode");
    if (!isReasoningEffort(effort)) throw new Error("invalid reasoning effort");
    agent.setReasoningEffort(mode, effort as ReasoningEffort);
    return {
      model: agent.getModel(),
      ...modelSettingsPayload(),
      context: contextPayload(),
    };
  });

  ipcMain.handle("approval:respond", (_e, id: string, decision: "yes" | "no" | "always") => {
    const d = decision === "yes" || decision === "always" ? decision : "no";
    approvals.get(id)?.(d);
    approvals.delete(id);
  });

  ipcMain.handle("turn:cancel", () => {
    abort?.abort();
    rejectPendingApprovals();
  });

  ipcMain.handle("turn:send", async (_e, text: string) => {
    if (!activeSession) return;
    // Serialize turns: never let a new turn mutate agent.history while a turn,
    // compaction, or post-turn cleanup is still in flight.
    if (isRunningTurn || isCompacting) {
      send("turn:error", { message: "Busy — wait for the current task to finish." });
      return;
    }
    isRunningTurn = true;
    abort = new AbortController();
    const cb: AgentCallbacks = {
      onText: (delta) => send("stream:text", { delta }),
      onReasoning: (delta) => send("stream:reasoning", { delta }),
      onToolStart: (id, name, args, preview) =>
        send("tool:start", { id, name, args, preview }),
      onToolResult: (id, name, summary, isError) =>
        send("tool:result", { id, name, summary, isError }),
      onServerToolStart: (id, name, summary) =>
        send("tool:start", { id, name, args: {}, preview: { kind: "none" }, summary }),
      onServerToolResult: (id, name, summary, isError) =>
        send("tool:result", { id, name, summary, isError }),
      requestApproval: (name, preview: ApprovalPreview) =>
        new Promise((resolve) => {
          const id = `ap${approvalSeq++}`;
          approvals.set(id, resolve);
          send("approval:request", { id, name, preview });
        }),
      onUsage: (usage) => send("usage", { usage, context: contextPayload() }),
      onPlan: (plan) => send("plan:update", { plan }),
    };
    const multiAgentId = `srv_multi_${Date.now()}`;
    try {
      if (agent.usesMultiAgent()) {
        send("tool:start", {
          id: multiAgentId,
          name: "multi_agent",
          args: {},
          preview: { kind: "none" },
          summary: "Multiple Grok agents active…",
        });
      }
      await agent.run(text, cb, abort.signal);
      if (agent.usesMultiAgent()) {
        send("tool:result", {
          id: multiAgentId,
          name: "multi_agent",
          summary: "Multi-agent pass complete",
          isError: false,
        });
      }
    } catch (err) {
      if (agent.usesMultiAgent()) {
        send("tool:result", {
          id: multiAgentId,
          name: "multi_agent",
          summary: "Multi-agent pass stopped",
          isError: true,
        });
      }
      send("turn:error", { message: (err as Error).message });
    } finally {
      rejectPendingApprovals();
      try {
        persistActive();
      } catch (err) {
        send("turn:error", { message: `Failed to save chat: ${(err as Error).message}` });
      }
      abort = null;
      isRunningTurn = false;
      send("turn:done", {
        projects: listProjects(),
        sessions: activeProject ? listSessions(activeProject.id) : [],
        context: contextPayload(),
        memory: memoryPayload(),
        plan: planPayload(),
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
