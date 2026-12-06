/** First three waits, then every 20s. Do not poll faster. */
export const POLL_FIRST_MS = [4_000, 8_000, 12_000] as const;
export const POLL_THEN_MS = 20_000;

export function nextPollDelay(pollIndex: number): number {
  return pollIndex < POLL_FIRST_MS.length ? POLL_FIRST_MS[pollIndex]! : POLL_THEN_MS;
}
