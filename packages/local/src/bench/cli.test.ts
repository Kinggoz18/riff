import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseScoreboard } from "@riff/core";
import { runBench } from "./cli.js";

const now = new Date("2026-11-10T09:00:00.000Z");

describe("npm run bench", () => {
  it("offline writes what would be sent and an empty scoreboard, for each model's own limit", () => {
    const root = mkdtempSync(join(tmpdir(), "riff-bench-"));
    const out = runBench(["--briefs", "fight,product"], root, now);
    expect(out.code).toBe(0);
    // With no --run, the run is named for the day.
    const dir = join(root, ".artifacts", "bench", `bench-${now.toISOString().slice(0, 10)}`);
    const board = parseScoreboard(JSON.parse(readFileSync(join(dir, "scoreboard.json"), "utf8")));
    if ("error" in board) throw new Error(board.error);
    expect(board.mode).toBe("offline");
    expect(board.briefs).toEqual(["fight", "product"]);
    expect(board.rows.every((r) => r.promptChars <= r.promptMax && r.sheet.followsBrief === null)).toBe(true);
    // A model whose schema lists a limit uses it; one that lists none uses the named fallback.
    expect(new Set(board.rows.map((r) => r.limitFrom))).toEqual(new Set(["schema", "fallback"]));
    const sent = JSON.parse(readFileSync(join(dir, "sent", `${board.models[0]!.replace(/[^a-z0-9.-]+/gi, "_")}__fight.json`), "utf8"));
    expect(sent.planner.user).toContain("supermarket aisle");
    expect(sent.shots[0].scene.subjects.length).toBeGreaterThan(0);
  });

  it("live refuses without a cap and an approval for this run, and never sends even when the gate passes", () => {
    const root = mkdtempSync(join(tmpdir(), "riff-bench-"));
    expect(runBench(["--live"], root, now)).toMatchObject({ code: 2, lines: [expect.stringContaining("call cap")] });
    expect(runBench(["--live", "--cap", "999"], root, now)).toMatchObject({ code: 2, lines: [expect.stringContaining("approval")] });
    const dir = join(root, ".artifacts", "bench", "test-run");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "approval.json"), JSON.stringify({ runId: "test-run", capCalls: 999, approvedBy: "owner" }));
    expect(runBench(["--live", "--cap", "998", "--run", "test-run"], root, now).code).toBe(2);
    expect(runBench(["--live", "--cap", "999", "--run", "test-run"], root, now)).toMatchObject({ code: 3, lines: [expect.stringContaining("sends nothing itself")] });
    expect(existsSync(join(dir, "scoreboard.json"))).toBe(false);
  });
});
