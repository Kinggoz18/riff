import { describe, expect, it } from "vitest";
import { parsePlannerStep, parsePlannerView, parseShotPanel, parseShotEdit, viewOfStep, writePlannerQuery } from "./steps";

describe("planner query", () => {
  it("omits idea and the list panel", () => {
    expect(parsePlannerStep(undefined)).toBe("idea");
    expect(parseShotPanel(undefined)).toBe("list");
    expect(writePlannerQuery("idea")).toBe("/planner");
    expect(writePlannerQuery("shots")).toBe("/planner?view=board");
    expect(writePlannerQuery("shots", "shot")).toBe("/planner?view=board&panel=shot");
    expect(parseShotEdit("unknown")).toBe("prompt");
    expect(parseShotEdit("look")).toBe("look");
    expect(writePlannerQuery("shots", "shot", "movement")).toBe("/planner?view=board&panel=shot&edit=movement");
    expect(writePlannerQuery("storyboard", "shot")).toBe("/planner?view=board&pictures=1");
  });

  it("maps views to steps and old steps to views", () => {
    expect(parsePlannerView(undefined, undefined)).toBe("idea");
    expect(parsePlannerView("board", null)).toBe("shots");
    expect(parsePlannerView("board", "1")).toBe("storyboard");
    expect(parsePlannerView("watch", null)).toBe("render");
    expect(writePlannerQuery(parsePlannerStep("render"))).toBe("/planner?view=watch");
    expect(viewOfStep("storyboard")).toBe("board");
  });
});
