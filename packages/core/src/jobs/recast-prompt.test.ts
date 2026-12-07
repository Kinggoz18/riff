import { describe, expect, it } from "vitest";
import {
  RECAST_ALWAYS_LINES,
  RECAST_BINDINGS_LINE,
  RECAST_CONFLICT_RULES,
  RECAST_CONTINUATION_LINE,
  RECAST_DESCRIBE_PROMPT,
  RECAST_OTHER_FORM_LINE,
  buildRecastPrompt,
  recastAddedLines,
  recastAlwaysText,
  RECAST_VOCALS_LINE,
  recastCastLock,
  recastCastMapFromSlots,
  recastGuideKind,
  recastGuidePrompt,
  recastHasOtherForm,
  recastModeLine,
  recastSegmentPrompt,
  recastSlicePlace,
  recastUnboundMapText,
  recastUnboundRule,
  recastTimingLine,
} from "./recast-prompt.js";

it("keeps shot timing distinct from appearance and names internal cuts in local guide time", () => {
  expect(recastTimingLine({ durationSec: 6.875, sourceCutOffsetsSec: [] })).toContain("One continuous shot; no cuts.");
  expect(recastTimingLine({ durationSec: 7.742, sourceCutOffsetsSec: [1.025] })).toContain("Source cuts at 1.025 s only.");
  expect(recastTimingLine({ durationSec: 7.742 })).not.toContain("One continuous shot");
});

describe("recast prompt layers", () => {
  it("keeps Describe on blocking, not appearance", () => {
    expect(RECAST_DESCRIBE_PROMPT).toMatch(/positions and movements, not appearance/);
    expect(RECAST_DESCRIBE_PROMPT).not.toMatch(/the figure/i);
  });

  it("does not animal-morph human transfer or character swap", () => {
    expect(recastModeLine("transfer", null)).toBe("Replace only mapped subjects from their stills.");
    expect(recastModeLine("swap", "character")).toBe("Replace only mapped characters from their stills.");
    expect(recastModeLine("transfer", null)).not.toContain(RECAST_OTHER_FORM_LINE);
    expect(recastModeLine("swap", "character")).not.toContain(RECAST_OTHER_FORM_LINE);
  });

  it("adds the other-form line only when a mapped still has no face bank", () => {
    expect(recastHasOtherForm({ characters: [{ embeddings: [[1], [1], [1]] }] })).toBe(false);
    expect(recastHasOtherForm({ characters: [{ embeddings: [] }] })).toBe(true);
    expect(recastHasOtherForm({ characters: [{ key: "spare", embeddings: [] }], bindings: [{ characterKey: null }] })).toBe(false);
    expect(recastModeLine("transfer", null, { otherForm: true })).toContain(RECAST_OTHER_FORM_LINE);
    expect(recastModeLine("swap", "character", { otherForm: true })).toContain(RECAST_OTHER_FORM_LINE);
  });

  it("keeps outfit, product and restyle from identity recast scope", () => {
    expect(recastModeLine("swap", "outfit")).toMatch(/mapped outfits/);
    expect(recastModeLine("swap", "product")).toMatch(/mapped products/);
    expect(recastModeLine("restyle", null)).toMatch(/style only/i);
    expect(recastUnboundRule("swap", "outfit")).toMatch(/outfits change/);
    expect(recastUnboundRule("swap", "product")).toMatch(/products change/);
    expect(recastUnboundRule("restyle")).toMatch(/style only/i);
    expect(recastUnboundRule("transfer")).toMatch(/Unmapped subjects keep original appearance/);
    expect(recastUnboundRule("transfer")).not.toMatch(/No original appearance on those people/);
  });

  it("lip-syncs only when a mapped subject has a mouth", () => {
    expect(RECAST_ALWAYS_LINES.join(" ")).toMatch(/If a mapped subject has a mouth/);
    expect(RECAST_ALWAYS_LINES.join(" ")).not.toMatch(/Lip-sync existing mouths/);
  });

  it("tells the model to lip-sync only when the source's voice is sent", () => {
    const withVoice = buildRecastPrompt("Keep the gag.", [], recastModeLine("transfer", null));
    const silent = buildRecastPrompt("Keep the gag.", [], recastModeLine("transfer", null), { vocals: false });
    expect(withVoice).toContain(RECAST_VOCALS_LINE);
    expect(silent).not.toContain("embedded vocals");
    expect(silent).toContain("Match guide action, timing, camera and blocking. Add no speech or music. Remove depth colours and mesh lines.");
    expect(recastAlwaysText(true)).toBe(RECAST_ALWAYS_LINES.join(" "));
    // The last-resort fitting keeps whichever of the two the prompt holds.
    expect(recastAddedLines({ prompt: silent })[0]!.text).toBe(recastAlwaysText(false));
    expect(recastAddedLines({ prompt: withVoice })[0]!.text).toBe(recastAlwaysText(true));
  });

  it("assembles user text, mode, and always-on lines in that order", () => {
    const text = buildRecastPrompt("Keep the gag.", ["a skipper"], recastModeLine("transfer", null));
    expect(text.startsWith("Keep the gag. a skipper")).toBe(true);
    const modeAt = text.indexOf("Replace only mapped subjects");
    const alwaysAt = text.indexOf("Match guide action");
    expect(modeAt).toBeGreaterThan(0);
    expect(alwaysAt).toBeGreaterThan(modeAt);
  });

  it("names the guide as motion only and never ranks stills as primary or secondary", () => {
    expect(recastGuideKind("fast")).toBe("depth-mesh");
    expect(recastGuideKind("advanced")).toBe("depth");
    const two = recastGuidePrompt({
      slots: [
        { url: "https://files.example/a.png", role: "identity", strength: 1, character: "Ada" },
        { url: "https://files.example/b.png", role: "identity", strength: 1, character: "Ben" },
      ],
      motionGuide: "fast",
    });
    expect(two).toContain("Video 1: depth-mesh, motion only.");
    expect(two).toContain("Image 1, Image 2: references only for the mapped change.");
    expect(two).toContain("Image 1 = Ada. Same subject throughout.");
    expect(two).toContain("Image 2 = Ben. Same subject throughout.");
    expect(two).toContain(RECAST_BINDINGS_LINE);
    expect(two).toContain(RECAST_CONFLICT_RULES);
    expect(two).not.toMatch(/primary|secondary/i);
    expect(two).not.toContain(RECAST_CONTINUATION_LINE);
  });

  it("skips keep-original and extra-cast labels in the frozen map", () => {
    const map = recastCastMapFromSlots(null, [
      { url: "a", role: "identity", strength: 1, character: "P1: Ada, 40% from the left", characterSource: "person:P1" },
      { url: "b", role: "identity", strength: 1, character: "P3: keep original, 70% from the left", characterSource: "person:P3" },
      { url: "c", role: "identity", strength: 1, character: "Bo, extra cast", characterSource: "character:bo" },
    ]);
    expect(map).toContain("Image 1 = Ada. Same subject throughout.");
    expect(map).not.toMatch(/keep original|extra cast/i);
    expect(recastCastMapFromSlots(null, [{ url: "a", role: "identity", strength: 1, character: "Ada, close-up, 40% from the left" }])).toContain("Image 1 = Ada.");
  });

  it("adds continuation only on later pieces", () => {
    const lock = recastCastLock({ castMap: "Image 1 = mapped subject 1. Same subject throughout.", isContinuation: true });
    expect(lock).toContain(RECAST_CONTINUATION_LINE);
    expect(recastCastLock({ isContinuation: false })).not.toContain(RECAST_CONTINUATION_LINE);
  });

  it("says stills beat guide shape and one still serves one subject", () => {
    expect(RECAST_CONFLICT_RULES).toMatch(/stills beat guide shape/);
    expect(RECAST_CONFLICT_RULES).toMatch(/one subject/);
    expect(RECAST_CONFLICT_RULES).toMatch(/whole mapped form/);
    expect(RECAST_CONFLICT_RULES).not.toMatch(/felt|navy/i);
  });

  it("segments objects when every mapped still is faceless", () => {
    expect(recastSegmentPrompt()).toBe("person");
    expect(recastSegmentPrompt([{ embeddings: [[1], [1], [1]] }])).toBe("person");
    expect(recastSegmentPrompt([{ embeddings: [] }, { embeddings: [] }])).toBe("object");
    expect(recastUnboundMapText(0)).toBe("");
    expect(recastUnboundMapText(3)).toMatch(/keep original appearance/);
    expect(recastSlicePlace([0.1, 0, 0.3, 1], false)).toMatch(/% from the left/);
    expect(recastSlicePlace(null, true)).toBe("off screen this window");
    expect(recastSlicePlace(null, false, "unknown")).toBe("presence unknown this window");
    expect(recastSlicePlace([0.1, 0, 0.3, 1], true, "unknown")).toBe("presence unknown this window");
  });
});

it("does not treat unknown cast presence as permission to leave background subjects unchanged", () => {
  const lock = recastCastLock({ thisSlice: "Character 1 is 84% from the left; Character 2 is presence unknown this window" });
  expect(lock).toContain("Unknown presence is not an exit");
  expect(lock).toContain("small background subjects");
  expect(lock).toContain("apply their mapped stills equally");
  expect(recastCastLock({ thisSlice: "Character 2 is off screen this window" })).not.toContain("Unknown presence");
});
