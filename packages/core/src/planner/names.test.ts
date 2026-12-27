import { describe, expect, it } from "vitest";
import { keepValidLinks, resolveAtNames, castEntries, castForShot, castLine, castSentence, hideCastNames, framedInputs, framedNotes, HOLD_LOOK, ARRIVE_LOOK, LATER_LOOK, lookFromLastFrame, productFromFirstFrame, usesAvatar } from "./names.js";

const lookup = {
  avatars: [{ id: "avt_1", name: "Rina" }],
  references: [{ id: "ref_1", name: "Boat" }],
};

describe("resolveAtNames", () => {
  it("at-name attaches the avatar", () => {
    const got = resolveAtNames("A close shot of @Rina on the dock", lookup);
    expect(got.references).toEqual([{ source: { type: "avatar", id: "avt_1" }, role: "identity", strength: 1 }]);
    expect(got.prompt).toContain("@Rina");
  });

  it("unknown at-name stays text", () => {
    const got = resolveAtNames("A wide shot of @Nobody", lookup);
    expect(got.references).toEqual([]);
    expect(got.prompt).toBe("A wide shot of @Nobody");
  });

  it("first match wins on duplicate names", () => {
    const got = resolveAtNames("@Boat and @boat again", {
      avatars: [],
      references: [
        { id: "ref_1", name: "Boat" },
        { id: "ref_2", name: "boat" },
      ],
    });
    expect(got.references).toEqual([{ source: { type: "reference", id: "ref_1" }, role: "identity", strength: 1 }]);
  });
});

describe("keepValidLinks", () => {
  it("drops invented ids", () => {
    const kept = keepValidLinks(
      [
        { source: { type: "avatar", id: "avt_1" }, role: "identity", strength: 1 },
        { source: { type: "avatar", id: "avt_missing" }, role: "identity", strength: 1 },
      ],
      { avatars: new Set(["avt_1"]), references: new Set(), assets: new Set() },
    );
    expect(kept).toEqual([{ source: { type: "avatar", id: "avt_1" }, role: "identity", strength: 1 }]);
  });
});

describe("attached cast", () => {
  const mara = { source: { type: "avatar", id: "av_mara" }, role: "identity", strength: 1 } as const;
  const patio = { source: { type: "asset", id: "ast_patio" }, role: "scene", strength: 0.8 } as const;
  const loose = { source: { type: "asset", id: "ast_loose" }, role: "object", strength: 0.8 } as const;
  const cast = castEntries([{ use: mara, name: "Mara" }, { use: patio, name: "patio-wide" }, { use: loose, name: null }]);

  it("labels by name, else by position", () => {
    expect(cast.map((entry) => entry.label)).toEqual(["Mara", "patio-wide", "Image 3"]);
    // The planner is told names, never a picture's place, so it cannot write "Image 1" as who speaks.
    expect(castLine(cast)).toContain("Mara (avatar); patio-wide (from a picture); Image 3 (from a picture)");
    expect(castLine(cast)).not.toContain("Image 1");
    expect(castLine(cast)).toContain("Call each one exactly by the name written here");
    expect(castLine(cast)).toContain("never describe their face, hair, skin, build or clothes");
    expect(castLine(cast)).toContain("even when the text names someone else");
    expect(castLine([])).toBe("");
  });

  it("a shot naming Image 2 gets that reference", () => {
    expect(castForShot("Wide shot of Image 2 at dusk.", {}, cast)).toEqual([patio]);
    expect(castForShot("@Mara waves.", {}, cast)).toEqual([mara]);
    expect(castForShot("mara and the PATIO-WIDE view", {}, cast)).toEqual([mara, patio]);
    expect(castForShot("Nobody here.", { cast: ["Image 3"] }, cast)).toEqual([loose]);
  });

  it("a shot naming nobody gets the project cast", () => {
    expect(castForShot("Rain on a window.", {}, cast)).toEqual([mara, patio, loose]);
    expect(castForShot("Rain on a window.", {}, [])).toEqual([]);
  });

  it("an invented id is dropped", () => {
    const invented = { source: { type: "avatar", id: "av_ghost" }, role: "identity", strength: 1 } as const;
    expect(castForShot("Marathon runners pass.", { references: [invented], cast: ["Ghost"] }, cast)).toEqual([mara, patio, loose]);
    expect(castForShot("Rain.", { references: [{ ...patio }] }, cast)).toEqual([patio]);
  });
});

describe("avatars and scene pictures", () => {
  const avatar = { source: { type: "avatar", id: "av_1" }, role: "identity", strength: 1 } as const;
  const scene = { source: { type: "asset", id: "ast_s" }, role: "scene", strength: 0.8 } as const;
  const object = { source: { type: "asset", id: "ast_o" }, role: "object", strength: 0.8 } as const;
  const style = { source: { type: "asset", id: "ast_y" }, role: "style", strength: 0.8 } as const;
  it("a shot with an avatar keeps its scene picture and loses only what restyles the avatar", () => {
    expect(usesAvatar([avatar, scene])).toBe(true);
    expect(framedInputs([avatar, scene, object, style], null, "cel")).toEqual({ references: [avatar, scene, object], stylePresetId: null });
    expect(framedInputs([scene, style], null, "cel")).toEqual({ references: [scene, style], stylePresetId: "cel" });
  });
});

describe("castSentence", () => {
  const a = { source: { type: "reference", id: "r_a" }, role: "identity", strength: 1 } as const;
  const b = { source: { type: "reference", id: "r_b" }, role: "identity", strength: 1 } as const;
  const cast = castEntries([{ use: a, name: "Kai" }, { use: b, name: "Ren" }]);

  it("tells the video model who is in frame when the text names someone else", () => {
    const line = castSentence("Naruto lunges at Sasuke.", [a, b], cast);
    expect(line).toContain("Kai and Ren");
    expect(line).toContain("at most two people");
    expect(line).toContain("whatever the text calls them");
    expect(line).toContain("each with the look in their picture rather than a known character's");
    expect(line).not.toMatch(/\bno one\b/i);
  });

  it("is short when the text already names them, and empty with no cast", () => {
    expect(castSentence("Kai and Ren fight.", [a, b], cast)).toBe("People in frame are limited to Kai and Ren (at most two people).");
    expect(castSentence("Rain.", [], cast)).toBe("");
  });
});

describe("framedInputs", () => {
  const avatar = { source: { type: "avatar", id: "av_1" }, role: "identity", strength: 1 } as const;
  const scene = { source: { type: "asset", id: "ast_s" }, role: "scene", strength: 0.8 } as const;
  const ref = { source: { type: "reference", id: "r_1" }, role: "identity", strength: 1 } as const;

  it("a clip that starts from a frame leaves the avatars out, since the frame already carries their look", () => {
    expect(framedInputs([avatar, scene], "ast_frame", "cel")).toEqual({ references: [scene], stylePresetId: "cel" });
  });

  it("avatars with no frame go with the setting and other people, without style", () => {
    expect(framedInputs([avatar, scene, ref], null, "cel")).toEqual({ references: [avatar, scene, ref], stylePresetId: null });
  });

  it("without avatars nothing changes", () => {
    expect(framedInputs([scene, ref], "ast_frame", "cel")).toEqual({ references: [scene, ref], stylePresetId: "cel" });
  });
});

describe("empty cast and framed notes", () => {
  const entries = castEntries([
    { use: { source: { type: "avatar", id: "av_1" }, role: "identity", strength: 1 }, name: "Naruto" },
    { use: { source: { type: "avatar", id: "av_2" }, role: "identity", strength: 1 }, name: "Sasuke" },
  ]);
  it("a shot the planner listed no one for gets no one; a shot with no list still gets the whole cast", () => {
    expect(castForShot("A river between cliffs.", { cast: [] }, entries)).toEqual([]);
    expect(castForShot("A river between cliffs.", {}, entries)).toHaveLength(2);
    expect(castForShot("Naruto runs.", { cast: [] }, entries).map((use) => use.source.id)).toEqual(["av_1"]);
  });
  it("somebody a line only speaks of is not in the shot, where the plan says who is; whoever says it is", () => {
    const inShot = (text: string, planned: Parameters<typeof castForShot>[1]) => castForShot(text, planned, entries).map((use) => use.source.id);
    for (const text of ["Rain on the roof.\nNARUTO (low): Sasuke never came back.", 'Rain on the roof. NARUTO: "Sasuke never came back."']) expect(inShot(text, { cast: [], dialogue: [{ who: "Naruto", line: "Sasuke never came back." }] }), text).toEqual(["av_1"]);
    // In the picture as well as in the line, or with no list to go by, he is there as he was.
    expect(inShot("Sasuke turns.\nNARUTO: Sasuke never came back.", { cast: ["Naruto"], dialogue: [{ who: "Naruto", line: "Sasuke never came back." }] })).toEqual(["av_1", "av_2"]);
    expect(inShot("Rain.\nNARUTO: Sasuke never came back.", { dialogue: [{ who: "Naruto", line: "Sasuke never came back." }] })).toEqual(["av_1", "av_2"]);
  });

  const avatar = { source: { type: "avatar", id: "av_1" }, role: "identity", strength: 1 } as const;
  it("a clip from a frame without its avatars is told to hold the look", () => {
    expect(framedNotes([avatar], "ast_frame", "cel")).toEqual([HOLD_LOOK]);
  });
  it("avatars alone lose the style preset, so its phrase is said in words", () => {
    const notes = framedNotes([avatar], null, "cel");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/\w/);
    expect(framedNotes([avatar], null, null)).toEqual([]);
  });
  it("without avatars nothing is added", () => {
    expect(framedNotes([], "ast_frame", "cel")).toEqual([]);
  });
});

describe("a clip sent its frames and no pictures of people", () => {
  it("knows who comes in by the last frame, not by a picture that is not there", () => {
    for (const line of [ARRIVE_LOOK, LATER_LOOK]) {
      const said = lookFromLastFrame(`Bolt rolls in. ${line} Cel look.`);
      expect(said).not.toContain("attached picture");
      expect(said).toContain("looks exactly as in the last frame");
      expect(said.startsWith("Bolt rolls in. ")).toBe(true);
      expect(lookFromLastFrame(said)).toBe(said);
    }
  });
  it("leaves a person's own words as they are", () => {
    const typed = "A clerk looks exactly as in their attached picture on the wall.";
    expect(lookFromLastFrame(typed)).toBe(typed);
    // With no picture of a product attached, what it has to match is in the frame the clip starts from.
    expect(productFromFirstFrame("Keep the blue phone exactly as in its picture, at its real size. Keep the product in its attached picture exactly as it looks.")).toBe("Keep the blue phone exactly as in the first frame, at its real size. Keep the product exactly as it looks in the first frame.");
    expect(productFromFirstFrame(typed)).toBe(typed);
    expect(lookFromLastFrame(HOLD_LOOK)).toBe(HOLD_LOOK);
  });
});

describe("hideCastNames", () => {
  it("someone called by what is seen of them reads on in the sentence their name stood in", () => {
    const seen = new Map([["mara", "the red-haired knight"]]);
    expect(hideCastNames("Mara runs. The real Mara is behind the blade Mara swings: Mara's own.", new Map(), ["Mara"], [], seen)).toBe("The red-haired knight runs. The real red-haired knight is behind the blade the red-haired knight swings: The red-haired knight's own.");
    expect(hideCastNames("It races the tumbling Mara past a dozen Maras.", new Map(), ["Mara"], [], seen)).toBe("It races the tumbling red-haired knight past a dozen copies of the red-haired knight.");
  });
  it("somebody whose name is only what they are is described once, by the writer or by their look", () => {
    const seen = new Map([["hare", "the long-legged hare"], ["tortoise", "the small round tortoise"], ["heron", "the grey heron"], ["golem", "the stone giant"]]);
    const said = (text: string) => hideCastNames(text, new Map(), ["Hare", "Tortoise", "Heron", "Golem"], [], seen);
    expect(said("A long-legged HARE skids to a stop, nose to nose with a small round TORTOISE.")).toBe("A long-legged hare skids to a stop, nose to nose with a small round tortoise.");
    expect(said("Far below, by a pool, stands a grey Heron. A tired HARE looks down at the stone Golem.")).toBe("Far below, by a pool, stands a grey heron. A tired long-legged hare looks down at the stone giant.");
    // More of what somebody is are more of that, and not copies of the one.
    expect(said("Four small round tortoises sit in a ring. A dozen herons lift off.")).toBe("Four small round tortoises sit in a ring. A dozen grey herons lift off.");
    for (const same of ["Many tiny baby tortoises paddle past.", "A few baby tortoises' shells float by.", "Tiny tortoises no bigger than a leaf, and the other herons far off."]) expect(said(same)).toBe(same);
    // Whatever does something to them describes nobody.
    expect(said("The camera follows Hare. A wave knocks Tortoise over, a net falls over Heron, and their eyes meet Heron's.")).toBe("The camera follows the long-legged hare. A wave knocks the small round tortoise over, a net falls over the grey heron, and their eyes meet the grey heron's.");
    expect(said("Herons land. The heron, Heron, waits.")).toBe("Grey herons land. The grey heron, the grey heron, waits.");
    // The look a cast keeps opens with the word for what they are, and is told as it stands.
    expect(said("Heron: grey heron, slate-grey wings. Tortoise: small round tortoise, dark green shell. Hare: long-legged brown hare, white chest.")).toBe("The grey heron: grey heron, slate-grey wings. The small round tortoise: small round tortoise, dark green shell. The long-legged hare: long-legged brown hare, white chest.");
    expect(said("Behind Heron grey herons lift off, with wet Heron feathers in the reeds.")).toBe("Behind the grey heron grey herons lift off, with wet grey heron feathers in the reeds.");
    // A name after a moment or a place is still theirs alone.
    expect(said("The Heron waits. A moment later Heron lands on the bank where Hare stands, and he quickly lowers Tortoise.")).toBe("The grey heron waits. A moment later the grey heron lands on the bank where the long-legged hare stands, and he quickly lowers the small round tortoise.");
    // A person's name is never read as a word for what they are.
    expect(hideCastNames("Four laughing Maras. The knife Mara drops rings.", new Map(), ["Mara"], [], new Map([["mara", "the red-haired knight"]]))).toBe("Four laughing copies of the red-haired knight. The knife the red-haired knight drops rings.");
  });
  it("swaps a name that has a picture for that picture's label, with or without the @", () => {
    const handles = new Map([["naruto uzumaki", "<<<image_1>>>"], ["sasuke", "<<<image_2>>>"]]);
    expect(hideCastNames("Naruto and @Sasuke face off. Naruto Uzumaki's fist glows.", handles)).toBe("<<<image_1>>> and <<<image_2>>> face off. <<<image_1>>>'s fist glows.");
  });

  it("calls a name with no picture here the first, second character, and leaves other words alone", () => {
    expect(hideCastNames("Kakashi watches. Itachi nods. Kakashi leaves.", new Map(), ["Kakashi", "Itachi"])).toBe("the first character watches. the second character nods. the first character leaves.");
    expect(hideCastNames("Ada's adapter hums.", new Map([["ada", "Image 1"]]))).toBe("Image 1's adapter hums.");
  });

  it("changes nothing when no one is named, and is safe to run twice", () => {
    expect(hideCastNames("A paper boat drifts.", new Map(), [])).toBe("A paper boat drifts.");
    const once = hideCastNames("Naruto runs.", new Map([["naruto", "Image 1"]]));
    expect(hideCastNames(once, new Map([["naruto", "Image 1"]]))).toBe(once);
  });

  // A model that makes sound says what is in the quotation marks: with the name swapped there, a narrator said "the first
  // character ran out of flour" out loud.
  it("never changes a line someone says, whoever says it and whatever the name stands for in the rest of the words", () => {
    const none = new Map<string, string>(), pictured = new Map([["mara", "<<<image_1>>>"]]);
    const told = `Mara tips the bin. A narrator's voice, heard off screen, says: "This morning, Mara ran out of flour." Mara sighs.`;
    expect(hideCastNames(told, none, ["Mara"])).toBe(`the first character tips the bin. A narrator's voice, heard off screen, says: "This morning, Mara ran out of flour." the first character sighs.`);
    expect(hideCastNames(told, pictured, ["Mara"])).toBe(`<<<image_1>>> tips the bin. A narrator's voice, heard off screen, says: "This morning, Mara ran out of flour." <<<image_1>>> sighs.`);
    expect(hideCastNames("Mara (a warm voice) says, gently: “Pip, tell Mara.” Pip nods.", none, ["Mara", "Pip"])).toBe("the first character (a warm voice) says, gently: “Pip, tell Mara.” the second character nods.");
  });

  it("takes out the last word of a longer name as well, only where it is the name", () => {
    const labels = new Map([["black bess", "the horned rider"], ["mara", "the red-haired woman"]]);
    const hide = (text: string, cast = ["Black Bess", "Mara"]) => hideCastNames(text, new Map(), cast, [], labels);
    expect(hide(`Bess rides in. Black Bess's hand opens and Mara falls. Black smoke covers the black road. She says: "Bess, no."`)).toBe(`The horned rider rides in. The horned rider's hand opens and the red-haired woman falls. Black smoke covers the black road. She says: "Bess, no."`);
    expect(hideCastNames("Bess waits.", new Map([["black bess", "<<<image_1>>>"]]), ["Black Bess"])).toBe("<<<image_1>>> waits.");
    // A last word that is a plain word, or that two people share, says nobody.
    expect(hide("A man walks by.", ["Old Man", "Mara"])).toBe("A man walks by.");
    expect(hide("The Vance house burns.", ["Tom Vance", "Mara Vance"])).toBe("The Vance house burns.");
  });

  it("never says an article twice before somebody nobody has looked at", () => {
    const hide = (text: string, labels = new Map<string, string>()) => hideCastNames(text, new Map(), ["Ivo", "Heron", "Tortoise"], [], labels);
    expect(hide("Ivo sits. The Heron turns its head, and another Heron lands.")).toBe("the first character sits. The second character turns its head, and another second character lands.");
    const kinds = new Map([["heron", "the heron"], ["tortoise", "the tortoise"], ["ivo", "the man"]]);
    expect(hide("Ivo sits. The Heron turns its head. A second Tortoise climbs out beside Tortoise.", kinds)).toBe("The man sits. The heron turns its head. A second tortoise climbs out beside the tortoise.");
  });

  it("keeps a script's line without quotation marks too, when it is given the shot's lines", () => {
    const lines = ["Mara, is that you?", "Yes."];
    expect(hideCastNames("Pip looks at Mara.\nPIP: Mara, is that you?\nMara nods.", new Map(), ["Mara", "Pip"], lines)).toBe("the second character looks at the first character.\nthe second character: Mara, is that you?\nthe first character nods.");
    // A one-word line that is also in the action does not shield the action.
    expect(hideCastNames(`Mara waves. Pip says: "Mara"`, new Map(), ["Mara", "Pip"], ["Mara"])).toBe(`the first character waves. the second character says: "Mara"`);
  });
});
