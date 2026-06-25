import React, { useCallback, useEffect, useRef, useState } from "react";
import type {
  Bootstrap,
  ChatMessage,
  ContextInfo,
  Mode,
  PendingApproval,
  PlanStep,
  Project,
  ProjectMemoryInfo,
  ReasoningCapability,
  ReasoningEffort,
  Session,
  TranscriptItem,
} from "./types.js";
import { Sidebar } from "./Sidebar.js";
import { ChatArea } from "./ChatArea.js";
import { PlanSidebar } from "./PlanSidebar.js";
import { ApprovalModal } from "./ApprovalModal.js";

let seq = 0;
const nid = () => `r${seq++}`;
const defaultContext: ContextInfo = {
  tokens: 0,
  window: 256000,
  ratio: 0,
  remaining: 256000,
  lastUsage: null,
  source: "estimate",
};

function messagesToItems(messages: ChatMessage[]): TranscriptItem[] {
  const out: TranscriptItem[] = [];
  for (const m of messages) {
    if (m.role === "user") out.push({ kind: "user", id: nid(), text: m.content });
    else if (m.role === "assistant") {
      if (m.content.trim()) out.push({ kind: "assistant", id: nid(), text: m.content });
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
  }
  return out;
}

export function App() {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeProject, setActiveProject] = useState<Project | null>(null);
  const [activeSession, setActiveSession] = useState<Session | null>(null);
  const [mode, setMode] = useState<Mode>("build");
  const [model, setModel] = useState("");
  const [autoApprove, setAutoApprove] = useState(false);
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
  const [pending, setPending] = useState<PendingApproval | null>(null);
  const [context, setContext] = useState<ContextInfo>(defaultContext);
  const [compacting, setCompacting] = useState(false);
  const [projectMemory, setProjectMemory] = useState<ProjectMemoryInfo | null>(null);
  const [memoryStatus, setMemoryStatus] = useState<"empty" | "synced" | "updating" | "error">(
    "empty",
  );
  const [plan, setPlan] = useState<PlanStep[]>([]);

  const streamRef = useRef("");
  const activeProjectRef = useRef<Project | null>(null);
  // Reasoning ("thinking") capture for the in-flight step.
  const reasoningIdRef = useRef<string | null>(null);
  const reasoningTextRef = useRef("");
  const lastReasoningIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeProjectRef.current = activeProject;
  }, [activeProject]);

  const finalizeStreaming = useCallback(() => {
    const t = streamRef.current.trim();
    if (t) setItems((prev) => [...prev, { kind: "assistant", id: nid(), text: t }]);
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
      setAutoApprove(b.autoApprove);
      setBuildReasoning(b.buildReasoning);
      setChatReasoning(b.chatReasoning);
      setBuildReasoningCapability(b.buildReasoningCapability);
      setChatReasoningCapability(b.chatReasoningCapability);
      setWebSearchEnabled(b.webSearchEnabled);
      setContext(b.context);
      setProjectMemory(b.memory);
      setMemoryStatus(b.memory?.summary ? "synced" : "empty");
      setPlan(b.plan ?? []);
      setItems(messagesToItems(b.session.messages));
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
      on("turn:done", ({ projects: ps, sessions: ss, context: ctx, plan: pl }) => {
        finalizeReasoning();
        finalizeStreaming();
        setThinking(false);
        setBusy(false);
        if (ps) setProjects(ps);
        if (ss) setSessions(ss);
        if (ctx) setContext(ctx);
        if (pl) setPlan(pl);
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
      setItems(messagesToItems(session.messages));
    },
    [],
  );

  const selectProject = useCallback(
    async (p: Project) => {
      if (p.id === activeProject?.id) return;
      const ss = await window.grok.listSessions(p.id);
      setSessions(ss);
      // open the project's most recent (or a fresh) session
      if (ss[0]) {
        const r = await window.grok.openSession(p.id, ss[0].id);
        if (r) loadInto(r.project, r.session, r.projects, r.sessions, r.context, r.memory, r.plan);
      } else {
        const r = await window.grok.createSession(p.id);
        if (r) loadInto(r.project, r.session, undefined, r.sessions, r.context, r.memory, r.plan);
      }
    },
    [activeProject?.id, loadInto],
  );

  const openSession = useCallback(
    async (s: Session) => {
      if (s.id === activeSession?.id || !activeProject) return;
      const r = await window.grok.openSession(activeProject.id, s.id);
      if (r) loadInto(r.project, r.session, r.projects, r.sessions, r.context, r.memory, r.plan);
    },
    [activeSession?.id, activeProject, loadInto],
  );

  const newChat = useCallback(async () => {
    if (!activeProject) return;
    const r = await window.grok.createSession(activeProject.id);
    if (r) loadInto(r.project, r.session, undefined, r.sessions, r.context, r.memory, r.plan);
  }, [activeProject, loadInto]);

  const addProject = useCallback(async () => {
    const r = await window.grok.addProject();
    if (r) loadInto(r.project, r.session, r.projects, r.sessions, r.context, r.memory, r.plan);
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
    (text: string) => {
      setItems((prev) => [...prev, { kind: "user", id: nid(), text }]);
      setBusy(true);
      setThinking(true);
      void window.grok.send(text);
    },
    [],
  );

  const cancel = useCallback(() => void window.grok.cancel(), []);

  const changeMode = useCallback(async (m: Mode) => {
    const r = await window.grok.setMode(m);
    setMode(r.mode);
    setModel(r.model);
    setContext(r.context);
  }, []);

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

  const toggleApprove = useCallback(async () => {
    const on = await window.grok.toggleAutoApprove();
    setAutoApprove(on);
  }, []);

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
            Set <code>XAI_API_KEY</code> in your environment or <code>~/.grokcode/config.json</code> and reopen GrokCode.
          </div>
        </div>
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
        autoApprove={autoApprove}
        projectMemory={projectMemory}
        memoryStatus={memoryStatus}
        onSelectProject={selectProject}
        onOpenSession={openSession}
        onNewChat={newChat}
        onAddProject={addProject}
        onToggleApprove={toggleApprove}
      />
      <ChatArea
        projectName={activeProject.name}
        chatTitle={activeSession.title}
        mode={mode}
        model={model}
        reasoning={mode === "chat" ? chatReasoning : buildReasoning}
        reasoningCapability={
          mode === "chat" ? chatReasoningCapability : buildReasoningCapability
        }
        webSearchEnabled={webSearchEnabled}
        items={items}
        streamingText={streamingText}
        thinking={thinking}
        busy={busy}
        context={context}
        compacting={compacting}
        projectMemory={projectMemory}
        memoryStatus={memoryStatus}
        onSend={send}
        onCancel={cancel}
        onSetMode={changeMode}
        onSetReasoning={changeReasoning}
        onCompress={compress}
      />
      {(mode === "plan" || plan.length > 0) && (
        <PlanSidebar plan={plan} mode={mode} busy={busy} onApprove={approvePlan} />
      )}
      {pending && <ApprovalModal pending={pending} onDecision={onDecision} />}
    </div>
  );
}
