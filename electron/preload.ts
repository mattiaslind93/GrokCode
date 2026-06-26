import { clipboard, contextBridge, ipcRenderer } from "electron";

const api = {
  // request/response
  bootstrap: () => ipcRenderer.invoke("app:bootstrap"),
  listProjects: () => ipcRenderer.invoke("projects:list"),
  listSessions: (projectId: string) => ipcRenderer.invoke("sessions:list", projectId),
  suggestFiles: (query: string) => ipcRenderer.invoke("files:suggest", query),
  listCommands: () => ipcRenderer.invoke("commands:list"),
  listMcpServers: () => ipcRenderer.invoke("mcp:servers"),
  getGitStatus: () => ipcRenderer.invoke("git:status"),
  getGitDiff: () => ipcRenderer.invoke("git:diff"),
  listCheckpoints: () => ipcRenderer.invoke("checkpoints:list"),
  restoreCheckpoint: (checkpointId: string) =>
    ipcRenderer.invoke("checkpoint:restore", checkpointId),
  addProject: (path?: string) => ipcRenderer.invoke("projects:add", path),
  openSession: (projectId: string, sessionId: string) =>
    ipcRenderer.invoke("session:open", projectId, sessionId),
  createSession: (projectId: string) => ipcRenderer.invoke("session:create", projectId),
  forkSession: () => ipcRenderer.invoke("session:fork"),
  setMode: (mode: "build" | "plan" | "chat") => ipcRenderer.invoke("mode:set", mode),
  toggleAutoApprove: () => ipcRenderer.invoke("autoApprove:toggle"),
  setPermissionMode: (mode: "default" | "acceptEdits" | "bypass") =>
    ipcRenderer.invoke("permission:set", mode),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  updateSettings: (settings: Record<string, unknown>) =>
    ipcRenderer.invoke("settings:update", settings),
  setModel: (mode: "build" | "plan" | "chat", id: string) =>
    ipcRenderer.invoke("model:set", mode, id),
  setReasoning: (mode: "build" | "chat", effort: string) =>
    ipcRenderer.invoke("reasoning:set", mode, effort),
  setOutputStyle: (style: "default" | "concise" | "explanatory" | "review") =>
    ipcRenderer.invoke("outputStyle:set", style),
  send: (text: string, attachments?: unknown[]) =>
    ipcRenderer.invoke("turn:send", text, attachments),
  cancel: () => ipcRenderer.invoke("turn:cancel"),
  compress: () => ipcRenderer.invoke("chat:compress"),
  copyText: async (text: string) => {
    clipboard.writeText(String(text ?? ""));
  },
  respondApproval: (id: string, decision: "yes" | "no" | "always") =>
    ipcRenderer.invoke("approval:respond", id, decision),

  // events (main -> renderer) — restricted to known channel prefixes.
  on: (channel: string, listener: (payload: any) => void) => {
    const allowed = ["stream:", "tool:", "approval:", "turn:", "usage", "memory:", "compact:", "session:", "plan:"];
    if (!allowed.some((p) => channel === p || channel.startsWith(p))) {
      throw new Error(`channel not allowed: ${channel}`);
    }
    const wrapped = (_e: unknown, payload: any) => listener(payload);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
};

contextBridge.exposeInMainWorld("grok", api);

export type GrokApi = typeof api;
