import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { truncate } from "../tools/util.js";

export interface SkillInfo {
  name: string;
  title: string;
  description: string;
  path: string;
}

const MAX_SKILL_CHARS = 40_000;

function skillRoots(cwd: string): string[] {
  return [join(homedir(), ".grokcode", "skills"), join(cwd, ".grokcode", "skills")];
}

function parseSkill(path: string, name: string): SkillInfo | null {
  try {
    const body = readFileSync(path, "utf8");
    const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim() || basename(path);
    const description =
      body
        .split(/\n{2,}/)
        .map((part) => part.replace(/^#.+\n?/, "").trim())
        .find(Boolean)
        ?.replace(/\s+/g, " ")
        .slice(0, 240) ?? "";
    return {
      name,
      title,
      description,
      path,
    };
  } catch {
    return null;
  }
}

export function listSkills(cwd: string): SkillInfo[] {
  const skills: SkillInfo[] = [];
  const seen = new Set<string>();

  for (const root of skillRoots(cwd)) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root)) {
      const dir = join(root, entry);
      const isDir = statSync(dir).isDirectory();
      const skillPath = isDir ? join(dir, "SKILL.md") : dir;
      if (!skillPath.endsWith(".md") || !existsSync(skillPath)) continue;
      const name = isDir ? entry : entry.replace(/\.md$/i, "");
      const skill = parseSkill(skillPath, name);
      if (!skill || seen.has(skill.name)) continue;
      seen.add(skill.name);
      skills.push(skill);
    }
  }

  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

export function skillsPromptSection(cwd: string): string {
  const skills = listSkills(cwd);
  if (!skills.length) return "";
  return [
    "Available local skills:",
    ...skills.map((skill) => `- ${skill.name}: ${skill.description || skill.title}`),
    "Use the use_skill tool before doing work that matches a listed skill.",
  ].join("\n");
}

export function readSkill(cwd: string, name: string): string | null {
  const skill = listSkills(cwd).find((item) => item.name === name);
  if (!skill) return null;
  return truncate(readFileSync(skill.path, "utf8"), MAX_SKILL_CHARS);
}
