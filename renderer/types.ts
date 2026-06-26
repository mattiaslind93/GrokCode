export type Mode = "build" | "plan" | "chat";
export type ReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh";
export type ReasoningCapability = "configurable" | "fixed" | "multi-agent" | "none";
export type PermissionMode = "default" | "acceptEdits" | "bypass";
export type OutputStyle = "default" | "concise" | "explanatory" | "review";

export type PlanStatus = "pending" | "in_progress" | "done";
export interface PlanStep {
  id: string;
  text: string;
  status: PlanStatus;
}

export interface ImageAttachment {
  id: string;
  name: string;
  mimeType: "image/png" | "image/jpeg";
  dataUrl: string;
  size: number;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  lastSessionId?: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  durationMs?: number;
  attachments?: ImageAttachment[];
}

export interface Session {
  id: string;
  projectId: string;
  title: string;
  mode: Mode;
  updatedAt: number;
  messages: ChatMessage[];
  plan?: PlanStep[];
}

export interface ApprovalPreview {
  kind: "diff" | "command" | "none";
  path?: string;
  oldText?: string;
  newText?: string;
  command?: string;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens?: number;
  cachedTokens?: number;
  costInUsdTicks?: number;
}

export interface ContextInfo {
  tokens: number;
  window: number;
  ratio: number;
  remaining: number;
  lastUsage?: TokenUsage | null;
  source?: "api" | "estimate";
  accountTokens?: number;
  accountCostUsd?: number;
  accountBudgetUsd?: number;
  accountRatio?: number;
}

export interface ProjectMemoryInfo {
  projectId: string;
  summary: string;
  updatedAt: number;
  sourceSessionId?: string;
  sourceSessionTitle?: string;
  messageCount: number;
}

export interface SettingsInfo {
  apiKeyConfigured: boolean;
  apiKeyPreview: string;
  baseUrl: string;
  buildModel: string;
  chatModel: string;
  buildReasoning: ReasoningEffort;
  chatReasoning: ReasoningEffort;
  buildReasoningCapability: ReasoningCapability;
  chatReasoningCapability: ReasoningCapability;
  creditBudgetUsd: number;
  autoApprove: boolean;
  permissionMode: PermissionMode;
  outputStyle: OutputStyle;
  webSearchEnabled: boolean;
}

export interface SettingsUpdate {
  apiKey?: string;
  baseUrl?: string;
  buildModel?: string;
  chatModel?: string;
  buildReasoning?: ReasoningEffort;
  chatReasoning?: ReasoningEffort;
  creditBudgetUsd?: number;
  autoApprove?: boolean;
  permissionMode?: PermissionMode;
  outputStyle?: OutputStyle;
}

export interface SlashCommand {
  name: string;
  title: string;
  description: string;
  body: string;
  source: "built-in" | "project" | "user";
}

export interface GitStatusInfo {
  ok: boolean;
  branch: string;
  files: string[];
  raw: string;
  error: string;
}

export interface GitDiffInfo {
  ok: boolean;
  diff: string;
  truncated: boolean;
  error: string;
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

export interface Bootstrap {
  hasKey: boolean;
  project: Project;
  session: Session;
  projects: Project[];
  sessions: Session[];
  mode: Mode;
  model: string;
  autoApprove: boolean;
  permissionMode: PermissionMode;
  buildModel: string;
  chatModel: string;
  outputStyle: OutputStyle;
  buildReasoning: ReasoningEffort;
  chatReasoning: ReasoningEffort;
  buildReasoningCapability: ReasoningCapability;
  chatReasoningCapability: ReasoningCapability;
  webSearchEnabled: boolean;
  context: ContextInfo;
  memory: ProjectMemoryInfo | null;
  plan: PlanStep[];
  checkpoints: CheckpointInfo[];
}

export type TranscriptItem =
  | {
      kind: "user";
      id: string;
      text: string;
      attachments?: ImageAttachment[];
      checkpointId?: string;
    }
  | { kind: "assistant"; id: string; text: string; durationMs?: number }
  | { kind: "reasoning"; id: string; text: string; active: boolean; tokens?: number }
  | {
      kind: "tool";
      id: string;
      name: string;
      summary: string;
      status: "running" | "ok" | "error";
      preview?: ApprovalPreview;
    }
  | { kind: "notice"; id: string; text: string; tone?: "info" | "error" };

export interface PendingApproval {
  id: string;
  name: string;
  preview: ApprovalPreview;
}

export interface GrokApi {
  bootstrap: () => Promise<Bootstrap>;
  listProjects: () => Promise<Project[]>;
  listSessions: (projectId: string) => Promise<Session[]>;
  suggestFiles: (query: string) => Promise<string[]>;
  listCommands: () => Promise<SlashCommand[]>;
  listMcpServers: () => Promise<string[]>;
  getGitStatus: () => Promise<GitStatusInfo>;
  getGitDiff: () => Promise<GitDiffInfo>;
  listCheckpoints: () => Promise<CheckpointInfo[]>;
  restoreCheckpoint: (
    checkpointId: string,
  ) => Promise<{
    project: Project;
    session: Session;
    sessions: Session[];
    context: ContextInfo;
    memory: ProjectMemoryInfo | null;
    plan: PlanStep[];
    checkpoints: CheckpointInfo[];
    restoredFiles: number;
    skippedFiles: string[];
  }>;
  addProject: (
    path?: string,
  ) => Promise<{
    project: Project;
    projects: Project[];
    sessions: Session[];
    session: Session;
    context: ContextInfo;
    memory: ProjectMemoryInfo | null;
    plan: PlanStep[];
    checkpoints: CheckpointInfo[];
  } | null>;
  openSession: (
    projectId: string,
    sessionId: string,
  ) => Promise<{
    project: Project;
    session: Session;
    projects: Project[];
    sessions: Session[];
    context: ContextInfo;
    memory: ProjectMemoryInfo | null;
    plan: PlanStep[];
    checkpoints: CheckpointInfo[];
  } | null>;
  createSession: (
    projectId: string,
  ) => Promise<{
    project: Project;
    session: Session;
    sessions: Session[];
    context: ContextInfo;
    memory: ProjectMemoryInfo | null;
    plan: PlanStep[];
    checkpoints: CheckpointInfo[];
  } | null>;
  forkSession: () => Promise<{
    project: Project;
    session: Session;
    sessions: Session[];
    context: ContextInfo;
    memory: ProjectMemoryInfo | null;
    plan: PlanStep[];
    checkpoints: CheckpointInfo[];
  } | null>;
  setMode: (mode: Mode) => Promise<{ mode: Mode; model: string; context: ContextInfo }>;
  toggleAutoApprove: () => Promise<boolean>;
  setPermissionMode: (
    mode: PermissionMode,
  ) => Promise<{ permissionMode: PermissionMode; autoApprove: boolean }>;
  getSettings: () => Promise<SettingsInfo>;
  updateSettings: (
    settings: SettingsUpdate,
  ) => Promise<{
    settings: SettingsInfo;
    model: string;
    buildReasoning: ReasoningEffort;
    chatReasoning: ReasoningEffort;
    buildReasoningCapability: ReasoningCapability;
    chatReasoningCapability: ReasoningCapability;
    webSearchEnabled: boolean;
    context: ContextInfo;
  }>;
  setModel: (
    mode: Mode,
    id: string,
  ) => Promise<{
    buildModel: string;
    chatModel: string;
    model: string;
    buildReasoning: ReasoningEffort;
    chatReasoning: ReasoningEffort;
    buildReasoningCapability: ReasoningCapability;
    chatReasoningCapability: ReasoningCapability;
    webSearchEnabled: boolean;
    context: ContextInfo;
  }>;
  setReasoning: (
    mode: Mode,
    effort: ReasoningEffort,
  ) => Promise<{
    model: string;
    buildReasoning: ReasoningEffort;
    chatReasoning: ReasoningEffort;
    buildReasoningCapability: ReasoningCapability;
    chatReasoningCapability: ReasoningCapability;
    webSearchEnabled: boolean;
    context: ContextInfo;
  }>;
  setOutputStyle: (
    style: OutputStyle,
  ) => Promise<{
    outputStyle: OutputStyle;
    context: ContextInfo;
  }>;
  send: (text: string, attachments?: ImageAttachment[]) => Promise<void>;
  cancel: () => Promise<void>;
  compress: () => Promise<void>;
  copyText: (text: string) => Promise<void>;
  respondApproval: (id: string, decision: "yes" | "no" | "always") => Promise<void>;
  on: (channel: string, listener: (payload: any) => void) => () => void;
}

declare global {
  interface Window {
    grok: GrokApi;
  }
}
