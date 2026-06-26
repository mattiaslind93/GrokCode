import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";

/** Resolve a (possibly relative) path against cwd to an absolute path. */
export function resolvePath(cwd: string, p: string): string {
  return isAbsolute(p) ? p : resolve(cwd, p);
}

/** Display a path relative to cwd when possible, else absolute. */
export function displayPath(cwd: string, abs: string): string {
  const rel = relative(cwd, abs);
  return rel && !rel.startsWith("..") ? rel : abs;
}

/** True if `abs` is the project root or somewhere inside it. */
export function isInsideRoot(root: string, abs: string): boolean {
  const rel = relative(root, abs);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function realpathOrResolve(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

function nearestExistingAncestor(abs: string): string {
  let cur = existsSync(abs) ? abs : dirname(abs);
  for (;;) {
    if (existsSync(cur)) return cur;
    const next = dirname(cur);
    if (next === cur) return cur;
    cur = next;
  }
}

function pathParts(rel: string): string[] {
  return rel.split(/[\\/]+/).filter(Boolean);
}

function protectedPathReasonFromParts(parts: string[], op: "read" | "write"): string | null {
  const protectedDirs = [".git", ".hg", ".svn"];
  const hitDir = protectedDirs.find((name) => parts.includes(name));
  if (hitDir) return `${hitDir} is a protected VCS directory`;

  const basename = parts[parts.length - 1] ?? "";
  if (basename === ".env" || (/^\.env\./.test(basename) && !/^\.env\.(example|sample)$/i.test(basename))) {
    return `${basename} may contain secrets`;
  }

  if (parts.includes(".ssh")) return ".ssh is a protected secret directory";
  if (["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"].includes(basename)) {
    return `${basename} is a private-key file`;
  }

  if (op === "write" && [".zshrc", ".bashrc", ".bash_profile", ".profile"].includes(basename)) {
    return `${basename} is a protected shell configuration file`;
  }

  return null;
}

/** Return why a path is protected, or null if normal tool access is allowed. */
export function protectedPathReason(
  cwd: string,
  abs: string,
  op: "read" | "write",
): string | null {
  const rel = relative(resolve(cwd), abs);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return null;
  return protectedPathReasonFromParts(pathParts(rel), op);
}

/**
 * Resolve a path and confine it to the project root. Read tools run WITHOUT
 * approval, so they must not reach outside the project (e.g. ~/.ssh, /etc).
 * Returns the absolute path, or null if it escapes the root.
 */
export function resolveInsideRoot(cwd: string, p: string): string | null {
  const abs = resolvePath(cwd, p);
  const lexicalRoot = resolve(cwd);
  if (!isInsideRoot(lexicalRoot, abs)) return null;

  if (existsSync(abs)) {
    const realRoot = realpathOrResolve(cwd);
    const realAbs = realpathOrResolve(abs);
    if (!isInsideRoot(realRoot, realAbs)) return null;
  }

  return abs;
}

export type WritablePathResult =
  | { ok: true; abs: string }
  | { ok: false; abs: string; reason: string };

/**
 * Resolve a file path for writing, confined to the project root.
 * This also blocks symlink escapes by checking the nearest existing ancestor.
 */
export function resolveWritablePath(cwd: string, p: string): WritablePathResult {
  const abs = resolvePath(cwd, p);
  const lexicalRoot = resolve(cwd);
  if (!isInsideRoot(lexicalRoot, abs)) {
    return { ok: false, abs, reason: `path is outside the project directory: ${p}` };
  }

  const realRoot = realpathOrResolve(cwd);
  const ancestor = nearestExistingAncestor(abs);
  const realAncestor = realpathOrResolve(ancestor);
  if (!isInsideRoot(realRoot, realAncestor)) {
    return { ok: false, abs, reason: `path resolves outside the project directory: ${p}` };
  }

  if (existsSync(abs)) {
    const realAbs = realpathOrResolve(abs);
    if (!isInsideRoot(realRoot, realAbs)) {
      return { ok: false, abs, reason: `path resolves outside the project directory: ${p}` };
    }
  }

  const protectedReason = protectedPathReason(cwd, abs, "write");
  if (protectedReason) {
    return { ok: false, abs, reason: `refusing to write protected path: ${protectedReason}` };
  }

  return { ok: true, abs };
}

/** Truncate large tool output so we don't blow the context window. */
export function truncate(text: string, maxChars = 30_000): string {
  if (text.length <= maxChars) return text;
  const head = text.slice(0, maxChars);
  const omitted = text.length - maxChars;
  return `${head}\n\n... [truncated ${omitted} characters]`;
}
