import { describe, expect, it } from "vitest";
import { compileShot } from "../harness/compile.js";
import { emptyMemory, parseMemory } from "../harness/memory.js";
import { settingWithPlace, shotPlaces } from "./shot-place.js";

const PLACES = [{ name: "Public pool", dressing: "lane dividers, pool edge tiles" }, { name: "Thrift shop", dressing: "shelves of ceramics and glassware, fluorescent light" }, { name: "Diner", dressing: "red vinyl booths, neon sign" }];
/** A vlog plan: shots 5 and 6 both in the thrift shop; 6 is a close-up of a pot that names no place. */
const SHOTS = [
  "Maya stands at the edge of the public pool at dawn and talks to the lens.",
  "Maya swims across the public pool.",
  "Maya pushes through the door of the thrift shop.",
  "Maya picks a terracotta pot off a crowded shelf in the thrift shop.",
  "Close on the terracotta pot in Maya's hands as she turns it to check the drainage holes.",
  "Maya slides into a red booth at the diner.",
].map((prompt) => ({ prompt }));

describe("every shot of a scene is set in that scene's place", () => {
  it("a shot that names no place takes the place of the shot before it", () => {
    expect(shotPlaces(SHOTS, PLACES).map((row) => row?.name)).toEqual(["Public pool", "Public pool", "Thrift shop", "Thrift shop", "Thrift shop", "Diner"]);
  });
  it("a planned location wins over the words; shots before the first named place take it; no places, no place", () => {
    expect(shotPlaces([{ prompt: "Close on her hands." }, { prompt: "She swims.", location: "public pool" }], PLACES).map((row) => row?.name)).toEqual(["Public pool", "Public pool"]);
    expect(shotPlaces([{ prompt: "At the diner.", location: "Thrift shop" }], PLACES)[0]!.name).toBe("Thrift shop");
    expect(shotPlaces(SHOTS, [])).toEqual(SHOTS.map(() => null));
    // What is said is not where it is.
    expect(shotPlaces([{ prompt: 'Maya says "meet me at the diner"' }], PLACES)).toEqual([null]);
  });
  it("what is sent: the close-up carries the thrift shop, as the shot before it does", () => {
    const memory = parseMemory({ ...emptyMemory(), places: PLACES.map((row) => ({ ...row, time: "", weather: "" })) });
    const settled = shotPlaces(SHOTS, PLACES);
    const sent = compileShot({ userText: SHOTS[4]!.prompt, spec: { setting: settingWithPlace(undefined, settled[4]!) }, memory, room: 3000 }).prompt;
    expect(sent).toContain("Thrift shop: shelves of ceramics and glassware, fluorescent light.");
    // Before: the same words with no setting carry no place at all.
    expect(compileShot({ userText: SHOTS[4]!.prompt, memory, room: 3000 }).prompt).not.toContain("Thrift shop:");
    expect(settingWithPlace("shelves, glass", { name: "Thrift shop" })).toBe("Thrift shop: shelves, glass");
    expect(settingWithPlace("inside the thrift shop", { name: "Thrift shop" })).toBe("inside the thrift shop");
  });
});
