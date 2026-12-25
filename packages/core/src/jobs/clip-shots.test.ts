import { describe, expect, it } from "vitest";
import { FAL_SCHEMA_SNAPSHOT } from "../provider/fal/snapshot.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "../provider/replicate/snapshot.js";
import { withShotsAsTold } from "./clip-shots.js";

const O3 = "fal-ai/kling-video/o3/standard/reference-to-video", OMNI = "kwaivgi/kling-v3-omni-video", SEEDANCE = "bytedance/seedance-2.0", K45 = "kwaivgi/kling-v4.5-preview";
const HEAD = "What happens, in short: Maya fixes the lamp. It is cut between these camera angles, each at its second: ";
const AFTER = "\nPeople in frame are limited to @Element1. Scene: a cluttered bedroom. Scene lighting: one lamp. Filmed by hand. @Element1: short black beard, navy shirt.\n\n@Element1: identity of this character, keep face and features.";
const LIST = `${HEAD}[0-1.4s] Medium close-up: @Element1 lifts the lamp. @Element1 says: "Okay." [1.4-3.1s] Close-up: her thumb clicks it on. [3.1-6s] Medium shot: she flops back.${AFTER}`;
const sent = (modelId: string, over: Record<string, unknown> = {}, seconds?: number) => withShotsAsTold({ prompt: LIST, duration: "6", start_image_url: "https://x/a.png", ...over } as never, { schema: (FAL_SCHEMA_SNAPSHOT as never)[modelId] ?? (REPLICATE_SCHEMA_SNAPSHOT as never)[modelId], modelId, seconds, added: ["Filmed by hand.", "@Element1: short black beard, navy shirt."] }) as Record<string, unknown>;

describe("a clip's shots in a field of their own", () => {
  it("go as a list with whole seconds that add up to the clip, in place of the prompt", () => {
    const input = sent(O3);
    expect(input).not.toHaveProperty("prompt");
    expect(input).toMatchObject({ duration: "6", start_image_url: "https://x/a.png", shot_type: "customize" });
    const shots = input.multi_prompt as Array<{ prompt: string; duration: string }>;
    expect(shots.map((shot) => shot.duration)).toEqual(["1", "2", "3"]);
    // Each is told by its own words alone, so it also says where it is, who is who and how it is filmed.
    expect(shots[1]!.prompt).toBe("Close-up: her thumb clicks it on. Scene: a cluttered bedroom. @Element1: short black beard, navy shirt. Scene lighting: one lamp. Filmed by hand. People in frame are limited to @Element1. @Element1: identity of this character, keep face and features.");
    for (const shot of shots) expect(shot.prompt.length).toBeLessThanOrEqual(512);
  });
  it("leave room for what the names in them grow by before the maker counts", () => {
    const asCounted = (text: string) => text.replace(/@(Element|Image|Video)(\d+)/g, (_all, kind: string, n: string) => `<<<${kind.toLowerCase()}_${n}>>>`).length;
    const after = "\nSetting: a ruined red wasteland under a dark sky, broken rock floating in the haze. Mood: tense and loud. Lighting: low sun through dust, long shadows. Look: hand-drawn anime with bold line work and flat colour.\n@Element1: a grown man with short blond hair and a white cloak with red flames. @Element2: a wiry young man in a red vest and a straw hat.";
    for (const id of [O3, "fal-ai/kling-video/o3/pro/reference-to-video"]) for (let extra = 0; extra < 60; extra += 1) for (const long of [1, 6]) {
      const first = `Wide shot, tracking left: ${"@Element1 swings at @Element2 and @Element2 ducks. ".repeat(long * 2)}${"a".repeat(extra)}`;
      const shots = sent(id, { prompt: `${HEAD}[0-3s] ${first} [3-6s] Close-up: @Element2 grins at @Element1.${after}` }).multi_prompt as Array<{ prompt: string }>;
      for (const shot of shots) expect(asCounted(shot.prompt), `${id} ${extra} ${long}`).toBeLessThanOrEqual(512);
      expect(shots[0]!.prompt).toContain("@Element1 swings at @Element2");
    }
  });
  it("go as text beside the prompt where the schema asks for both", () => {
    const input = sent(OMNI, { duration: 6 });
    expect(input.prompt).toBe(LIST);
    const shots = JSON.parse(String(input.multi_prompt)) as Array<{ prompt: string; duration: number }>;
    expect(shots.map((shot) => shot.duration)).toEqual([1, 2, 3]);
    expect(shots.reduce((sum, shot) => sum + shot.duration, 0)).toBe(input.duration);
  });
  it("are never more than the field takes, or than the clip has seconds", () => {
    const nine = `${HEAD}${Array.from({ length: 9 }, (_v, i) => `[${i}-${i + 1}s] Close-up: move ${i + 1}.`).join(" ")}`;
    const shots = sent(O3, { prompt: nine, duration: "9" }).multi_prompt as Array<{ prompt: string; duration: string }>;
    expect(shots).toHaveLength(6);
    expect(shots.reduce((sum, shot) => sum + Number(shot.duration), 0)).toBe(9);
    for (let i = 1; i <= 9; i += 1) expect(shots.map((shot) => shot.prompt).join(" ")).toContain(`move ${i}.`);
    expect(sent(O3, { duration: "3" }).multi_prompt).toHaveLength(3);
  });
  it("tell two shots as one without losing the second, or anything said in it", () => {
    const angle = (i: number, said = "") => `[${i}-${i + 1}s] Close-up, right beside her hand, following it down: move ${i} takes the socks off the pile. ${"She throws one of them over her shoulder without looking. ".repeat(5)}${said}`;
    const long = `${HEAD}${[0, 1, 2, 3, 4].map((i) => angle(i)).join(" ")} ${angle(5, 'She says: "And that is the last of them."')} [6-9s] Medium shot: she flops back.`;
    const shots = (sent(O3, { prompt: long, duration: "9" }).multi_prompt as Array<{ prompt: string }>).map((shot) => shot.prompt);
    expect(shots).toHaveLength(6);
    for (const shot of shots) expect(shot.length).toBeLessThanOrEqual(512);
    for (let i = 0; i < 6; i += 1) expect(shots.join(" ")).toContain(`move ${i} takes the socks off the pile.`);
    expect(shots.join(" ")).toContain('"And that is the last of them."');
    expect(shots.some((shot) => shot.includes(" Then: "))).toBe(true);
  });
  it("lose nothing that anybody says, however little room two shots told as one have for it", () => {
    const said = ["Give me your hand. Now, Jonas!", "I can't reach you!"], man = " (a rough, deep man's voice, late 30s, General American accent, brisk pace) says, shouted down to the boy over the noise of the ice, short and hard: ";
    const rows = Array.from({ length: 8 }, (_row, i) => `[${i}-${i + 1}s] Medium shot, low on the ice, skidding backwards with them as they come: number ${i} of the plates in front of them swings away from the bank with a groan and leaves a gap of black water between them and the reeds as wide as a parked car.${i === 5 || i === 6 ? ` @Element1${man}"${said[i - 5]}"` : ""}`);
    const shots = (sent(O3, { prompt: `${HEAD}${rows.join(" ")}\nScene: a frozen river. Nobody stands idle.`, duration: "8" }).multi_prompt as Array<{ prompt: string }>).map((shot) => shot.prompt);
    expect(shots).toHaveLength(6);
    for (const shot of shots) { expect(shot.length).toBeLessThanOrEqual(512); expect((shot.match(/"/g) ?? []).length % 2, shot).toBe(0); }
    for (const line of said) expect(shots.filter((shot) => shot.includes(`"${line}"`)), line).toHaveLength(1);
  });
  it("know a line from the words around it: a label in it ends no list, and one that stands after the list is told once", () => {
    const list = `${HEAD}[0-2s] Close-up: the strap snaps on. [2-6s] Wide shot: three straps on the stone. @Element1 says: "One strap. Colours: sand, sage and black. Link below."\nScene: a stone table.\n@Element1 says, low and close: "And that is all. Really."`;
    const shots = (sent(O3, { prompt: list }).multi_prompt as Array<{ prompt: string }>).map((shot) => shot.prompt);
    expect(shots[1]).toContain('"One strap. Colours: sand, sage and black. Link below."');
    expect(shots[0]).not.toMatch(/Link below|And that is all|Really/);
    expect(shots.filter((shot) => shot.includes('"And that is all. Really."'))).toHaveLength(1);
    for (const shot of shots) expect(shot).toContain("Scene: a stone table.");
  });
  it("cut a long shot to its room and stay in the prompt beside an end picture, which bars the field", () => {
    const long = `${HEAD}[0-2s] Close-up: ${"her hand turns the key. ".repeat(40)}[2-6s] Wide shot: she runs.`;
    for (const shot of sent(O3, { prompt: long }).multi_prompt as Array<{ prompt: string }>) expect(shot.prompt.length).toBeLessThanOrEqual(512);
    const ended = sent(O3, { end_image_url: "https://x/b.png" });
    expect(ended).not.toHaveProperty("multi_prompt");
    expect(ended.prompt).toContain("[0-1s] Medium close-up");
  });
});

describe("a clip's shots in its prompt", () => {
  it("are told in the model's own way, and left as Riff writes them where that is one it reads", () => {
    expect(sent(K45).prompt).toBe(LIST);
    expect(sent(SEEDANCE).prompt).toContain("one after the other: Shot 1: Medium close-up: @Element1 lifts the lamp.");
    expect(sent("google/veo-3.1").prompt).toContain("[00:00-00:01] Medium close-up");
  });
  it("last as long as the clip does, where it is made longer than its shot was planned", () => {
    expect(sent("google/veo-3.1", { duration: 8 }, 8).prompt).toMatch(/\[00:00-00:02\] Medium close-up.*\[00:02-00:04\] Close-up.*\[00:04-00:08\] Medium shot/s);
    expect((sent(O3, { duration: "12" }, 12).multi_prompt as Array<{ duration: string }>).map((shot) => shot.duration)).toEqual(["3", "3", "6"]);
    expect(sent(K45, {}, 6).prompt).toBe(LIST);
  });
  it("change nothing about a clip of one view", () => {
    const input = { prompt: "Maya pours the tea.", duration: 5 };
    for (const id of [O3, OMNI, SEEDANCE]) expect(withShotsAsTold(input, { schema: null, modelId: id })).toBe(input);
  });
});
