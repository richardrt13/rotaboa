export const VERCEL_CURATE_MAX_DURATION_MS = 120_000;
export const CURATE_SAFETY_RESERVE_MS = 10_000;
export const CURATE_TOTAL_BUDGET_MS = VERCEL_CURATE_MAX_DURATION_MS - CURATE_SAFETY_RESERVE_MS;
export const MIN_ATTEMPT_BUDGET_MS = 2_000;

export const CURATE_MODEL_CHAIN: ReadonlyArray<{ name: string; timeoutMs: number }> = [
  { name: 'gemini-helium', timeoutMs: 60_000 },
  { name: 'gemini-3.5-flash-lite', timeoutMs: 25_000 },
  { name: 'gemini-3.1-flash-lite', timeoutMs: 20_000 },
];

export function computeModelTimeoutMs(
  startedAtMs: number,
  nowMs: number,
  modelTimeoutMs: number,
  totalBudgetMs: number = CURATE_TOTAL_BUDGET_MS,
): number {
  const remaining = totalBudgetMs - Math.max(0, nowMs - startedAtMs);
  if (remaining < MIN_ATTEMPT_BUDGET_MS) return 0;
  return Math.min(modelTimeoutMs, remaining);
}
