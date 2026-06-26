import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { homedir } from "node:os";

export interface SlashCommand {
  name: string;
  title: string;
  description: string;
  body: string;
  source: "built-in" | "project" | "user";
}

const BUILT_INS: SlashCommand[] = [
  {
    name: "init",
    title: "Create project instructions",
    description: "Analyze the repo and create or update GROKCODE.md.",
    body:
      "Analyze this repository and create or update GROKCODE.md with concise project instructions, architecture notes, build/test commands, and coding conventions. Read relevant files first.",
    source: "built-in",
  },
  {
    name: "review",
    title: "Review current changes",
    description: "Review the working tree for bugs, regressions, risks, and missing tests.",
    body:
      "Review the current working tree changes. Prioritize bugs, behavioral regressions, security issues, and missing tests. Do not make changes unless I explicitly ask.\n\n$ARGUMENTS",
    source: "built-in",
  },
  {
    name: "commit",
    title: "Commit current work",
    description: "Inspect changes, verify them, and create a focused git commit.",
    body:
      "Inspect the current changes, run appropriate checks, then create a focused git commit with a clear commit message.\n\n$ARGUMENTS",
    source: "built-in",
  },
];

function titleFromBody(name: string, body: string): { title: string; description: string } {
  const lines = body.split("\n").map((line) => line.trim()).filter(Boolean);
  const heading = lines.find((line) => line.startsWith("# "));
  const title = heading?.replace(/^#\s+/, "").trim() || name;
  const description = lines.find((line) => !line.startsWith("#")) ?? "";
  return { title, description: description.slice(0, 160) };
}

function loadDir(dir: string, source: "project" | "user"): SlashCommand[] {
  if (!existsSync(dir)) return [];
  const commands: SlashCommand[] = [];
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith(".md")) continue;
    const path = join(dir, file);
    try {
      if (!statSync(path).isFile()) continue;
      const body = readFileSync(path, "utf8").trim();
      if (!body) continue;
      const name = basename(file, ".md").replace(/[^a-zA-Z0-9_-]/g, "-");
      const { title, description } = titleFromBody(name, body);
      commands.push({ name, title, description, body, source });
    } catch {
      /* skip unreadable command files */
    }
  }
  return commands;
}

export function listSlashCommands(cwd: string): SlashCommand[] {
  const user = loadDir(join(homedir(), ".grokcode", "commands"), "user");
  const project = loadDir(join(cwd, ".grokcode", "commands"), "project");
  const byName = new Map<string, SlashCommand>();
  for (const command of [...BUILT_INS, ...user, ...project]) byName.set(command.name, command);
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}
