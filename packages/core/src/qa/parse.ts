function stripOneFence(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i);
  const body = (fenced ? fenced[1]! : trimmed).trim();
  try {
    JSON.parse(body);
    return body;
  } catch {
    /* embedded object */
  }
  const obj = body.indexOf("{");
  if (obj >= 0) {
    const end = body.lastIndexOf("}");
    if (end > obj) return body.slice(obj, end + 1);
  }
  const arr = body.indexOf("[");
  if (arr >= 0) {
    const end = body.lastIndexOf("]");
    if (end > arr) return body.slice(arr, end + 1);
  }
  return body;
}

/**
 * A score as a whole number from 0 to 100. Models write the same score in several ways: 85, 85.0, "85", "85/100", "85%",
 * or an object that holds it ({"score": 85}). Each reads as 85. Anything that is not one score in range is not a score.
 */
function asInt(value: unknown): number | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const rec = value as Record<string, unknown>;
    const inner = rec.score ?? rec.value ?? rec.rating;
    return inner === undefined || (inner && typeof inner === "object") ? null : asInt(inner);
  }
  if (typeof value === "string") {
    const m = /^\s*(\d{1,3}(?:\.\d+)?)\s*(?:\/\s*100|%| out of 100)?\s*$/i.exec(value);
    if (!m) return null;
    value = Number(m[1]);
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const whole = Math.round(value);
  if (whole < 0 || whole > 100) return null;
  return whole;
}

const AXES = ["identity", "style", "motion"] as const;

/** Every balanced {...} in a reply that parses as JSON, outermost first, in the order they appear. */
function jsonObjects(text: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    let depth = 0, inString = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i]!;
      if (inString) { if (ch === "\\") i += 1; else if (ch === '"') inString = false; continue; }
      if (ch === '"') inString = true;
      else if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          try { const parsed = JSON.parse(text.slice(start, i + 1)) as unknown; if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) { out.push(parsed as Record<string, unknown>); start = i; } } catch { /* not JSON: try the next brace */ }
          break;
        }
      }
    }
  }
  return out;
}

/**
 * The object in a reply that holds the scores, however the model wrapped it: alone, in a code fence, after its own
 * reasoning, inside {"scores": {...}}, or with keys in capitals. Null when no object in the reply has a wanted key.
 */
export function scoreObject(text: string, wanted: readonly string[] = AXES): Record<string, unknown> | null {
  const lower = (rec: Record<string, unknown>) => Object.fromEntries(Object.entries(rec).map(([key, value]) => [key.trim().toLowerCase(), value]));
  const holds = (rec: Record<string, unknown>) => wanted.some((key) => key in rec);
  const found: Record<string, unknown>[] = [];
  for (const raw of jsonObjects(text)) {
    const rec = lower(raw);
    if (holds(rec)) { found.push(rec); continue; }
    for (const value of Object.values(rec)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const inner = lower(value as Record<string, unknown>);
      if (holds(inner)) { found.push({ ...rec, ...inner }); break; }
    }
  }
  // A model that reasons first may show a draft and then its answer: the last one is the answer.
  if (found.length) return found.at(-1)!;
  // No JSON at all (cut short, or written as lines): "identity: 85" lines still say the scores.
  const lines: Record<string, unknown> = {};
  for (const key of wanted) {
    const m = new RegExp(`["'*_]*\\b${key}\\b["'*_]*\\s*[:=-]\\s*["']?(\\d{1,3}(?:\\.\\d+)?)(?!\\d)`, "i").exec(text);
    if (m) lines[key] = Number(m[1]);
  }
  return Object.keys(lines).length ? lines : null;
}

export function parseScore(
  text: string,
): { identity: number; style: number; motion: number } | { error: "unreadable" } {
  const rec = scoreObject(text);
  if (!rec) return { error: "unreadable" };
  const identity = asInt(rec.identity);
  const style = asInt(rec.style);
  const motion = asInt(rec.motion);
  if (identity === null || style === null || motion === null) return { error: "unreadable" };
  return { identity, style, motion };
}

/** A take with no cast or style pictures: identity and style do not apply, so only motion must be readable. */
export function parseSceneScore(text: string): { identity: null; style: null; motion: number } | { error: "unreadable" } {
  const rec = scoreObject(text, ["motion"]);
  const motion = rec ? asInt(rec.motion) : null;
  return motion === null ? { error: "unreadable" } : { identity: null, style: null, motion };
}

/** The gate score over the axes that apply: identity and style are left out when the take had no pictures to match. */
export function overallScore(scores: { identity: number | null; style: number | null; motion?: number | null }): number {
  const axes = [scores.identity, scores.style, scores.motion].filter((n): n is number => typeof n === "number");
  return axes.length ? Math.min(...axes) : 0;
}

/** The gate score. `motion` is passed only when motion gating is on for a video take. */
export function overall(identity: number, style: number, motion?: number): number {
  return motion === undefined ? Math.min(identity, style) : Math.min(identity, style, motion);
}

const TAG = /^[a-z0-9]+(?:[ -][a-z0-9]+){0,2}$/;

function asTag(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const tag = value.trim().toLowerCase();
  if (!tag || tag.length > 32) return null;
  if (!TAG.test(tag)) return null;
  return tag;
}

export function parseTags(text: string): string[] | { error: "unreadable" } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripOneFence(text)) as unknown;
  } catch {
    return { error: "unreadable" };
  }
  const raw = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object"
      ? (parsed as { tags?: unknown }).tags
      : null;
  if (!Array.isArray(raw)) return { error: "unreadable" };
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const tag = asTag(item);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length === 8) break;
  }
  if (out.length === 0) return { error: "unreadable" };
  return out;
}

/** Tags per image from a batched call, by 0-based position; null where an image was missing or unreadable. */
export function parseBatchTags(text: string, count: number): Array<string[] | null> {
  const none = Array.from({ length: count }, () => null as string[] | null);
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripOneFence(text)) as unknown;
  } catch {
    return none;
  }
  const raw = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as { tags?: unknown }).tags : null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return none;
  const byKey = raw as Record<string, unknown>;
  return none.map((_, i) => {
    const list = byKey[String(i + 1)];
    if (!Array.isArray(list)) return null;
    const out: string[] = [];
    for (const item of list) {
      const tag = asTag(item);
      if (tag && !out.includes(tag)) out.push(tag);
      if (out.length === 8) break;
    }
    return out.length > 0 ? out : null;
  });
}

export function parseLikeness(text: string): number | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripOneFence(text)) as unknown;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return asInt((parsed as { likeness?: unknown }).likeness);
}

/** Which of two stills a vision check preferred. Null when the reply cannot be read. */
export function parsePick(text: string): { index: 1 | 2; reason: string } | null {
  let parsed: unknown;
  try { parsed = JSON.parse(stripOneFence(text)) as unknown; } catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const row = parsed as { pick?: unknown; reason?: unknown };
  const raw = typeof row.pick === "string" ? Number(row.pick) : row.pick;
  if (raw !== 1 && raw !== 2) return null;
  return { index: raw, reason: typeof row.reason === "string" ? row.reason.trim().slice(0, 160) : "" };
}
