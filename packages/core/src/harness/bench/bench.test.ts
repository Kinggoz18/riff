import { describe, expect, it } from "vitest";
import { shotPromptMax } from "../../planner/room.js";
import { GOLDEN_BRIEFS } from "./golden.js";
import { liveBenchGate } from "./live.js";
import { benchOffline } from "./run.js";
import { parseScoreboard, scoreboardSummary, SCOREBOARD_VERSION } from "./scoreboard.js";

const MODELS = [
  { id: "kwaivgi/kling-v4.0", promptMax: 2500 },
  { id: "google/veo-3.1", promptMax: null },
  { id: "bytedance/seedance-2.0", promptMax: 1200 },
];

describe("the bench, offline", () => {
  it("holds eight briefs, one of each kind, each with a plan", () => {
    expect(GOLDEN_BRIEFS.map((b) => b.id)).toEqual(["dialogue-pair", "walk-and-talk", "fight", "product", "chase", "quiet-drama", "music-cut", "wide-establishing"]);
    for (const b of GOLDEN_BRIEFS) expect(b.plan.shots.length, b.id).toBeGreaterThan(0);
  });

  it("plans, blocks and compiles every shot for every model, inside each model's own limit", () => {
    const { asks, sends, rows, errors } = benchOffline(GOLDEN_BRIEFS, MODELS);
    const shots = GOLDEN_BRIEFS.reduce((n, b) => n + b.plan.shots.length, 0);
    expect(errors).toEqual([]);
    expect(asks).toHaveLength(GOLDEN_BRIEFS.length * MODELS.length);
    expect(sends).toHaveLength(shots * MODELS.length);
    for (const row of rows) {
      const model = MODELS.find((m) => m.id === row.model)!;
      expect(row.promptMax).toBe(shotPromptMax(model.promptMax));
      expect(row.limitFrom).toBe(model.promptMax ? "schema" : "fallback");
      expect(row.promptChars, `${row.briefId} ${row.shot} ${row.model}`).toBeLessThanOrEqual(row.promptMax);
      // Every golden shot names a recipe the library has, so every one is staged from it.
      expect(row.staged, `${row.briefId} ${row.shot}`).toBe(true);
    }
    // The planner is asked with each model's own room, so a longer limit asks for longer motion lines.
    const motionRoom = (system: string) => Number(/motion \(under (\d+) characters/.exec(system)?.[1]);
    expect(motionRoom(asks.find((a) => a.model === "kwaivgi/kling-v4.0")!.system)).toBeGreaterThan(motionRoom(asks.find((a) => a.model === "bytedance/seedance-2.0")!.system));
    // A dialogue shot's scene holds both people.
    expect(sends.find((s) => s.briefId === "dialogue-pair" && s.shot === 1)!.scene.subjects.map((s) => s.label)).toEqual(["Ada", "Tomi"]);
  });

  it("writes a scoreboard that reads back, keeps only 1 to 5 scores, and sums up per brief per model", () => {
    const { rows } = benchOffline(GOLDEN_BRIEFS.slice(0, 1), MODELS.slice(0, 1));
    const board = { version: SCOREBOARD_VERSION, runId: "r1", mode: "offline", createdAt: "2026-11-10T00:00:00.000Z", models: [MODELS[0]!.id], briefs: ["dialogue-pair"], rows };
    const filled = JSON.parse(JSON.stringify(board));
    filled.rows[0].sheet = { followsBrief: 4, performance: 3, continuity: 9, framing: "5", realism: 5, note: "Good." };
    const read = parseScoreboard(filled);
    if ("error" in read) throw new Error(read.error);
    expect(read.rows[0]!.sheet).toEqual({ followsBrief: 4, performance: 3, continuity: null, framing: null, realism: 5, note: "Good." });
    expect(scoreboardSummary(read)).toEqual([{ briefId: "dialogue-pair", model: MODELS[0]!.id, shots: 3, scored: 1, mean: 4 }]);
    expect(parseScoreboard({ version: 2, rows: [] })).toEqual({ error: "This is not a version 1 scoreboard." });
  });
});

describe("the live bench refuses to spend without all three", () => {
  const ask = { live: true, runId: "r1", calls: 10, capCalls: 12, approval: { runId: "r1", capCalls: 12, approvedBy: "owner" } };
  it("runs only with the flag, a cap the run fits in, and an approval for this run and cap", () => {
    expect(liveBenchGate(ask)).toEqual({ ok: true });
    expect(liveBenchGate({ ...ask, live: false })).toMatchObject({ ok: false });
    expect(liveBenchGate({ ...ask, capCalls: null })).toMatchObject({ ok: false, reason: expect.stringContaining("cap") });
    expect(liveBenchGate({ ...ask, calls: 13 })).toMatchObject({ ok: false, reason: expect.stringContaining("over the cap") });
    expect(liveBenchGate({ ...ask, approval: null })).toMatchObject({ ok: false, reason: expect.stringContaining("approval") });
    expect(liveBenchGate({ ...ask, approval: { ...ask.approval, runId: "r0" } })).toMatchObject({ ok: false });
    expect(liveBenchGate({ ...ask, approval: { ...ask.approval, capCalls: 50 } })).toMatchObject({ ok: false });
  });
});
