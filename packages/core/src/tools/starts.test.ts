import { describe, expect, it } from "vitest";
import { START_CARDS, startCardFor } from "./starts.js";

describe("start cards", () => {
  it("both background removers open Remove background on what was uploaded, a photo or a clip", () => {
    expect(startCardFor("image-background-remover")).toMatchObject({ step: "upload-photo", then: "remove-background" });
    expect(startCardFor("video-background-remover")).toMatchObject({ step: "upload-video", then: "remove-background" });
    // The words say what happens next, not where to look for it.
    expect(START_CARDS["video-background-remover"]!.says).not.toContain("⋯");
    expect(START_CARDS["video-background-remover"]!.says).toContain("Remove background opens on it");
  });

  it("only the background removers start a step by themselves", () => {
    const thens = Object.entries(START_CARDS).filter(([, card]) => card.then).map(([key]) => key).sort();
    expect(thens).toEqual(["image-background-remover", "video-background-remover"]);
  });

  it("shows nothing for a page it does not know", () => {
    expect(startCardFor("nope")).toBeNull();
    expect(startCardFor("toString")).toBeNull();
    expect(startCardFor(null)).toBeNull();
  });
});
