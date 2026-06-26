import { execa, type Subprocess } from "execa";
import { z } from "zod";
import type { Tool } from "./types.js";
import { truncate } from "./util.js";
import { scrubSecrets } from "../security/secrets.js";
import { shellCircuitBreaker } from "./bash.js";

const MAX_LOG_CHARS = 80_000;

interface BackgroundJob {
  id: string;
  command: string;
  cwd: string;
  startedAt: number;
  status: "running" | "exited" | "error" | "stopped";
  exitCode?: number;
  output: string;
  process: Subprocess;
}

const jobs = new Map<string, BackgroundJob>();
let jobCounter = 0;

function nextJobId(): string {
  jobCounter += 1;
  return `bg_${Date.now().toString(36)}${jobCounter.toString(36)}`;
}

function appendOutput(job: BackgroundJob, chunk: string): void {
  job.output += scrubSecrets(chunk);
  if (job.output.length > MAX_LOG_CHARS) {
    job.output = job.output.slice(job.output.length - MAX_LOG_CHARS);
  }
}

function jobSummary(job: BackgroundJob): string {
  const age = Math.max(0, Math.round((Date.now() - job.startedAt) / 1000));
  const exit = job.exitCode === undefined ? "" : ` exit=${job.exitCode}`;
  return `${job.id} ${job.status}${exit} ${age}s: ${scrubSecrets(job.command)}`;
}

const startSchema = z.object({
  command: z.string().describe("The shell command to run in the background."),
});

export const startBackgroundBashTool: Tool<typeof startSchema> = {
  name: "start_background_bash",
  description:
    "Start a long-running shell command in the project directory without blocking the agent turn. Use for dev servers, watchers, or long local jobs.",
  schema: startSchema,
  requiresApproval: true,
  async preview(args) {
    return { kind: "command", command: args.command };
  },
  async run(args, ctx) {
    const blocked = shellCircuitBreaker(args.command);
    if (blocked) {
      const safeCommand = scrubSecrets(args.command);
      return {
        output: `Blocked unsafe command: ${blocked}\nCommand: ${safeCommand}`,
        summary: `$ ${safeCommand} (blocked)`,
        isError: true,
      };
    }

    try {
      const id = nextJobId();
      const subprocess = execa(args.command, {
        cwd: ctx.cwd,
        shell: true,
        reject: false,
        all: true,
        buffer: false,
      });
      const job: BackgroundJob = {
        id,
        command: args.command,
        cwd: ctx.cwd,
        startedAt: Date.now(),
        status: "running",
        output: "",
        process: subprocess,
      };
      jobs.set(id, job);

      subprocess.all?.on("data", (chunk) => appendOutput(job, chunk.toString()));
      subprocess
        .then((result) => {
          job.exitCode = result.exitCode ?? 0;
          if (job.status === "running") job.status = "exited";
        })
        .catch((err) => {
          job.status = "error";
          appendOutput(job, `\n${(err as Error).message}`);
        });

      return {
        output: `Started background job ${id}\nCommand: ${scrubSecrets(args.command)}`,
        summary: `Started ${id}`,
      };
    } catch (err) {
      return {
        output: `Error starting background command: ${(err as Error).message}`,
        summary: `$ ${scrubSecrets(args.command)} (failed)`,
        isError: true,
      };
    }
  },
};

const readSchema = z.object({
  job_id: z.string().optional().describe("Background job id. Omit to list all jobs."),
});

export const readBackgroundBashTool: Tool<typeof readSchema> = {
  name: "read_background_bash",
  description:
    "Read output from a background shell job, or list all background jobs when job_id is omitted.",
  schema: readSchema,
  requiresApproval: false,
  async run(args) {
    if (!args.job_id) {
      const list = [...jobs.values()].map(jobSummary).join("\n") || "No background jobs.";
      return { output: list, summary: "Listed background jobs" };
    }

    const job = jobs.get(args.job_id);
    if (!job) return { output: `No background job found: ${args.job_id}`, isError: true };
    const output = job.output.trim() || "(no output yet)";
    return {
      output: truncate(`${jobSummary(job)}\n\n${output}`),
      summary: `${job.id} ${job.status}`,
      isError: job.status === "error",
    };
  },
};

const stopSchema = z.object({
  job_id: z.string().describe("Background job id to stop."),
});

export const stopBackgroundBashTool: Tool<typeof stopSchema> = {
  name: "stop_background_bash",
  description: "Stop a running background shell job.",
  schema: stopSchema,
  requiresApproval: false,
  async run(args) {
    const job = jobs.get(args.job_id);
    if (!job) return { output: `No background job found: ${args.job_id}`, isError: true };
    if (job.status !== "running") {
      return { output: `${job.id} is already ${job.status}.`, summary: `${job.id} ${job.status}` };
    }
    job.status = "stopped";
    job.process.kill("SIGTERM");
    setTimeout(() => {
      if (job.process.exitCode === null) job.process.kill("SIGKILL");
    }, 5_000);
    return {
      output: `Stopped background job ${job.id}.`,
      summary: `Stopped ${job.id}`,
    };
  },
};
