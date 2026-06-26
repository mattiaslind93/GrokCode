import { ipcMain, dialog, type BrowserWindow } from "electron";
import { globby } from "globby";
import { execa } from "execa";
import {
  isOutputStyle,
  isReasoningEffort,
  loadConfig,
  reasoningCapabilityFor,
  saveConfigPatch,
  type Config,
  type OutputStyle,
  type ReasoningEffort,
} from "../src/config.js";
import { GrokClient } from "../src/api/client.js";
import type { ImageAttachment } from "../src/api/types.js";
import { getTotalTokensUsed, getTotalCostUsd } from "../src/usage.js";
import { PermissionGate } from "../src/permissions/gate.js";
import { Agent, type AgentCallbacks } from "../src/agent/loop.js";
import { listSlashCommands } from "../src/commands/loader.js";
import type { ApprovalPreview } from "../src/tools/types.js";
import {
  getProjectMemory,
  projectMemoryPromptSection,
  refreshProjectMemory,
  type ProjectMemory,
} from "../src/projects/memory.js";
import {
  createCheckpoint,
  listCheckpoints,
  recordCheckpointFile,
  restoreCheckpoint,
} from "../src/projects/checkpoints.js";
import { listMcpServers } from "../src/mcp/manager.js";
import {
  addProject,
  bootstrap,
  createSession,
  forkSession,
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

function maskSecret(value: string): string {
  if (!value) return "";
  if (value.length <= 8) return "configured";
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function settingsPayload() {
  return {
    apiKeyConfigured: Boolean(config.apiKey),
    apiKeyPreview: maskSecret(config.apiKey),
    baseUrl: config.baseUrl,
    buildModel: config.buildModel,
    chatModel: config.chatModel,
    creditBudgetUsd: config.creditBudgetUsd,
    autoApprove: gate.isAutoApprove(),
    permissionMode: gate.getPermissionMode(),
    outputStyle: config.outputStyle,
    ...modelSettingsPayload(),
  };
}

function cleanModelId(value: unknown): string {
  const clean = String(value ?? "").trim();
  if (!clean || clean.length > 100 || /\s/.test(clean)) throw new Error("invalid model id");
  return clean;
}

function cleanBaseUrl(value: unknown): string {
  const clean = String(value ?? "").trim();
  try {
    const url = new URL(clean);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("invalid protocol");
    return clean.replace(/\/+$/, "");
  } catch {
    throw new Error("invalid base URL");
  }
}

function memoryPayload(): ProjectMemory | null {
  return activeProject ? getProjectMemory(activeProject.id) : null;
}

function planPayload() {
  return agent.getPlan();
}

function checkpointsPayload() {
  return activeSession ? listCheckpoints(activeSession.id) : [];
}

// Auto-compact threshold: compress once the context window is ~85% full.
const COMPACT_AT = 0.85;
const MAX_IMAGE_ATTACHMENTS = 8;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg"]);
const FILE_SUGGEST_LIMIT = 40;

function validateImageAttachments(value: unknown): ImageAttachment[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error("Image attachments must be an array.");
  if (value.length > MAX_IMAGE_ATTACHMENTS) {
    throw new Error(`Attach at most ${MAX_IMAGE_ATTACHMENTS} images.`);
  }

  return value.map((raw, index) => {
    if (!raw || typeof raw !== "object") {
      throw new Error(`Image ${index + 1} is invalid.`);
    }
    const item = raw as Partial<ImageAttachment>;
    const mimeType = item.mimeType;
    const dataUrl = String(item.dataUrl ?? "");
    const name = String(item.name ?? `image-${index + 1}`).slice(0, 180);
    if (!mimeType || !IMAGE_MIME_TYPES.has(mimeType)) {
      throw new Error("Only PNG and JPEG images can be attached.");
    }
    const prefix = `data:${mimeType};base64,`;
    if (!dataUrl.startsWith(prefix)) {
      throw new Error(`Image ${index + 1} is not a valid data URL.`);
    }
    const base64 = dataUrl.slice(prefix.length);
    const actualSize = Buffer.byteLength(base64, "base64");
    if (actualSize <= 0 || actualSize > MAX_IMAGE_BYTES) {
      throw new Error(`Each attached image must be 20 MiB or smaller.`);
    }
    return {
      id: String(item.id ?? `img_${Date.now()}_${index}`),
      name,
      mimeType,
      dataUrl,
      size: actualSize,
    };
  });
}

function fuzzyMatch(candidate: string, rawQuery: string): boolean {
  const query = rawQuery.toLowerCase().replace(/^@/, "").trim();
  if (!query) return true;
  const text = candidate.toLowerCase();
  if (text.includes(query)) return true;
  let index = 0;
  for (const ch of query) {
    index = text.indexOf(ch, index);
    if (index === -1) return false;
    index += 1;
  }
  return true;
}

async function suggestFiles(cwd: string, query: string) {
  const files = await globby("**/*", {
    cwd,
    gitignore: true,
    onlyFiles: true,
    dot: false,
    ignore: ["**/.git/**", "**/node_modules/**", "**/dist/**", "**/release/**"],
  });
  return files
    .filter((file) => fuzzyMatch(file, query))
    .sort((a, b) => {
      const q = query.toLowerCase().replace(/^@/, "").trim();
      const ai = q ? a.toLowerCase().indexOf(q) : 0;
      const bi = q ? b.toLowerCase().indexOf(q) : 0;
      return (ai === -1 ? 9999 : ai) - (bi === -1 ? 9999 : bi) || a.length - b.length || a.localeCompare(b);
    })
    .slice(0, FILE_SUGGEST_LIMIT);
}

async function gitStatusPayload(cwd: string) {
  const result = await execa("git", ["status", "--short", "--branch"], {
    cwd,
    reject: false,
    timeout: 10_000,
  });
  const output = result.stdout.trim();
  const lines = output ? output.split("\n") : [];
  return {
    ok: result.exitCode === 0,
    branch: lines[0]?.replace(/^##\s*/, "") ?? "",
    files: lines.slice(1),
    raw: output,
    error: result.exitCode === 0 ? "" : result.stderr || result.stdout || "git status failed",
  };
}

async function gitDiffPayload(cwd: string) {
  const result = await execa("git", ["diff", "--", "."], {
    cwd,
    reject: false,
    timeout: 10_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return {
    ok: result.exitCode === 0,
    diff: result.stdout,
    truncated: result.stdout.length >= 4 * 1024 * 1024,
    error: result.exitCode === 0 ? "" : result.stderr || "git diff failed",
  };
}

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
  gate = new PermissionGate(config.permissionMode);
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
      permissionMode: gate.getPermissionMode(),
      buildModel: config.buildModel,
      chatModel: config.chatModel,
      outputStyle: config.outputStyle,
      ...modelSettingsPayload(),
      context: contextPayload(),
      memory: memoryPayload(),
      plan: planPayload(),
      checkpoints: checkpointsPayload(),
    };
  });

  ipcMain.handle("chat:compress", () => runCompress(false));

  ipcMain.handle("projects:list", () => listProjects());
  ipcMain.handle("sessions:list", (_e, projectId: string) => listSessions(projectId));
  ipcMain.handle("files:suggest", async (_e, query: unknown) => {
    if (!activeProject) return [];
    return suggestFiles(activeProject.path, String(query ?? ""));
  });
  ipcMain.handle("commands:list", () => {
    const cwd = activeProject?.path ?? startupCwd;
    return listSlashCommands(cwd);
  });
  ipcMain.handle("mcp:servers", () => {
    const cwd = activeProject?.path ?? startupCwd;
    return listMcpServers(cwd);
  });
  ipcMain.handle("git:status", async () => {
    if (!activeProject) return { ok: false, branch: "", files: [], raw: "", error: "No active project" };
    return gitStatusPayload(activeProject.path);
  });
  ipcMain.handle("git:diff", async () => {
    if (!activeProject) return { ok: false, diff: "", truncated: false, error: "No active project" };
    return gitDiffPayload(activeProject.path);
  });
  ipcMain.handle("checkpoints:list", () => checkpointsPayload());
  ipcMain.handle("checkpoint:restore", (_e, checkpointId: unknown) => {
    if (!activeProject || !activeSession) throw new Error("No active project");
    const id = String(checkpointId ?? "");
    const restored = restoreCheckpoint(activeSession.id, id);
    if (
      restored.checkpoint.projectId !== activeProject.id ||
      restored.checkpoint.sessionId !== activeSession.id
    ) {
      throw new Error("checkpoint belongs to a different project or session");
    }

    activeSession.messages = restored.checkpoint.messages;
    activeSession.plan = restored.checkpoint.plan;
    activeSession.mode = restored.checkpoint.mode;
    saveSession(activeSession);
    openSessionInternal(activeProject, activeSession);
    send("session:updated", { session: activeSession });
    return {
      project: activeProject,
      session: activeSession,
      sessions: listSessions(activeProject.id),
      context: contextPayload(),
      memory: memoryPayload(),
      plan: planPayload(),
      checkpoints: checkpointsPayload(),
      restoredFiles: restored.restoredFiles,
      skippedFiles: restored.skippedFiles,
    };
  });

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
      checkpoints: checkpointsPayload(),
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
      checkpoints: checkpointsPayload(),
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
      checkpoints: checkpointsPayload(),
    };
  });

  ipcMain.handle("session:fork", () => {
    if (!activeProject || !activeSession) return null;
    const session = forkSession(activeSession);
    openSessionInternal(activeProject, session);
    return {
      project: activeProject,
      session,
      sessions: listSessions(activeProject.id),
      context: contextPayload(),
      memory: memoryPayload(),
      plan: planPayload(),
      checkpoints: checkpointsPayload(),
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

  ipcMain.handle("permission:set", (_e, mode: unknown) => {
    if (mode !== "default" && mode !== "acceptEdits" && mode !== "bypass") {
      throw new Error("invalid permission mode");
    }
    gate.setPermissionMode(mode);
    config.permissionMode = mode;
    config.autoApprove = gate.isAutoApprove();
    saveConfigPatch({ permissionMode: mode, autoApprove: config.autoApprove });
    return {
      permissionMode: gate.getPermissionMode(),
      autoApprove: gate.isAutoApprove(),
    };
  });

  ipcMain.handle("settings:get", () => settingsPayload());

  ipcMain.handle("settings:update", (_e, raw: unknown) => {
    if (!raw || typeof raw !== "object") throw new Error("invalid settings");
    const patch = raw as Record<string, unknown>;
    const filePatch: Parameters<typeof saveConfigPatch>[0] = {};

    if (typeof patch.apiKey === "string" && patch.apiKey.trim()) {
      config.apiKey = patch.apiKey.trim();
      filePatch.apiKey = config.apiKey;
    }
    if (patch.baseUrl !== undefined) {
      config.baseUrl = cleanBaseUrl(patch.baseUrl);
      filePatch.baseUrl = config.baseUrl;
    }
    if (patch.buildModel !== undefined) {
      config.buildModel = cleanModelId(patch.buildModel);
      filePatch.buildModel = config.buildModel;
    }
    if (patch.chatModel !== undefined) {
      config.chatModel = cleanModelId(patch.chatModel);
      filePatch.chatModel = config.chatModel;
    }
    if (patch.buildReasoning !== undefined) {
      if (!isReasoningEffort(patch.buildReasoning)) throw new Error("invalid build reasoning");
      config.buildReasoning = patch.buildReasoning as ReasoningEffort;
      filePatch.buildReasoning = config.buildReasoning;
    }
    if (patch.chatReasoning !== undefined) {
      if (!isReasoningEffort(patch.chatReasoning)) throw new Error("invalid chat reasoning");
      config.chatReasoning = patch.chatReasoning as ReasoningEffort;
      filePatch.chatReasoning = config.chatReasoning;
    }
    if (patch.creditBudgetUsd !== undefined) {
      const budget = Number(patch.creditBudgetUsd);
      if (!Number.isFinite(budget) || budget < 0 || budget > 1_000_000) {
        throw new Error("invalid credit budget");
      }
      config.creditBudgetUsd = budget;
      filePatch.creditBudgetUsd = config.creditBudgetUsd;
    }
    if (patch.autoApprove !== undefined) {
      gate.setAutoApprove(Boolean(patch.autoApprove));
      config.permissionMode = gate.getPermissionMode();
      config.autoApprove = gate.isAutoApprove();
      filePatch.autoApprove = gate.isAutoApprove();
    }
    if (patch.permissionMode !== undefined) {
      const mode = patch.permissionMode;
      if (mode !== "default" && mode !== "acceptEdits" && mode !== "bypass") {
        throw new Error("invalid permission mode");
      }
      gate.setPermissionMode(mode);
      config.permissionMode = mode;
      config.autoApprove = gate.isAutoApprove();
      filePatch.permissionMode = mode;
      filePatch.autoApprove = config.autoApprove;
    }
    if (patch.outputStyle !== undefined) {
      if (!isOutputStyle(patch.outputStyle)) throw new Error("invalid output style");
      config.outputStyle = patch.outputStyle as OutputStyle;
      agent.setOutputStyle(config.outputStyle);
      filePatch.outputStyle = config.outputStyle;
    }

    if (Object.keys(filePatch).length) saveConfigPatch(filePatch);
    client.updateConfig(config);
    return {
      settings: settingsPayload(),
      model: agent.getModel(),
      ...modelSettingsPayload(),
      context: contextPayload(),
    };
  });

  ipcMain.handle("model:set", (_e, mode: unknown, id: unknown) => {
    if (mode !== "build" && mode !== "plan" && mode !== "chat") throw new Error("invalid mode");
    const clean = cleanModelId(id);
    // Plan mode shares the build model.
    if (mode === "chat") config.chatModel = clean;
    else config.buildModel = clean;
    saveConfigPatch({ buildModel: config.buildModel, chatModel: config.chatModel });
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
    saveConfigPatch({
      buildReasoning: config.buildReasoning,
      chatReasoning: config.chatReasoning,
    });
    return {
      model: agent.getModel(),
      ...modelSettingsPayload(),
      context: contextPayload(),
    };
  });

  ipcMain.handle("outputStyle:set", (_e, style: unknown) => {
    if (!isOutputStyle(style)) throw new Error("invalid output style");
    config.outputStyle = style;
    agent.setOutputStyle(config.outputStyle);
    saveConfigPatch({ outputStyle: config.outputStyle });
    persistActive();
    return { outputStyle: config.outputStyle, context: contextPayload() };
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

  ipcMain.handle("turn:send", async (_e, text: string, imageAttachments?: unknown) => {
    if (!activeSession || !activeProject) return;
    let attachments: ImageAttachment[];
    try {
      attachments = validateImageAttachments(imageAttachments);
    } catch (err) {
      throw err;
    }
    const cleanText = String(text ?? "").trim();
    if (!cleanText && attachments.length === 0) return;
    // Serialize turns: never let a new turn mutate agent.history while a turn,
    // compaction, or post-turn cleanup is still in flight.
    if (isRunningTurn || isCompacting) {
      send("turn:error", { message: "Busy — wait for the current task to finish." });
      return;
    }
    isRunningTurn = true;
    const checkpoint = createCheckpoint({
      project: activeProject,
      session: activeSession,
      messages: agent.exportHistory(),
      plan: agent.getPlan(),
      mode: agent.getMode(),
      title: cleanText || (attachments.length ? "Image prompt" : "Before changes"),
    });
    const checkpointSessionId = activeSession.id;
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
      onCheckpointFile: (absPath) =>
        recordCheckpointFile(checkpointSessionId, checkpoint.id, absPath),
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
      await agent.run(cleanText, cb, abort.signal, attachments);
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
        checkpoints: checkpointsPayload(),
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
