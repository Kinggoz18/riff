import { describe, expect, it } from "vitest";
import { FIRST_MOMENT, stillWords } from "./still.js";

describe("shot picture words", () => {
  it("drop what happens over time, keep where everyone stands, and say it is the first moment", () => {
    const words = "Maya stands at the door of a small kitchen. Lens: 35mm. Motion: She opens the door. She steps out, then turns. Blocking: Maya frame left, the door frame right. Ends with: The doorway is empty.\nAny people shown are only Maya (at most one person); show no one else.";
    expect(stillWords(words)).toBe(`Maya stands at the door of a small kitchen. Lens: 35mm. Blocking: Maya frame left, the door frame right.\nAny people shown are only Maya (at most one person); show no one else. ${FIRST_MOMENT}`);
  });
  it("keeps the scene lines that follow a shot's ending: the place, its props and its light reach the picture", () => {
    const words = "Maya waits. Blocking: Maya frame-left. Ends with: Maya smiles. Scene: A car park. Props: Red truck frame-left. Scene lighting: Hard sun. Mood: tense. Lighting: hard.";
    expect(stillWords(words)).toBe(`Maya waits. Blocking: Maya frame-left. Scene: A car park. Props: Red truck frame-left. Scene lighting: Hard sun. Mood: tense. Lighting: hard. ${FIRST_MOMENT}`);
  });
  it("leaves words with nothing over time as they are, and never says the first moment twice", () => {
    expect(stillWords("A bottle on a counter.")).toBe(`A bottle on a counter. ${FIRST_MOMENT}`);
    expect(stillWords(stillWords("A bottle on a counter."))).toBe(`A bottle on a counter. ${FIRST_MOMENT}`);
  });
});
