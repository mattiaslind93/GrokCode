import { isAbsolute, resolve, relative } from "node:path";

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

/**
 * Resolve a path and confine it to the project root. Read tools run WITHOUT
 * approval, so they must not reach outside the project (e.g. ~/.ssh, /etc).
 * Returns the absolute path, or null if it escapes the root.
 */
export function resolveInsideRoot(cwd: string, p: string): string | null {
  const abs = resolvePath(cwd, p);
  return isInsideRoot(cwd, abs) ? abs : null;
}

/** Truncate large tool output so we don't blow the context window. */
export function truncate(text: string, maxChars = 30_000): string {
  if (text.length <= maxChars) return text;
  const head = text.slice(0, maxChars);
  const omitted = text.length - maxChars;
  return `${head}\n\n... [truncated ${omitted} characters]`;
}
