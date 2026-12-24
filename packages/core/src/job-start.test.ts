import { describe, expect, it } from "vitest";
import { jobSource, jobStartOf, startScreenAt, withJobStart, type StartScreen } from "./job-start.js";
import type { JobKind } from "./types.js";

const from = (start: StartScreen | null, kind: JobKind, payload: Record<string, unknown> = {}) => jobSource({ kind, payload: withJobStart(payload, start) });

describe("where a job was started", () => {
  it("is the screen at the page's address, and nothing else of the address", () => {
    expect(startScreenAt("https://app.example.com/planner?project=prj_1#shot")).toBe("planner");
    expect(startScreenAt("http://localhost:3000/library/avatars")).toBe("assets");
    expect(startScreenAt("https://app.example.com/generate")).toBe("create");
    expect(startScreenAt("https://app.example.com")).toBe("home");
    expect(startScreenAt("https://app.example.com/?from=/planner")).toBe("home");
    for (const none of [null, "", "https://app.example.com/plannerish", "https://app.example.com/sign-in"]) expect(startScreenAt(none)).toBeNull();
  });

  it("the same work names the screen it was really started on", () => {
    const improve = { op: "fix", take: { sourceJobId: "job_1", shotId: "sht_1", projectId: "prj_1" } };
    expect(from("planner", "edit", improve)).toBe("Planner, Improve clip");
    expect(from("create", "edit", improve)).toBe("Create, Improve clip");
    expect(from("editor", "edit", improve)).toBe("Editor, Improve clip");
    expect(from("editor", "edit", { op: "fix" })).toBe("Editor, Fix an area");
    expect(from("ai-app", "video")).toBe("An AI app, Clip");
    expect(from("planner", "video", { quality: "final" })).toBe("Planner, HD clip");
    expect(from("recast", "recast")).toBe("Recast");
  });

  it("a job that does not say where it was started is named by what it does, never by a guess", () => {
    expect(from(null, "edit", { op: "fix", take: { sourceJobId: "job_1", shotId: null, projectId: null } })).toBe("Improve clip");
    expect(from(null, "video")).toBe("Clip");
    expect(from(null, "plan", { short: "A short." })).toBe("Planner, Plan");
  });

  it("a payload made from an earlier job's says where this one was started, and only a known name is read back", () => {
    expect(jobStartOf(withJobStart({ startedFrom: "create" }, "planner"))).toBe("planner");
    expect(jobStartOf({ startedFrom: "somewhere else" })).toBeNull();
    expect(jobStartOf({ startedFrom: "toString" })).toBeNull();
  });
});
