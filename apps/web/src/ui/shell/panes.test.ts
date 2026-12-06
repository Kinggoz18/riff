import { describe, expect, it } from "vitest";
import { parsePaneState, togglePane } from "./panes";

const fallback = { project: false, inspector: false, tab: "settings" as const };

describe("pane state", () => {
  it("[ and ] toggle their own pane only", () => {
    const a = togglePane(fallback, "project");
    expect(a).toEqual({ ...fallback, project: true });
    const b = togglePane(a, "inspector");
    expect(b).toEqual({ project: true, inspector: true, tab: "settings" });
    expect(togglePane(b, "project").project).toBe(false);
  });
  it("restores what was saved and falls back on damage", () => {
    expect(parsePaneState(JSON.stringify({ project: true, inspector: false, tab: "sent" }), fallback)).toEqual({ project: true, inspector: false, tab: "sent" });
    expect(parsePaneState(null, fallback)).toBe(fallback);
    expect(parsePaneState("{not json", fallback)).toBe(fallback);
    expect(parsePaneState(JSON.stringify({ project: "yes", tab: "other" }), fallback)).toEqual(fallback);
  });
});
