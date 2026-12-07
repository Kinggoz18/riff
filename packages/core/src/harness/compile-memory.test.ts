import { describe, expect, it } from "vitest";
import { compileShot, looksNonEnglish } from "./compile.js";
import { emptyMemory, namedCast, type CastItem } from "./memory.js";

const cast = (over: Partial<CastItem>): CastItem => ({ id: "c1", name: "Maya", kind: "person", sourceId: null, sheetAssetId: "ast_1", viewAssetIds: [], description: "braids and a leather jacket", pin: "named", references: [{ source: { type: "asset", id: "ast_1" }, role: "identity", strength: 1 }], identityAssets: [], ...over });
const memory = (c: CastItem[], rules: Array<{ id: string; text: string; pin: "always" | "named" }> = []) => ({ ...emptyMemory(), cast: c, rules });
const base = { modelId: "kwaivgi/kling-v4.0", room: 600 };

describe("compile uses project memory", () => {
  it("finds cast named in the words, whole word only", () => {
    expect(namedCast("Maya walks in.", memory([cast({})]))).toEqual(["Maya"]);
    expect(namedCast("Mayan ruins at dawn.", memory([cast({})]))).toEqual([]);
  });
  it("adds a named person's description, and skips a person who is not named or pinned", () => {
    const m = memory([cast({}), cast({ id: "c2", name: "Leo", description: "a tall man" })]);
    const r = compileShot({ ...base, userText: "Maya walks through the crowd.", memory: m });
    expect(r.additions.map((a) => a.text)).toEqual(["Maya: braids and a leather jacket."]);
    expect(r.additions[0]!.reason).toBe("This project's cast: named or picked in this take");
  });
  it("adds a pinned person even when not named, and a named-only World rule when its subject is named", () => {
    const m = memory([cast({ pin: "always" })], [{ id: "r1", text: "Maya always wears headphones", pin: "named" }]);
    const r = compileShot({ ...base, userText: "A quiet street.", memory: m });
    expect(r.additions.map((a) => a.id)).toEqual(["cast-c1"]);
    const named = compileShot({ ...base, userText: "Maya on a quiet street.", memory: m });
    expect(named.additions.map((a) => a.id)).toContain("rule-r1");
  });
  it("notes a shot that conflicts with a World rule and changes nothing", () => {
    const m = memory([], [{ id: "r1", text: "No visible logos", pin: "always" }]);
    const r = compileShot({ ...base, userText: "A runner in a shirt with visible logos.", memory: m });
    expect(r.flags.join(" ")).toMatch(/visible logos.*No visible logos/);
    expect(r.prompt).toContain("A runner in a shirt with visible logos.");
  });
  it("past the picture limit keeps named first, then pinned, lists the rest, and blocks when a named person cannot fit", () => {
    const people = [cast({ id: "a", name: "Ana", pin: "always" }), cast({ id: "b", name: "Ben", pin: "always" }), cast({ id: "c", name: "Cy", pin: "named" })];
    const fits = compileShot({ ...base, userText: "Cy waits.", memory: memory(people), refCap: 2 });
    expect(fits.excludedCast).toEqual(["Ben"]);
    expect(fits.blocked).toBeUndefined();
    expect(fits.notes.join(" ")).toMatch(/Left out to fit the model's picture limit: Ben/);
    const blocked = compileShot({ ...base, userText: "Ana, Ben and Cy meet.", memory: memory(people), refCap: 2 });
    expect(blocked.excludedCast).toEqual(["Cy"]);
    expect(blocked.blocked).toMatch(/Cy is named/);
  });
});

describe("compile language and look prefix", () => {
  it("flags non-English words and keeps them untouched", () => {
    expect(looksNonEnglish("Une femme marche dans la rue avec une valise et le chien")).toBe(true);
    expect(looksNonEnglish("夕暮れの街を歩く女性がゆっくり振り返る")).toBe(true);
    expect(looksNonEnglish("A woman walks down the street.")).toBe(false);
    const r = compileShot({ ...base, userText: "夕暮れの街を歩く女性がゆっくり振り返る" });
    expect(r.flags.join(" ")).toMatch(/not in English/);
    expect(r.prompt).toBe("夕暮れの街を歩く女性がゆっくり振り返る");
  });
  it("keeps the avatar look as its own labelled addition and compiles only the typed words", () => {
    const r = compileShot({ ...base, userText: "Maya runs, 8k, masterpiece, at dusk.", prefix: "Maya has braids", photoreal: true });
    expect(r.prompt.startsWith("Maya has braids Maya runs, at dusk.")).toBe(true);
    expect(r.removed.map((x) => x.text)).toEqual(["8k", "masterpiece"]);
    expect(r.additions[0]).toMatchObject({ id: "look-prefix", text: "Maya has braids", reason: "Avatar look" });
    const written = compileShot({ ...base, userText: "Maya runs.", prefix: "Maya has braids", sendAsWritten: true });
    expect(written.prompt).toBe("Maya has braids Maya runs.");
  });
});

describe("compile keeps who and where straight", () => {
  it("a shot with its own place sends that place, not the project's one place", () => {
    const m = { ...memory([]), scene: { setting: "a sunny kitchen", lighting: "", props: "", colours: "", camera: "" } };
    const r = compileShot({ ...base, userText: "Maya dances.", memory: m, spec: { setting: "a city rooftop with string lights", light: "dusk" } });
    expect(r.prompt).toContain("Setting: a city rooftop with string lights, dusk.");
    expect(r.prompt).not.toContain("a sunny kitchen");
  });

  it("who people are is the last thing cut when the words run long", () => {
    const m = memory([cast({})], [{ id: "r1", text: "No visible logos", pin: "always" }]);
    const r = compileShot({ ...base, userText: "Maya walks in.", memory: m, photoreal: true, spec: { shotType: "wide" }, room: 60 });
    expect(r.prompt).toContain("Maya: braids and a leather jacket.");
    expect(r.dropped.map((d) => d.id)).toEqual(expect.arrayContaining(["rule-r1", "photoreal"]));
  });

  it("a product is kept as pictured and at its real size, from the cast or from an attached picture alone", () => {
    const product = cast({ id: "p1", name: "the blue phone", kind: "product", description: "", pin: "named", references: [{ source: { type: "asset", id: "ast_p" }, role: "object", strength: 1 }] });
    expect(compileShot({ ...base, userText: "Maya holds the blue phone.", memory: memory([product]) }).prompt).toContain("Keep the blue phone exactly as in its picture, at its real size, used as what it is.");
    expect(compileShot({ ...base, userText: "Hands hold a phone.", hasObjectPicture: true }).prompt).toContain("Keep the product in its attached picture exactly as it looks, at its real size, used as what it is.");
  });
});
