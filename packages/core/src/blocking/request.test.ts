import { describe, expect, it } from "vitest";
import { sceneRequestText, shotWords } from "./request.js";

const USER = "Shot: Shot: Two men exchange punches in a dimly lit parking garage, one stumbles backward, trips over a concrete pillar, and crashes to the ground with a heavy thud. The victor stands over him, breathing heavily, as the defeated man lies motionless. Wide shot, camera slowly pushes in. 'You shouldn't have done that.' Camera: your choice, kept simple. Aspect ratio 16:9. Length 4 seconds. Camera: your choice, kept simple. Aspect ratio 16:9. Length 4 seconds.";

describe("drafting a layout again never wraps the request twice", () => {
  it("takes earlier request lines off the shot's words", () => {
    expect(shotWords(USER)).toBe("Two men exchange punches in a dimly lit parking garage, one stumbles backward, trips over a concrete pillar, and crashes to the ground with a heavy thud. The victor stands over him, breathing heavily, as the defeated man lies motionless. Wide shot, camera slowly pushes in. 'You shouldn't have done that.'");
  });
  it("a request built from an earlier request is the same request", () => {
    const once = sceneRequestText({ prompt: "Two men fight.", aspect: "16:9", durationSec: 4 });
    expect(sceneRequestText({ prompt: once, aspect: "16:9", durationSec: 4 })).toBe(once);
    expect(sceneRequestText({ prompt: sceneRequestText({ prompt: once, aspect: "16:9", durationSec: 4, castNames: ["Ana"] }), aspect: "16:9", durationSec: 4, castNames: ["Ana"] })).toBe(sceneRequestText({ prompt: "Two men fight.", aspect: "16:9", durationSec: 4, castNames: ["Ana"] }));
  });
});
