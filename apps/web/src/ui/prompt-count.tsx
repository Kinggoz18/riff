/**
 * The prompt's length against the limit, shown only once it matters: from 80 percent of the limit, and in red once over.
 * Text over the limit is never cut; the screen marks it and says how much to remove. Riff's own number is named as such.
 */
export function PromptCount({ id, length, cap, from = "model", note }: { id?: string; length: number; cap: number; from?: "model" | "riff"; note?: string }) {
  const over = length - cap;
  const near = length >= cap * 0.8;
  const owner = from === "riff" ? " · Riff's limit; this model lists none" : "";
  return (
    <span id={id} className="prompt-count" data-over={over > 0 || undefined} role={over > 0 ? "status" : undefined} hidden={!near && over <= 0}>
      {over > 0 ? `${over.toLocaleString()} over the limit of ${cap.toLocaleString()}` : `${length.toLocaleString()} / ${cap.toLocaleString()}`}{near || over > 0 ? owner : ""}{note ? ` · ${note}` : ""}
    </span>
  );
}
