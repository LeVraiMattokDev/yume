/** Token counts as the daemon reports them: input at the base rate, cache reads and writes apart. */
export interface Tokens {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

/**
 * Every token of a turn, cache included. The Models and Limits views both show this sum, so the
 * same turns give the same total (a daemon older than 0.2.3 sends no cache counts: they count as 0).
 */
export const totalTokens = (t: Tokens) => t.inputTokens + t.outputTokens + (t.cacheReadTokens ?? 0) + (t.cacheWriteTokens ?? 0);
