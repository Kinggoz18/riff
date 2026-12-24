import { describe, expect, it } from "vitest";
import { playbookFor } from "./profiles/index.js";
import { clipShots, onWholeSeconds, shotsAsTold } from "./shot-list.js";

const LIST = 'What happens, in short: Maya fixes it. It is cut between these camera angles, each at its second: [0-1.3s] Wide shot, low: she runs. [1.3-3.8s] Extreme close-up: the lid. MAYA: "Got it." [3.8-6s] Propped on the shelf: she laughs.\nPeople in frame are limited to Maya. Setting: A kitchen.';
const told = (modelId: string, text = LIST) => shotsAsTold(text, playbookFor(modelId));

describe("the shots of a clip, as each model is told them", () => {
  it("stay as Riff writes them for a model that reads times, and for one with a field of its own", () => {
    for (const id of ["kwaivgi/kling-v4.5-preview", "kwaivgi/kling-v4.0", "kwaivgi/kling-v4-flash", "minimax/h3-max/reference-to-video", "acme/other"]) expect(told(id), id).toBe(LIST);
    expect(told("fal-ai/kling-video/o3/pro/reference-to-video")).toContain("[0-1s] Wide shot, low: she runs. [1-4s] Extreme close-up");
  });
  it("are numbered, with no seconds, where the maker calls times unstable", () => {
    expect(told("bytedance/seedance-2.0")).toBe('What happens, in short: Maya fixes it. It is cut between these camera angles, one after the other: Shot 1: Wide shot, low: she runs. Shot 2: Extreme close-up: the lid. MAYA: "Got it." Shot 3: Propped on the shelf: she laughs.\nPeople in frame are limited to Maya. Setting: A kitchen.');
  });
  it("are numbered with their seconds, in whole ones where the model counts so", () => {
    expect(told("alibaba/wan-3.0/reference-to-video")).toContain('each at its second: Shot 1 [0-1.3s] Wide shot, low: she runs. Shot 2 [1.3-3.8s] Extreme close-up');
    expect(told("bytedance/seedance-2.5/reference-to-video")).toContain("Shot 1 [0-1s] Wide shot, low: she runs. Shot 2 [1-4s] Extreme close-up: the lid.");
  });
  it("are told by the clock, by the cut, or in sentences", () => {
    expect(told("google/veo-3.1")).toContain('[00:00-00:01] Wide shot, low: she runs. [00:01-00:04] Extreme close-up: the lid. MAYA: "Got it." [00:04-00:06] Propped');
    expect(told("minimax/h3/reference-to-video")).toContain("[Shot 1] Wide shot, low: she runs. [Shot 2] At 00:01.300, the camera cuts to an extreme close-up: the lid.");
    expect(told("minimax/h3/reference-to-video")).toContain("[Shot 3] At 00:03.800, the camera cuts to Propped on the shelf: she laughs.");
    expect(told("lightricks/ltx-2.5-fast")).toContain("one after the other: Wide shot, low: she runs. Cut to an extreme close-up: the lid.");
  });
  it("are left alone where there is no list: one view, or a time somebody mentions", () => {
    for (const text of ["Maya pours the tea.", "[0-4s] Wide shot: she pours.", "She waits 3 seconds."]) for (const id of ["bytedance/seedance-2.0", "google/veo-3.1"]) expect(told(id, text)).toBe(text);
  });
  it("hold their own words and nothing that stands before or after them", () => {
    expect(clipShots(LIST)).toEqual({
      before: "What happens, in short: Maya fixes it. It is cut between these camera angles, each at its second:",
      shots: [{ clock: "[0-1.3s]", sec: 1.3, text: "Wide shot, low: she runs." }, { clock: "[1.3-3.8s]", sec: 2.5, text: 'Extreme close-up: the lid. MAYA: "Got it."' }, { clock: "[3.8-6s]", sec: 2.2, text: "Propped on the shelf: she laughs." }],
      after: "People in frame are limited to Maya. Setting: A kitchen.",
    });
    // What the plan or Riff adds on the same line is not the last shot's.
    const line = "[0-2s] Wide: a. [2-4s] Close: b. Setting: A kitchen. Mood: warm.", added = "[0-2s] Wide: a. [2-4s] Close: b. Sound: rain.";
    expect(clipShots(line)?.shots[1]?.text).toBe("Close: b.");
    expect(clipShots(added, ["Sound: rain."])).toMatchObject({ shots: [{}, { text: "Close: b." }], after: "Sound: rain." });
    expect(clipShots("[0-2s] one shot")).toBeNull();
  });
});

it("cut points move to whole seconds, with a second at least for each shot and the clip's end kept", () => {
  expect(onWholeSeconds([1.3, 3.8, 6], 6)).toEqual([1, 4, 6]);
  expect(onWholeSeconds([0.4, 0.9, 1.4, 6], 6)).toEqual([1, 2, 3, 6]);
  expect(onWholeSeconds([4.6, 5.2, 5.6, 6], 6)).toEqual([3, 4, 5, 6]);
  // More shots than seconds: there is no way to do it, and they stay as they were.
  expect(onWholeSeconds([0.5, 1, 1.5], 2)).toEqual([0.5, 1, 1.5]);
});
