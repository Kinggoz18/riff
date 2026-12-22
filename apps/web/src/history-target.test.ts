import { describe, expect, it } from "vitest";
import { ONLINE } from "@riff/core";
import { historyRange, sceneDraftOf, takeDestination } from "./history-target";

describe("saved take destinations", () => {
  it("keeps the exact Create take and its project in the link", () => {
    const result = takeDestination({ id: "job_still", kind: "image", payload: { projectId: "project_set" } });
    expect(result).toEqual({ label: "Open in Create", href: "/generate?project=project_set&job=job_still&output=still&section=review" });
  });

  it("opens a layout draft on Create with its scene, and reads what it produced", () => {
    const job = { id: "job_scene", kind: "plan" as const, payload: { projectId: "project_set", mode: "scene" }, result: { scene: { spec: null, line: "Could not read." } } };
    expect(takeDestination(job)?.href).toBe("/generate?project=project_set&output=video&scene=job_scene");
    expect(sceneDraftOf(job)).toEqual({ spec: null, line: "Could not read." });
    expect(sceneDraftOf({ kind: "video", payload: {}, result: null })).toBeNull();
    expect(takeDestination({ id: "job_scene", kind: "plan", payload: { projectId: "project_set", mode: "scene", sceneShotId: "shot_sun" } })?.href).toBe("/planner?project=project_set&view=board&shot=shot_sun");
  });

  it("opens a Planner shot's selected take on Review", () => {
    const result = takeDestination({ id: "job_take", kind: "video", payload: { projectId: "project_set", shotId: "shot_sun" } });
    expect(result?.href).toBe("/planner?project=project_set&job=job_take&view=board&shot=shot_sun&tab=review");
  });

  it("never links to the Planner where the deployment leaves it out", () => {
    const withoutPlanner = { ...ONLINE, tools: { ...ONLINE.tools, planner: "hidden" as const } };
    const take = takeDestination({ id: "job_take", kind: "video", payload: { projectId: "project_set", shotId: "shot_sun" } }, withoutPlanner);
    expect(take).toEqual({ label: "Open in Create", href: "/generate?project=project_set&job=job_take&output=video&section=review" });
    expect(takeDestination({ id: "job_plan", kind: "plan", payload: { projectId: "project_set" } }, withoutPlanner)).toBeNull();
    // Online it is there, so a film's take opens where it was made.
    expect(takeDestination({ id: "job_take", kind: "video", payload: { projectId: "project_set", shotId: "shot_sun" } }, ONLINE)?.label).toBe("Open in Planner");
  });

  it("follows the exact Editor clip and retains existing range links", () => {
    const result = takeDestination({ id: "job_take", kind: "video", payload: { projectId: "project_set", sequenceClip: { id: "clip_sun" } } });
    expect(result?.href).toBe("/editor?project=project_set&job=job_take&clip=clip_sun");
    expect(historyRange(null)).toBe("7");
    expect(historyRange("30")).toBe("30");
    expect(historyRange("all")).toBe("all");
  });
});
