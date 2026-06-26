import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

// Cumulative API usage across ALL sessions/projects. xAI exposes no account
// credit-balance endpoint, so this is the honest local proxy: every request's
// tokens and cost (cost_in_usd_ticks) are summed and persisted, so the value
// is consistent across app restarts, chat switches and project switches.

const ROOT = join(homedir(), ".grokcode");
const FILE = join(ROOT, "usage.json");

// xAI bills in "ticks". Empirically ~1e10 ticks ≈ 1 USD (small model, reasoning
// heavy). Approximate — adjust here if it diverges from the xAI dashboard.
export const TICKS_PER_USD = 1e10;

interface UsageState {
  totalTokens: number;
  costTicks: number;
}

let cache: UsageState | null = null;

function load(): UsageState {
  if (cache) return cache;
  try {
    const p = JSON.parse(readFileSync(FILE, "utf8")) as Partial<UsageState>;
    cache = {
      totalTokens: typeof p.totalTokens === "number" ? p.totalTokens : 0,
      costTicks: typeof p.costTicks === "number" ? p.costTicks : 0,
    };
  } catch {
    cache = { totalTokens: 0, costTicks: 0 };
  }
  return cache;
}

export function addUsage(tokens: number, costTicks: number): void {
  const s = load();
  if (Number.isFinite(tokens) && tokens > 0) s.totalTokens += Math.round(tokens);
  if (Number.isFinite(costTicks) && costTicks > 0) s.costTicks += Math.round(costTicks);
  try {
    mkdirSync(ROOT, { recursive: true });
    writeFileSync(FILE, JSON.stringify(s), "utf8");
  } catch {
    /* non-fatal */
  }
}

export function getTotalTokensUsed(): number {
  return load().totalTokens;
}

export function getTotalCostUsd(): number {
  return load().costTicks / TICKS_PER_USD;
}
