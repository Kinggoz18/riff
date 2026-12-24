import { describe, expect, it } from "vitest";
import { compileShot } from "./compile.js";
import { mannerOf, safeDelivery, singlesOutWord } from "./delivery.js";
import { parseShotSpec } from "./spec.js";

/** The delivery notes of a saved plan, as the planner wrote them. */
const NOTES: Array<[string, string, string]> = [
  ["so it's five thirty AM and I'm about to document my morning swim because hydration routines are critical for both myself and my pothos collection", "serious and professional, emphasizing 'critical' with complete conviction", "serious and professional, with complete conviction"],
  ["consistent hydration timing is essential, just like I water my monsteras every seven days without fail, I swim every morning at the same hour", "slightly breathless but determined, timing words between breaths", "slightly breathless but determined, timing words between breaths"],
  ["now I'm hunting for vintage ceramic planters because proper drainage is non-negotiable for root health", "brisk and professional, stressing 'non-negotiable' with authority", "brisk and professional, with authority"],
  ["this one has three drainage holes and unglazed terracotta interior which promotes air circulation to the roots, honestly that's the bare minimum for a healthy philodendron", "analytical and exacting, 'honestly' delivered as expert assessment not casual filler", "analytical and exacting"],
  ["I'm eating at exactly eight PM which aligns with my plant feeding schedule, I fertilize my snake plants every two weeks at this same hour because nutrient consistency prevents root shock", "methodical and serious, emphasizing 'exactly' and 'same hour' as critical details", "methodical and serious"],
  ["so that's how I structure my entire day around optimal plant care principles, consistency is everything and I'll see you tomorrow for propagation techniques", "satisfied and professional, 'see you tomorrow' said in passing as routine signoff", "satisfied and professional"],
];

describe("how a line is said is saved whole", () => {
  it("a shot read back keeps every word of it", () => {
    const delivery = "He sets the jar on the table before he speaks, holds one beat after the first sentence, then turns to the camera and adds the second thought with a small tired smile.";
    expect(parseShotSpec({ sound: { dialogue: [{ who: "Emeka", line: "It works.", delivery }] }, userText: "x" }).sound!.dialogue![0]!.delivery).toBe(delivery);
  });
});

describe("a scripted line's manner", () => {
  it("is its writer's word on it and what the plan adds, each said once", () => {
    expect(mannerOf("quietly", "quietly, without looking up")).toBe("quietly, without looking up");
    expect(mannerOf("whispering", "in a whisper, almost laughing")).toBe("whispering, almost laughing");
    expect(mannerOf("with a laugh", "quick, with her mouth full")).toBe("with a laugh, quick, with her mouth full");
    expect(mannerOf("hoarse", "calm, matter-of-fact")).toBe("hoarse, calm, matter-of-fact");
    expect(mannerOf("quietly", "")).toBe("quietly");
    expect(mannerOf(undefined, "calm, stressing 'never'")).toBe("calm");
  });
});

describe("a delivery note never singles out a word", () => {
  it("the six saved notes keep the manner of the line and lose what was said about one word", () => {
    for (const [, note, safe] of NOTES) expect(safeDelivery(note), note).toBe(safe);
    expect(NOTES.filter(([, note]) => singlesOutWord(note))).toHaveLength(5);
  });
  it("other ways of pointing at a word go too; a note that points at none is sent as written", () => {
    expect(safeDelivery("leaning on \"never\", almost a whisper")).toBe("almost a whisper");
    expect(safeDelivery("flat, then PUNCHES the last word")).toBe("flat, then punches the last word");
    expect(safeDelivery("warm, *really* warm")).toBe("warm, really warm");
    expect(safeDelivery("drawing out 'so' and 'long'")).toBe("");
    for (const note of ["quiet, almost to herself", "excited, fast", "deadpan", "slightly breathless but determined, timing words between breaths", ""]) expect(safeDelivery(note)).toBe(note);
  });
  it("what is sent to a model that makes the speech: the line exactly as written, and no quoted word outside it", () => {
    for (const [line, delivery, safe] of NOTES) {
      const prompt = compileShot({ userText: "Oksana talks to the lens.", spec: { sound: { dialogue: [{ who: "Oksana", line, delivery }] } }, room: 4000, modelId: "google/veo-3.1", features: { audioField: true } }).prompt;
      expect(prompt).toContain(`says, ${safe}: "${line}"`);
      // The only quoted text in what is sent is the spoken line.
      const outside = prompt.replace(`"${line}"`, "");
      expect(outside, delivery).not.toMatch(/'[a-z][^']*'/i);
      expect(outside, delivery).not.toMatch(/emphasi[sz]|stressing/i);
    }
  });
});
