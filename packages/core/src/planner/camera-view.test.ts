import { describe, expect, it } from "vitest";
import { CAMERA_PRESETS } from "../cameras/presets.js";
import { PLAN_TEMPLATES } from "./templates.js";
import { directionLines } from "./direct.js";
import { FRAME_LINE, ONE_FRAME } from "./picture-rules.js";
import { pictureQuestions, remakeLine } from "./picture-check.js";

/**
 * How a shot is filmed is never a thing in its picture. Riff's own words ("vertical phone footage", "shot on
 * a phone held vertically") taught the planner to describe the camera as a device, and three of six pictures were drawn
 * inside one. Riff's text says framing and movement; every still is told it is the camera's own view; the check asks.
 */
const DEVICE_AS_CAMERA = /\b(?:shot|filmed|recorded) (?:on|with) (?:a|an|the)\b|\b\w+ footage\b(?<!handheld footage)|\bthe camera is the viewer's\b/i;

describe("the camera is never in the picture", () => {
  it("no format and no camera pick describes the camera as the device that films", () => {
    for (const row of CAMERA_PRESETS) expect(row.phrase).not.toMatch(DEVICE_AS_CAMERA);
    for (const template of Object.values(PLAN_TEMPLATES)) expect(`${template.rules} ${template.idea}`).not.toMatch(/\b(?:shot|filmed|recorded) (?:on|with) (?:a|an|the)\b|the camera is the viewer's/i);
  });

  it("the planner is told to say how the camera frames and moves, never what films it, in every format", () => {
    for (const format of [null, "short-story", "ugc-ad", "music-video", "explainer", "product-demo", "influencer"]) expect(directionLines({ format }).join(" ")).toContain("never what films it");
  });

  it("every still is told it is the camera's own view; a still with attached pictures is also told not to copy them", () => {
    expect(FRAME_LINE).toContain("never shown on a screen or inside a device");
    expect(ONE_FRAME.startsWith(FRAME_LINE)).toBe(true);
  });

  it("the check asks whether the scene is shown inside a device or a screen, and a remake says what to fix", () => {
    for (const kind of ["shot", "set"] as const) expect(pictureQuestions({ kind, people: 1, castPictures: 0 }).find((row) => row.id === "split")!.question).toMatch(/inside a device/);
    expect(remakeLine([{ id: "split", what: "phone frame around the scene" }])).toContain("the camera's own view");
  });
});
