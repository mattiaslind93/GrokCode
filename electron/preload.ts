import { clipboard, contextBridge, ipcRenderer } from "electron";

const api = {
  // request/response
  bootstrap: () => ipcRenderer.invoke("app:bootstrap"),
  listProjects: () => ipcRenderer.invoke("projects:list"),
  listSessions: (projectId: string) => ipcRenderer.invoke("sessions:list", projectId),
  addProject: (path?: string) => ipcRenderer.invoke("projects:add", path),
  openSession: (projectId: string, sessionId: string) =>
    ipcRenderer.invoke("session:open", projectId, sessionId),
  createSession: (projectId: string) => ipcRenderer.invoke("session:create", projectId),
  setMode: (mode: "build" | "chat") => ipcRenderer.invoke("mode:set", mode),
  toggleAutoApprove: () => ipcRenderer.invoke("autoApprove:toggle"),
  setModel: (mode: "build" | "chat", id: string) =>
    ipcRenderer.invoke("model:set", mode, id),
  setReasoning: (mode: "build" | "chat", effort: string) =>
    ipcRenderer.invoke("reasoning:set", mode, effort),
  send: (text: string) => ipcRenderer.invoke("turn:send", text),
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
