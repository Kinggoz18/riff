/**
 * The bench's scoreboard: one row per shot per model, with what was sent, a 1 to 5 sheet a person fills in after watching,
 * and the free local measures when a clip was made. Offline rows carry what would be sent and an empty sheet.
 */
export const SCOREBOARD_VERSION = 1;

/** What a person scores on each take, 1 (poor) to 5 (as good as it gets). Empty until scored. */
export const SHEET_AXES = ["followsBrief", "performance", "continuity", "framing", "realism"] as const;
export type SheetAxis = (typeof SHEET_AXES)[number];
export type Sheet = Record<SheetAxis, number | null> & { note: string };

export type BenchMeasures = { deadSec: number; cutsFound: number; cutsPlanned: number; framingOff: boolean | null };

export type ScoreboardRow = {
  briefId: string;
  shot: number;
  model: string;
  /** The recipe the shot asked for, and whether it staged the starting scene. */
  recipe: string | null;
  staged: boolean;
  /** The model's prompt limit (its schema, else the named fallback) and the room the shot was planned with. */
  promptMax: number;
  limitFrom: "schema" | "fallback";
  room: number;
  prompt: string;
  promptChars: number;
  sheet: Sheet;
  measures: BenchMeasures | null;
};

export type Scoreboard = { version: typeof SCOREBOARD_VERSION; runId: string; mode: "offline" | "live"; createdAt: string; models: string[]; briefs: string[]; rows: ScoreboardRow[] };

export function emptySheet(): Sheet {
  return { followsBrief: null, performance: null, continuity: null, framing: null, realism: null, note: "" };
}

const score = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 5 ? v : null);

/** Reads a scoreboard back, keeping only scores from 1 to 5; anything else on a sheet reads as not scored. */
export function parseScoreboard(raw: unknown): Scoreboard | { error: string } {
  const rec = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!rec || rec.version !== SCOREBOARD_VERSION || !Array.isArray(rec.rows)) return { error: "This is not a version 1 scoreboard." };
  const rows: ScoreboardRow[] = [];
  for (const r of rec.rows as Array<Record<string, unknown>>) {
    if (!r || typeof r.briefId !== "string" || typeof r.model !== "string" || typeof r.prompt !== "string") return { error: "A row is missing its brief, model or prompt." };
    const sheetRaw = (r.sheet && typeof r.sheet === "object" ? r.sheet : {}) as Record<string, unknown>;
    const sheet = { ...emptySheet(), note: typeof sheetRaw.note === "string" ? sheetRaw.note : "" };
    for (const axis of SHEET_AXES) sheet[axis] = score(sheetRaw[axis]);
    rows.push({ ...(r as unknown as ScoreboardRow), sheet });
  }
  return { ...(rec as unknown as Scoreboard), rows };
}

/** The mean score per brief per model, over the axes scored. Null until a sheet is filled in. */
export function scoreboardSummary(board: Scoreboard): Array<{ briefId: string; model: string; shots: number; scored: number; mean: number | null }> {
  const groups = new Map<string, ScoreboardRow[]>();
  for (const row of board.rows) groups.set(`${row.briefId}\u0000${row.model}`, [...(groups.get(`${row.briefId}\u0000${row.model}`) ?? []), row]);
  return [...groups.values()].map((rows) => {
    const scores = rows.flatMap((r) => SHEET_AXES.map((a) => r.sheet[a]).filter((v): v is number => v !== null));
    return { briefId: rows[0]!.briefId, model: rows[0]!.model, shots: rows.length, scored: rows.filter((r) => SHEET_AXES.some((a) => r.sheet[a] !== null)).length, mean: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100 : null };
  });
}
