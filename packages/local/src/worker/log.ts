/** One JSON object per line. Never log keys, headers, or signed URLs. */
export function logEvent(fields: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(fields)}\n`);
}
