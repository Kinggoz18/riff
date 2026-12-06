export type DiffPart = { text: string; kind: "same" | "added" | "removed" };

/**
 * Word diff of the user's words against what is sent. Words that are only in what is sent are `added`,
 * words only in the user's text are `removed`, and the rest are `same`. The user's words are never dropped from the result.
 */
export function sentDiff(userText: string, sent: string): DiffPart[] {
  const a = userText.split(/(\s+)/).filter((t) => t !== "");
  const b = sent.split(/(\s+)/).filter((t) => t !== "");
  const n = a.length, m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: DiffPart[] = [];
  const push = (text: string, kind: DiffPart["kind"]) => {
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text; else out.push({ text, kind });
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { push(a[i]!, "same"); i++; j++; }
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) { push(a[i]!, "removed"); i++; }
    else { push(b[j]!, "added"); j++; }
  }
  while (i < n) push(a[i++]!, "removed");
  while (j < m) push(b[j++]!, "added");
  return out;
}

/** The short "Riff adds: …" line: the plain additions, or null when nothing is added. */
export function addsLine(added: readonly string[]): string | null {
  const parts = added.map((t) => t.trim().replace(/[.]+$/, "")).filter(Boolean);
  return parts.length ? `Riff adds: ${parts.join(", ").toLowerCase()}` : null;
}
