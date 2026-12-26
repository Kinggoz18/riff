import { describe, expect, it } from "vitest";
import { referenceLegend, STILL_OBJECT_USE, type ImageSlot } from "../provider/face.js";
import { BACK_PERSON, DISPLAY_LINE, LOOK_LOCK_LINE, NO_BRAND_LINE, OBJECT_APART_LINE, OBJECT_STRUCTURE_LINE, OUT_PERSON, backOnlyLine, headCount, headCountLine, inPicture, pictureRuleLines, placeOnly, renamed } from "./picture-rules.js";

// Three planned shots whose pictures drew the listener twice.
const SHOT_6 = "Marcus stands frame-left near the table in medium shot with back of his pointing hand and shoulder visible in lower frame-right foreground, Diane frame-right in medium shot steps forward camera-left two steps toward the metal table, yellow food truck behind her, she extends both hands camera-left in pleading gesture, looking camera-left at Marcus Lens: 50mm. Blocking: Marcus frame-left in foreground out of focus, Diane frame-right moves toward center table.";
const SHOT_9 = "Marcus in medium shot frame-left leaning over the table with both hands planted on it, looking camera-right, Diane's yellow-shirted shoulder and ponytail visible in lower frame-right foreground out of focus, Marcus lifts his right hand from the table and points camera-right emphatically, white apron and black shirt bright in sunlight Lens: 50mm. Blocking: Diane frame-right in foreground out of focus, Marcus frame-left leaning on table.";
const SHOT_16 = "Diane in close shot frame-right at the table, she releases her grip and both hands fly up to frame her face with fingers spread beside her cheeks, looking camera-left at Marcus, yellow truck blurred behind her in bright sun Lens: 50mm. Blocking: Diane frame-right at table.";

describe("who is in a picture", () => {
  it("a listener seen over the shoulder is a back, the speaker is in full", () => {
    expect(inPicture(SHOT_9, "Diane", true)).toBe("back");
    expect(inPicture(SHOT_9, "Marcus", true)).toBe("full");
  });

  it("a person the blocking puts in the foreground out of focus is a back", () => {
    expect(inPicture(SHOT_6, "Marcus", true)).toBe("back");
    expect(inPicture(SHOT_6, "Diane", true)).toBe("full");
  });

  it("a person only looked at is not in the picture", () => {
    expect(inPicture(SHOT_16, "Marcus", false)).toBe("out");
    expect(inPicture(SHOT_16, "Diane", true)).toBe("full");
  });

  it("the planner's own over-the-shoulder line, off screen, and a look in a shot that lists the person", () => {
    expect(inPicture("Ada answers. Blocking: Seen over Ben's shoulder: Ben at the frame-left edge, back to the camera.", "Ben", true)).toBe("back");
    expect(inPicture("Ada listens as Ben, off-screen, shouts.", "Ben", true)).toBe("out");
    expect(inPicture("Wide shot. Ada waves at Ben across the yard.", "Ben", true)).toBe("full");
    expect(inPicture("Ada looks over her shoulder at the door.", "Ada", true)).toBe("full");
    expect(inPicture("She walks in.", "Ada", true)).toBe("full");
    expect(inPicture("She walks in.", "Ben", false)).toBeNull();
  });

  it("a name the cast has in capitals is found where the words write it as names are written", () => {
    expect(inPicture("Banri crouches among the pines, alone.", "BANRI", false)).toBe("full");
    expect(inPicture("Low angle, close in front of Banri among the pines.", "BANRI", false)).toBe("full");
    expect(inPicture("BANRI crouches while Banri's hat falls.", "BANRI", false)).toBe("full");
    expect(inPicture("Old Tom waves as Mary Jane walks in.", "MARY JANE", false)).toBe("full");
    expect(inPicture("Haguma looks at Banri.", "BANRI", false)).toBe("out");
    expect(inPicture("Haguma listens as Banri, off-screen, shouts.", "BANRI", true)).toBe("out");
    expect(inPicture("Banrison waits.", "BANRI", false)).toBeNull();
  });

  it("an everyday word that only starts a sentence is not a person whose name the cast has in capitals", () => {
    expect(inPicture("Will the door hold? The wind rises.", "WILL", false)).toBeNull();
    expect(inPicture("Rose petals fall on the empty steps.", "ROSE", false)).toBeNull();
    expect(inPicture("Grace fills the hall. Nobody moves.", "GRACE", false)).toBeNull();
    expect(inPicture("A rose lies on the steps, and the storm will come.", "ROSE", false)).toBeNull();
    expect(inPicture("The door opens and Rose steps in.", "ROSE", false)).toBe("full");
    expect(inPicture("On the steps, Will waits.", "WILL", false)).toBe("full");
    expect(inPicture("Will the door hold? The wind rises.", "Will", false)).toBe("full");
  });

  it("a person who is not in it in full is no longer called by name", () => {
    expect(renamed(SHOT_16, "Marcus", OUT_PERSON)).toContain("looking camera-left at someone out of frame");
    expect(renamed(SHOT_9, "Diane", BACK_PERSON)).not.toContain("Diane");
    expect(renamed("Marcusson waits", "Marcus", OUT_PERSON)).toBe("Marcusson waits");
  });
});

describe("picture rule lines", () => {
  it("counts the people when the words let it, and never when they bring in others", () => {
    expect(headCount(SHOT_9, 1, 1)).toBe(2);
    expect(headCount("Ada waves as a crowd gathers", 1, 0)).toBeNull();
    expect(headCount("Ada pays a waiter", 1, 0)).toBeNull();
    expect(headCount("An empty street", 0, 0)).toBeNull();
    expect(headCountLine(2, 1)).toBe("Exactly 2 people are in this picture, one of them seen only from behind, each drawn once: no one else, no second copy of anyone, no twin, and no picture or screen showing them again.");
    expect(headCountLine(1)).toContain("Exactly one person is in this picture, drawn once: no one else");
    expect(headCountLine(null)).toContain("Every person appears once only");
  });

  it("an over-the-shoulder picture says the back, the count and the look lock, in that order", () => {
    const lines = pictureRuleLines({ words: SHOT_9, full: 1, backs: ["30s, long dark hair in ponytail, yellow polo shirt"], object: false, identity: true });
    expect(lines[0]).toBe(backOnlyLine("30s, long dark hair in ponytail, yellow polo shirt"));
    expect(lines[0]).toContain("nowhere else in the picture");
    expect(lines[0]).toContain("From behind they match: 30s, long dark hair in ponytail, yellow polo shirt.");
    expect(lines[1]).toContain("Exactly 2 people");
    expect(lines).toContain(LOOK_LOCK_LINE);
    expect(lines.at(-1)).toBe(NO_BRAND_LINE);
    expect(lines).not.toContain(OBJECT_APART_LINE);
  });

  // One of each kind of thing a brief can name: the rules must read the same for all of them.
  const THINGS = ["She holds the light blue handset beside a glass flask", "He pours from a steel thermos into a paper cup", "A red van parks beside a yellow truck", "She tightens a bolt with a cordless drill", "He zips up a green rain jacket over a striped shirt"];

  it.each(THINGS)("the rules about things are the same for any object: %s", (words) => {
    const lines = pictureRuleLines({ words, full: 1, backs: [], object: true, identity: false });
    expect(lines).toEqual([headCountLine(1), OBJECT_APART_LINE, OBJECT_STRUCTURE_LINE, DISPLAY_LINE, NO_BRAND_LINE]);
  });

  it("the rules name no kind of object", () => {
    expect(OBJECT_STRUCTURE_LINE).toBe("Every object keeps its real structure, as its own reference picture or the words show it: its parts stay on it, in their real places, and never move onto another object or onto another face of the same object. One object, one consistent view.");
    expect(OBJECT_APART_LINE).toContain("No object is merged with another");
    expect(OBJECT_APART_LINE).toContain("only where the words say it is attached or held");
    expect(DISPLAY_LINE).toContain("shows no readable content and never a person from this scene, unless the words ask for specific content");
    expect(NO_BRAND_LINE).toContain("unless an attached reference picture itself carries them");
    // Every still gets the structure, display and lettering rules, with or without an attached object.
    expect(pictureRuleLines({ words: "An empty street", full: 0, backs: [], object: false, identity: false })).toEqual([OBJECT_STRUCTURE_LINE, DISPLAY_LINE, NO_BRAND_LINE]);
  });

  it("a scene line says the place only", () => {
    expect(placeOnly("Empty parking lot, Marcus by the red truck, Diane by the yellow truck, chain-link fence behind", ["Marcus", "Diane"])).toBe("Empty parking lot, chain-link fence behind");
    expect(placeOnly("Red truck frame-left, yellow truck frame-right", ["Marcus", "Diane"])).toBe("Red truck frame-left, yellow truck frame-right");
    expect(placeOnly("A kitchen", [])).toBe("A kitchen");
  });
});

describe("the legend of a Planner still", () => {
  const slots: ImageSlot[] = [
    { url: "a", role: "identity", strength: 1, character: "Ada", characterSource: "cast:1" },
    { url: "b", role: "object", strength: 1 },
    { url: "c", role: "scene", strength: 0.7 },
  ];

  it("gives each picture one strict job", () => {
    const legend = referenceLegend(null, slots, "", undefined, undefined, true, true);
    expect(legend).toContain("Image 1: only who this character is: the face, hair, skin tone, build and clothes. Draw them once, in this shot's own pose and place.");
    expect(legend).toContain(`Image 2: ${STILL_OBJECT_USE}.`);
    expect(legend).toContain("never merge it with another object");
    expect(legend).toContain("Image 3: setting only");
  });

  it("is unchanged for everything else", () => {
    expect(referenceLegend(null, slots, "", undefined, undefined, true)).toBe("Image 1: identity of this character, keep face and features. Image 2: object only. Image 3: setting only: take the place, light and colour, not its people, faces or clothes.");
  });
});
