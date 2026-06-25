export type Mode = "build" | "plan" | "chat";
export type ReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh";
export type ReasoningCapability = "configurable" | "fixed" | "multi-agent" | "none";

export type PlanStatus = "pending" | "in_progress" | "done";
export interface PlanStep {
  id: string;
  text: string;
  status: PlanStatus;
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

export interface Bootstrap {
  hasKey: boolean;
  project: Project;
  session: Session;
  projects: Project[];
  sessions: Session[];
  mode: Mode;
  model: string;
  autoApprove: boolean;
  buildModel: string;
  chatModel: string;
  buildReasoning: ReasoningEffort;
  chatReasoning: ReasoningEffort;
  buildReasoningCapability: ReasoningCapability;
  chatReasoningCapability: ReasoningCapability;
  webSearchEnabled: boolean;
  context: ContextInfo;
  memory: ProjectMemoryInfo | null;
  plan: PlanStep[];
}

export type TranscriptItem =
  | { kind: "user"; id: string; text: string }
  | { kind: "assistant"; id: string; text: string }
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
  } | null>;
  setMode: (mode: Mode) => Promise<{ mode: Mode; model: string; context: ContextInfo }>;
  toggleAutoApprove: () => Promise<boolean>;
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
  send: (text: string) => Promise<void>;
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
