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

/** Truncate large tool output so we don't blow the context window. */
export function truncate(text: string, maxChars = 30_000): string {
  if (text.length <= maxChars) return text;
  const head = text.slice(0, maxChars);
  const omitted = text.length - maxChars;
  return `${head}\n\n... [truncated ${omitted} characters]`;
}
