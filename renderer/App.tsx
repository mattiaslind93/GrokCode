import React, { useCallback, useEffect, useRef, useState } from "react";
import type {
  Bootstrap,
  CheckpointInfo,
  ChatMessage,
  ContextInfo,
  GitDiffInfo,
  GitStatusInfo,
  ImageAttachment,
  Mode,
  OutputStyle,
  PendingApproval,
  PermissionMode,
  PlanStep,
  Project,
  ProjectMemoryInfo,
  ReasoningCapability,
  ReasoningEffort,
  SettingsInfo,
  SettingsUpdate,
  Session,
  TranscriptItem,
} from "./types.js";
import { Sidebar } from "./Sidebar.js";
import { ChatArea } from "./ChatArea.js";
import { PlanSidebar } from "./PlanSidebar.js";
import { GitSidebar } from "./GitSidebar.js";
import { ApprovalModal } from "./ApprovalModal.js";
import { SettingsModal } from "./SettingsModal.js";
import { McpModal } from "./McpModal.js";

let seq = 0;
const nid = () => `r${seq++}`;
interface QueuedTurn {
  id: string;
  text: string;
  attachments: ImageAttachment[];
}

const defaultContext: ContextInfo = {
  tokens: 0,
  window: 256000,
  ratio: 0,
  remaining: 256000,
  lastUsage: null,
  source: "estimate",
};

function messagesToItems(messages: ChatMessage[], checkpoints: CheckpointInfo[] = []): TranscriptItem[] {
  const out: TranscriptItem[] = [];
  const checkpointByMessageIndex = new Map(checkpoints.map((checkpoint) => [checkpoint.messageIndex, checkpoint.id]));
  messages.forEach((m, index) => {
    if (m.role === "user") {
      out.push({
        kind: "user",
        id: nid(),
        text: m.content,
        attachments: m.attachments,
        checkpointId: checkpointByMessageIndex.get(index),
      });
    }
    else if (m.role === "assistant") {
      if (m.content.trim()) {
        out.push({
          kind: "assistant",
          id: nid(),
          text: m.content,
          durationMs: m.durationMs,
        });
      }
    } else if (m.role === "tool") {
      const first = m.content.split("\n")[0] ?? "";
      const isErr = /^(Error|User declined|Tool .* threw|Unknown tool)/.test(m.content);
      out.push({
        kind: "tool",
        id: nid(),
        name: m.name ?? "tool",
        summary: first,
        status: isErr ? "error" : "ok",
      });
    }
  });
  return out;
}

function attachLatestCheckpoint(items: TranscriptItem[], checkpoints: CheckpointInfo[]): TranscriptItem[] {
  const latest = [...checkpoints].sort((a, b) => b.createdAt - a.createdAt)[0];
  if (!latest) return items;
  let attached = false;
  return [...items].reverse().map((item) => {
    if (!attached && item.kind === "user" && !item.checkpointId) {
      attached = true;
      return { ...item, checkpointId: latest.id };
    }
    return item;
  }).reverse();
}

function formatTranscript(messages: ChatMessage[]): string {
  return messages
    .map((message) => {
      const name =
        message.role === "user"
          ? "User"
          : message.role === "assistant"
            ? "Assistant"
            : message.name
              ? `Tool (${message.name})`
              : "Tool";
      return `${name}:\n${message.content}`;
    })
    .join("\n\n---\n\n");
}

export function App() {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeProject, setActiveProject] = useState<Project | null>(null);
  const [activeSession, setActiveSession] = useState<Session | null>(null);
  const [mode, setMode] = useState<Mode>("build");
  const [model, setModel] = useState("");
  const [buildModel, setBuildModel] = useState("");
  const [chatModel, setChatModel] = useState("");
  const [outputStyle, setOutputStyle] = useState<OutputStyle>("default");
  const [autoApprove, setAutoApprove] = useState(false);
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("default");
  const [buildReasoning, setBuildReasoning] = useState<ReasoningEffort>("low");
  const [chatReasoning, setChatReasoning] = useState<ReasoningEffort>("low");
  const [buildReasoningCapability, setBuildReasoningCapability] =
    useState<ReasoningCapability>("fixed");
  const [chatReasoningCapability, setChatReasoningCapability] =
    useState<ReasoningCapability>("configurable");
  const [webSearchEnabled, setWebSearchEnabled] = useState(true);

  const [items, setItems] = useState<TranscriptItem[]>([]);
  const [streamingText, setStreamingText] = useState("");
  const [thinking, setThinking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [turnElapsedMs, setTurnElapsedMs] = useState(0);
  const [pending, setPending] = useState<PendingApproval | null>(null);
  const [context, setContext] = useState<ContextInfo>(defaultContext);
  const [compacting, setCompacting] = useState(false);
  const [projectMemory, setProjectMemory] = useState<ProjectMemoryInfo | null>(null);
  const [memoryStatus, setMemoryStatus] = useState<"empty" | "synced" | "updating" | "error">(
    "empty",
  );
  const [plan, setPlan] = useState<PlanStep[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<SettingsInfo | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [gitOpen, setGitOpen] = useState(false);
  const [gitStatus, setGitStatus] = useState<GitStatusInfo | null>(null);
  const [gitDiff, setGitDiff] = useState<GitDiffInfo | null>(null);
  const [gitLoading, setGitLoading] = useState(false);
  const [checkpoints, setCheckpoints] = useState<CheckpointInfo[]>([]);
  const [queuedTurns, setQueuedTurns] = useState<QueuedTurn[]>([]);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [mcpServers, setMcpServers] = useState<string[]>([]);
  const [mcpLoading, setMcpLoading] = useState(false);

  const streamRef = useRef("");
  const turnStartedAtRef = useRef<number | null>(null);
  const activeProjectRef = useRef<Project | null>(null);
  const gitOpenRef = useRef(false);
  const busyRef = useRef(false);
  const queuedTurnsRef = useRef<QueuedTurn[]>([]);
  // Reasoning ("thinking") capture for the in-flight step.
  const reasoningIdRef = useRef<string | null>(null);
  const reasoningTextRef = useRef("");
  const lastReasoningIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeProjectRef.current = activeProject;
  }, [activeProject]);

  useEffect(() => {
    gitOpenRef.current = gitOpen;
  }, [gitOpen]);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    queuedTurnsRef.current = queuedTurns;
  }, [queuedTurns]);

  const finalizeStreaming = useCallback((durationMs?: number) => {
    const t = streamRef.current.trim();
    if (t) {
      setItems((prev) => [
        ...prev,
        {
          kind: "assistant",
          id: nid(),
          text: t,
          ...(durationMs !== undefined ? { durationMs } : {}),
        },
      ]);
    }
    streamRef.current = "";
    setStreamingText("");
  }, []);

  // Close the current reasoning block (the model moved on to output/tools).
  const finalizeReasoning = useCallback(() => {
    const id = reasoningIdRef.current;
    if (id) {
      setItems((prev) =>
        prev.map((it) => (it.kind === "reasoning" && it.id === id ? { ...it, active: false } : it)),
      );
      lastReasoningIdRef.current = id;
    }
    reasoningIdRef.current = null;
    reasoningTextRef.current = "";
  }, []);

  useEffect(() => {
    if (!busy || turnStartedAtRef.current === null) return;
    const tick = () => {
      const startedAt = turnStartedAtRef.current;
      if (startedAt !== null) setTurnElapsedMs(Date.now() - startedAt);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [busy]);

  // Initial bootstrap + event wiring.
  useEffect(() => {
    let unsub: Array<() => void> = [];
    void window.grok.bootstrap().then((b) => {
      setBoot(b);
      setProjects(b.projects);
      setSessions(b.sessions);
      setActiveProject(b.project);
      setActiveSession(b.session);
      setMode(b.mode);
      setModel(b.model);
      setBuildModel(b.buildModel);
      setChatModel(b.chatModel);
      setOutputStyle(b.outputStyle);
      setAutoApprove(b.autoApprove);
      setPermissionMode(b.permissionMode);
      setBuildReasoning(b.buildReasoning);
      setChatReasoning(b.chatReasoning);
      setBuildReasoningCapability(b.buildReasoningCapability);
      setChatReasoningCapability(b.chatReasoningCapability);
      setWebSearchEnabled(b.webSearchEnabled);
      setContext(b.context);
      setProjectMemory(b.memory);
      setMemoryStatus(b.memory?.summary ? "synced" : "empty");
      setPlan(b.plan ?? []);
      setCheckpoints(b.checkpoints ?? []);
      setItems(messagesToItems(b.session.messages, b.checkpoints ?? []));
    });

    const on = window.grok.on;
    unsub.push(
      on("stream:text", ({ delta }) => {
        finalizeReasoning();
        setThinking(false);
        streamRef.current += delta;
        setStreamingText(streamRef.current);
      }),
    );
    unsub.push(
      on("stream:reasoning", ({ delta }) => {
        setThinking(false);
        if (!reasoningIdRef.current) {
          const id = nid();
          reasoningIdRef.current = id;
          reasoningTextRef.current = "";
          setItems((prev) => [...prev, { kind: "reasoning", id, text: "", active: true }]);
        }
        reasoningTextRef.current += delta;
        const id = reasoningIdRef.current;
        const text = reasoningTextRef.current;
        setItems((prev) =>
          prev.map((it) => (it.kind === "reasoning" && it.id === id ? { ...it, text } : it)),
        );
      }),
    );
    unsub.push(
      on("tool:start", ({ id, name, preview, summary }) => {
        finalizeReasoning();
        finalizeStreaming();
        setItems((prev) => [
          ...prev,
          { kind: "tool", id, name, summary: summary ?? "", status: "running", preview },
        ]);
      }),
    );
    unsub.push(
      on("tool:result", ({ id, summary, isError }) => {
        setItems((prev) =>
          prev.map((it) =>
            it.kind === "tool" && it.id === id
              ? { ...it, summary, status: isError ? "error" : "ok" }
              : it,
          ),
        );
      }),
    );
    unsub.push(on("approval:request", ({ id, name, preview }) => setPending({ id, name, preview })));
    unsub.push(
      on("turn:error", ({ message }) =>
        setItems((prev) => [...prev, { kind: "notice", id: nid(), text: message, tone: "error" }]),
      ),
    );
    unsub.push(
      on("turn:done", ({ projects: ps, sessions: ss, context: ctx, plan: pl, checkpoints: cps }) => {
        const durationMs =
          turnStartedAtRef.current === null ? undefined : Date.now() - turnStartedAtRef.current;
        finalizeReasoning();
        finalizeStreaming(durationMs);
        turnStartedAtRef.current = null;
        setTurnElapsedMs(0);
        setThinking(false);
        setBusy(false);
        if (ps) setProjects(ps);
        if (ss) setSessions(ss);
        if (ctx) setContext(ctx);
        if (pl) setPlan(pl);
        if (cps) {
          setCheckpoints(cps);
          setItems((prev) => attachLatestCheckpoint(prev, cps));
        }
        if (gitOpenRef.current) {
          void Promise.all([window.grok.getGitStatus(), window.grok.getGitDiff()]).then(
            ([status, diff]) => {
              setGitStatus(status);
              setGitDiff(diff);
            },
          );
        }
      }),
    );
    unsub.push(on("plan:update", ({ plan: pl }) => pl && setPlan(pl)));
    unsub.push(
      on("usage", ({ usage, context: ctx }) => {
        if (ctx) setContext(ctx);
        // Label the just-finished reasoning block with its real token count.
        const rid = lastReasoningIdRef.current;
        const rt = usage?.reasoningTokens;
        if (rid && rt) {
          setItems((prev) =>
            prev.map((it) =>
              it.kind === "reasoning" && it.id === rid ? { ...it, tokens: rt } : it,
            ),
          );
        }
      }),
    );
    unsub.push(on("memory:start", () => setMemoryStatus("updating")));
    unsub.push(
      on("memory:updated", ({ memory, context: ctx }) => {
        setProjectMemory(memory);
        setMemoryStatus(memory?.summary ? "synced" : "empty");
        if (ctx) setContext(ctx);
      }),
    );
    unsub.push(on("memory:error", () => setMemoryStatus("error")));
    unsub.push(
      on("compact:start", ({ auto }) => {
        setCompacting(true);
        setItems((prev) => [
          ...prev,
          {
            kind: "notice",
            id: nid(),
            text: auto ? "Context window almost full — compacting conversation…" : "Compacting conversation…",
          },
        ]);
      }),
    );
    unsub.push(
      on("compact:done", ({ context: ctx, memory, session, sessions: ss, skipped }) => {
        setCompacting(false);
        if (ctx) setContext(ctx);
        if (memory) {
          setProjectMemory(memory);
          setMemoryStatus(memory.summary ? "synced" : "empty");
        }
        if (session) setActiveSession(session);
        if (ss) setSessions(ss);
        setItems((prev) => [
          ...prev,
          {
            kind: "notice",
            id: nid(),
            text: skipped
              ? "Nothing to compact yet."
              : "Conversation compacted. Context freed.",
          },
        ]);
      }),
    );
    unsub.push(
      on("compact:error", ({ message }) => {
        setCompacting(false);
        setItems((prev) => [
          ...prev,
          { kind: "notice", id: nid(), text: `Compact failed: ${message}`, tone: "error" },
        ]);
      }),
    );
    unsub.push(
      on("compact:skipped", () => {
        setCompacting(false);
      }),
    );
    unsub.push(
      on("session:updated", () => {
        const project = activeProjectRef.current;
        if (project) void window.grok.listSessions(project.id).then(setSessions);
      }),
    );

    return () => unsub.forEach((u) => u());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadInto = useCallback(
    (
      project: Project,
      session: Session,
      projs?: Project[],
      sess?: Session[],
      ctx?: ContextInfo,
      memory?: ProjectMemoryInfo | null,
      planSteps?: PlanStep[],
      checkpointList?: CheckpointInfo[],
    ) => {
      setActiveProject(project);
      setActiveSession(session);
      setMode(session.mode);
      if (projs) setProjects(projs);
      if (sess) setSessions(sess);
      if (ctx) setContext(ctx);
      if (memory !== undefined) {
        setProjectMemory(memory);
        setMemoryStatus(memory?.summary ? "synced" : "empty");
      }
      setPlan(planSteps ?? session.plan ?? []);
      streamRef.current = "";
      setStreamingText("");
      reasoningIdRef.current = null;
      reasoningTextRef.current = "";
      lastReasoningIdRef.current = null;
      turnStartedAtRef.current = null;
      setTurnElapsedMs(0);
      setBusy(false);
      setThinking(false);
      const nextCheckpoints = checkpointList ?? checkpoints;
      setCheckpoints(nextCheckpoints);
      setItems(messagesToItems(session.messages, nextCheckpoints));
    },
    [checkpoints],
  );

  const selectProject = useCallback(
    async (p: Project) => {
      if (p.id === activeProject?.id) return;
      const ss = await window.grok.listSessions(p.id);
      setSessions(ss);
      // open the project's most recent (or a fresh) session
      if (ss[0]) {
        const r = await window.grok.openSession(p.id, ss[0].id);
        if (r) loadInto(r.project, r.session, r.projects, r.sessions, r.context, r.memory, r.plan, r.checkpoints);
      } else {
        const r = await window.grok.createSession(p.id);
        if (r) loadInto(r.project, r.session, undefined, r.sessions, r.context, r.memory, r.plan, r.checkpoints);
      }
    },
    [activeProject?.id, loadInto],
  );

  const openSession = useCallback(
    async (s: Session) => {
      if (s.id === activeSession?.id || !activeProject) return;
      const r = await window.grok.openSession(activeProject.id, s.id);
      if (r) loadInto(r.project, r.session, r.projects, r.sessions, r.context, r.memory, r.plan, r.checkpoints);
    },
    [activeSession?.id, activeProject, loadInto],
  );

  const newChat = useCallback(async () => {
    if (!activeProject) return;
    const r = await window.grok.createSession(activeProject.id);
    if (r) loadInto(r.project, r.session, undefined, r.sessions, r.context, r.memory, r.plan, r.checkpoints);
  }, [activeProject, loadInto]);

  const duplicateChat = useCallback(async () => {
    const r = await window.grok.forkSession();
    if (r) loadInto(r.project, r.session, undefined, r.sessions, r.context, r.memory, r.plan, r.checkpoints);
  }, [loadInto]);

  const addProject = useCallback(async () => {
    const r = await window.grok.addProject();
    if (r) loadInto(r.project, r.session, r.projects, r.sessions, r.context, r.memory, r.plan, r.checkpoints);
  }, [loadInto]);

  const compress = useCallback(() => {
    if (busy || compacting) return;
    setCompacting(true);
    void window.grok.compress().catch((err) => {
      setCompacting(false);
      setItems((prev) => [
        ...prev,
        {
          kind: "notice",
          id: nid(),
          text: `Compact failed: ${(err as Error).message}`,
          tone: "error",
        },
      ]);
    });
  }, [busy, compacting]);

  const send = useCallback(
    (text: string, attachments: ImageAttachment[] = []) => {
      if (busyRef.current) {
        const queued = { id: nid(), text, attachments };
        const nextQueue = [...queuedTurnsRef.current, queued];
        queuedTurnsRef.current = nextQueue;
        setQueuedTurns(nextQueue);
        setItems((prev) => [
          ...prev,
          {
            kind: "notice",
            id: nid(),
            text: `Queued message ${nextQueue.length}.`,
          },
        ]);
        return;
      }
      turnStartedAtRef.current = Date.now();
      setTurnElapsedMs(0);
      setItems((prev) => [
        ...prev,
        {
          kind: "user",
          id: nid(),
          text,
          ...(attachments.length ? { attachments } : {}),
        },
      ]);
      setBusy(true);
      setThinking(true);
      void window.grok.send(text, attachments).catch((err) => {
        turnStartedAtRef.current = null;
        setTurnElapsedMs(0);
        setBusy(false);
        setThinking(false);
        setItems((prev) => [
          ...prev,
          {
            kind: "notice",
            id: nid(),
            text: `Send failed: ${(err as Error).message}`,
            tone: "error",
          },
        ]);
      });
    },
    [],
  );

  useEffect(() => {
    if (busy || queuedTurns.length === 0) return;
    const [nextTurn, ...rest] = queuedTurns;
    queuedTurnsRef.current = rest;
    setQueuedTurns(rest);
    send(nextTurn.text, nextTurn.attachments);
  }, [busy, queuedTurns, send]);

  const refreshGit = useCallback(async () => {
    setGitLoading(true);
    try {
      const [status, diff] = await Promise.all([
        window.grok.getGitStatus(),
        window.grok.getGitDiff(),
      ]);
      setGitStatus(status);
      setGitDiff(diff);
    } catch (err) {
      setGitStatus({
        ok: false,
        branch: "",
        files: [],
        raw: "",
        error: (err as Error).message,
      });
      setGitDiff(null);
    } finally {
      setGitLoading(false);
    }
  }, []);

  const openGit = useCallback(() => {
    setGitOpen(true);
    void refreshGit();
  }, [refreshGit]);

  const refreshMcp = useCallback(async () => {
    setMcpLoading(true);
    try {
      setMcpServers(await window.grok.listMcpServers());
    } finally {
      setMcpLoading(false);
    }
  }, []);

  const openMcp = useCallback(() => {
    setMcpOpen(true);
    void refreshMcp();
  }, [refreshMcp]);

  const rewindCheckpoint = useCallback(
    async (checkpointId: string) => {
      if (busy) return;
      try {
        const r = await window.grok.restoreCheckpoint(checkpointId);
        loadInto(r.project, r.session, undefined, r.sessions, r.context, r.memory, r.plan, r.checkpoints);
        setItems((prev) => [
          ...prev,
          {
            kind: "notice",
            id: nid(),
            text:
              r.skippedFiles.length > 0
                ? `Rewound chat and restored ${r.restoredFiles} file snapshot(s). ${r.skippedFiles.length} large or unsafe file(s) were skipped.`
                : `Rewound chat and restored ${r.restoredFiles} file snapshot(s).`,
          },
        ]);
        if (gitOpenRef.current) void refreshGit();
      } catch (err) {
        setItems((prev) => [
          ...prev,
          {
            kind: "notice",
            id: nid(),
            text: `Rewind failed: ${(err as Error).message}`,
            tone: "error",
          },
        ]);
      }
    },
    [busy, loadInto, refreshGit],
  );

  const reviewChanges = useCallback(() => {
    if (busy) return;
    send("Review the current working tree changes. Focus on bugs, regressions, risky behavior, and missing tests before summarizing.");
  }, [busy, send]);

  const commitChanges = useCallback(() => {
    if (busy) return;
    send("Inspect the current working tree changes, run appropriate checks, stage only the intended changes, and create a focused git commit with a clear message.");
  }, [busy, send]);

  const createPullRequest = useCallback(() => {
    if (busy) return;
    send("Prepare these changes for GitHub: inspect the working tree, ensure a clean focused commit exists, push the current branch if needed, and create a pull request with gh when the repository is configured for it. Ask before any ambiguous destructive step.");
  }, [busy, send]);

  useEffect(() => {
    if (gitOpen) void refreshGit();
  }, [activeProject?.id, gitOpen, refreshGit]);

  const cancel = useCallback(() => void window.grok.cancel(), []);

  const copyTranscript = useCallback(() => {
    if (!activeSession) return;
    void window.grok.copyText(formatTranscript(activeSession.messages));
    setItems((prev) => [
      ...prev,
      { kind: "notice", id: nid(), text: "Transcript copied." },
    ]);
  }, [activeSession]);

  const changeMode = useCallback(async (m: Mode) => {
    const r = await window.grok.setMode(m);
    setMode(r.mode);
    setModel(r.model);
    setContext(r.context);
  }, []);

  const changeModel = useCallback(
    async (id: string) => {
      try {
        const r = await window.grok.setModel(mode, id);
        setBuildModel(r.buildModel);
        setChatModel(r.chatModel);
        setModel(r.model);
        setBuildReasoning(r.buildReasoning);
        setChatReasoning(r.chatReasoning);
        setBuildReasoningCapability(r.buildReasoningCapability);
        setChatReasoningCapability(r.chatReasoningCapability);
        setWebSearchEnabled(r.webSearchEnabled);
        setContext(r.context);
      } catch (err) {
        setItems((prev) => [
          ...prev,
          {
            kind: "notice",
            id: nid(),
            text: `Model change failed: ${(err as Error).message}`,
            tone: "error",
          },
        ]);
      }
    },
    [mode],
  );

  // Approve the plan from plan mode: switch to build and execute it.
  const approvePlan = useCallback(async () => {
    if (busy) return;
    const r = await window.grok.setMode("build");
    setMode(r.mode);
    setModel(r.model);
    setContext(r.context);
    send(
      "The plan is approved. Implement it now, marking each step in_progress and then done in the checklist as you complete it.",
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  const changeReasoning = useCallback(async (effort: ReasoningEffort) => {
    // Plan mode shares the build model's reasoning setting.
    const target: Mode = mode === "chat" ? "chat" : "build";
    const r = await window.grok.setReasoning(target, effort);
    setModel(r.model);
    setBuildReasoning(r.buildReasoning);
    setChatReasoning(r.chatReasoning);
    setBuildReasoningCapability(r.buildReasoningCapability);
    setChatReasoningCapability(r.chatReasoningCapability);
    setWebSearchEnabled(r.webSearchEnabled);
    setContext(r.context);
  }, [mode]);

  const changeOutputStyle = useCallback(async (style: OutputStyle) => {
    const r = await window.grok.setOutputStyle(style);
    setOutputStyle(r.outputStyle);
    setContext(r.context);
    setSettings((prev) => (prev ? { ...prev, outputStyle: r.outputStyle } : prev));
  }, []);

  const changePermissionMode = useCallback(async (next: PermissionMode) => {
    const r = await window.grok.setPermissionMode(next);
    setPermissionMode(r.permissionMode);
    setAutoApprove(r.autoApprove);
    setSettings((prev) =>
      prev ? { ...prev, permissionMode: r.permissionMode, autoApprove: r.autoApprove } : prev,
    );
  }, []);

  const openSettings = useCallback(async () => {
    try {
      setSettingsError("");
      const next = await window.grok.getSettings();
      setSettings(next);
      setSettingsOpen(true);
    } catch (err) {
      setItems((prev) => [
        ...prev,
        {
          kind: "notice",
          id: nid(),
          text: `Settings failed: ${(err as Error).message}`,
          tone: "error",
        },
      ]);
    }
  }, []);

  const saveSettings = useCallback(
    async (patch: SettingsUpdate) => {
      setSettingsSaving(true);
      setSettingsError("");
      try {
        const r = await window.grok.updateSettings(patch);
        setSettings(r.settings);
        setBoot((prev) => (prev ? { ...prev, hasKey: r.settings.apiKeyConfigured } : prev));
        setBuildModel(r.settings.buildModel);
        setChatModel(r.settings.chatModel);
        setOutputStyle(r.settings.outputStyle);
        setAutoApprove(r.settings.autoApprove);
        setPermissionMode(r.settings.permissionMode);
        setModel(r.model);
        setBuildReasoning(r.buildReasoning);
        setChatReasoning(r.chatReasoning);
        setBuildReasoningCapability(r.buildReasoningCapability);
        setChatReasoningCapability(r.chatReasoningCapability);
        setWebSearchEnabled(r.webSearchEnabled);
        setContext(r.context);
        setSettingsOpen(false);
      } catch (err) {
        setSettingsError((err as Error).message);
      } finally {
        setSettingsSaving(false);
      }
    },
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const command = e.metaKey || e.ctrlKey;
      if (!command || e.altKey) return;

      const key = e.key.toLowerCase();
      if (key === "n") {
        e.preventDefault();
        void newChat();
      } else if (key === ",") {
        e.preventDefault();
        void openSettings();
      } else if (key === "l") {
        e.preventDefault();
        window.dispatchEvent(new Event("grok:focus-composer"));
      } else if (key === "1") {
        e.preventDefault();
        void changeMode("build");
      } else if (key === "2") {
        e.preventDefault();
        void changeMode("plan");
      } else if (key === "3") {
        e.preventDefault();
        void changeMode("chat");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [changeMode, newChat, openSettings]);

  const onDecision = useCallback(
    (d: "yes" | "no" | "always") => {
      if (!pending) return;
      void window.grok.respondApproval(pending.id, d);
      setPending(null);
    },
    [pending],
  );

  if (!boot || !activeProject || !activeSession) {
    return (
      <div className="app">
        <div className="center-state">
          <h2>GrokCode</h2>
          <div>Starting…</div>
        </div>
      </div>
    );
  }

  if (!boot.hasKey) {
    return (
      <div className="app">
        <div className="center-state">
          <h2>No API key</h2>
          <div>
            Add your xAI API key to start using GrokCode.
          </div>
          <button type="button" className="center-action" onClick={openSettings}>
            Open Settings
          </button>
        </div>
        {settingsOpen && (
          <SettingsModal
            settings={settings}
            saving={settingsSaving}
            error={settingsError}
            onClose={() => setSettingsOpen(false)}
            onSave={saveSettings}
          />
        )}
      </div>
    );
  }

  return (
    <div className="app">
      <Sidebar
        projects={projects}
        sessions={sessions}
        activeProjectId={activeProject.id}
        activeSessionId={activeSession.id}
        permissionMode={permissionMode}
        projectMemory={projectMemory}
        memoryStatus={memoryStatus}
        onSelectProject={selectProject}
        onOpenSession={openSession}
        onNewChat={newChat}
        onForkSession={duplicateChat}
        onAddProject={addProject}
        onOpenSettings={openSettings}
        onOpenGit={openGit}
        onOpenMcp={openMcp}
        onSetPermissionMode={changePermissionMode}
      />
      <ChatArea
        projectName={activeProject.name}
        chatTitle={activeSession.title}
        mode={mode}
        model={mode === "chat" ? chatModel || model : buildModel || model}
        reasoning={mode === "chat" ? chatReasoning : buildReasoning}
        reasoningCapability={
          mode === "chat" ? chatReasoningCapability : buildReasoningCapability
        }
        webSearchEnabled={webSearchEnabled}
        items={items}
        streamingText={streamingText}
        activeDurationMs={busy ? turnElapsedMs : undefined}
        thinking={thinking}
        busy={busy}
        context={context}
        compacting={compacting}
        projectMemory={projectMemory}
        memoryStatus={memoryStatus}
        onSend={send}
        onCancel={cancel}
        onSetMode={changeMode}
        onSetModel={changeModel}
        onSetReasoning={changeReasoning}
        outputStyle={outputStyle}
        onSetOutputStyle={changeOutputStyle}
        onCopyTranscript={copyTranscript}
        onCompress={compress}
        onRewindCheckpoint={rewindCheckpoint}
        queuedCount={queuedTurns.length}
      />
      {(mode === "plan" || plan.length > 0) && (
        <PlanSidebar plan={plan} mode={mode} busy={busy} onApprove={approvePlan} />
      )}
      {gitOpen && (
        <GitSidebar
          status={gitStatus}
          diff={gitDiff}
          loading={gitLoading}
          busy={busy}
          onRefresh={refreshGit}
          onReview={reviewChanges}
          onCommit={commitChanges}
          onPullRequest={createPullRequest}
          onClose={() => setGitOpen(false)}
        />
      )}
      {pending && <ApprovalModal pending={pending} onDecision={onDecision} />}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          saving={settingsSaving}
          error={settingsError}
          onClose={() => setSettingsOpen(false)}
          onSave={saveSettings}
        />
      )}
      {mcpOpen && (
        <McpModal
          servers={mcpServers}
          loading={mcpLoading}
          onRefresh={refreshMcp}
          onClose={() => setMcpOpen(false)}
        />
      )}
    </div>
  );
}
