import { describe, expect, it } from "vitest";
import { parseWorld, worldToJson } from "../planner/world.js";
import { applyMemoryPatch } from "./memory.js";
import { compileShot } from "./compile.js";

describe("project model migration", () => {
  it("lifts old Planner cast, look and scene once and keeps the old readers in sync", () => {
    const reference = { source: { type: "reference", id: "ref_maya" }, role: "identity", strength: 0.8, character: "Maya" };
    const world = parseWorld({ defaults: { references: [reference], stylePresetId: "cel" }, scene: { setting: "A quiet street" } });
    expect(world.memory?.cast[0]).toMatchObject({ name: "Maya", references: [reference] });
    expect(world.memory?.look.stylePackId).toBe("cel");
    expect(world.memory?.scene?.setting).toBe("A quiet street");
    expect(parseWorld(worldToJson(world)).memory?.cast).toHaveLength(1);
    const memory = applyMemoryPatch(world.memory!, 0, { cast: [] });
    const saved = parseWorld(worldToJson({ ...world, memory }));
    expect(saved.memory?.cast).toEqual([]);
    expect(saved.defaults?.references).toEqual([]);
  });
  it("keeps legacy sheet pictures as ReferenceUse and gives unnamed old people stable names", () => {
    const world = parseWorld({ defaults: { references: [{ source: { type: "avatar", id: "ava_a" }, role: "identity", strength: 1 }] } });
    expect(world.memory?.cast[0]?.name).toBe("Character A");
    expect(parseWorld(worldToJson(world))).toEqual(world);
  });
  it("keeps scene pictures in World rather than adding places to Cast", () => {
    const scene = { source: { type: "asset", id: "ast_place" }, role: "scene", strength: 0.8 };
    const world = parseWorld({ defaults: { references: [scene], stylePresetId: null }, sceneNotes: { ast_place: { summary: "An alley", places: [] } } });
    expect(world.memory?.cast).toEqual([]);
    expect(world.memory?.sceneReferences).toEqual([scene]);
    expect(world.memory?.sceneNotes.ast_place?.summary).toBe("An alley");
    expect(parseWorld(worldToJson(world)).defaults?.references).toEqual([scene]);
  });
  it("does not charge description-only people or provider ids against the picture limit", () => {
    const world = parseWorld({ memory: { cast: [{ id: "sol", name: "Sol", description: "A red coat", pin: "always", identityAssets: [{ provider: "p", assetId: "identity" }] }] } });
    const result = compileShot({ userText: "Sol waits.", memory: world.memory, refCap: 0, room: 1000 });
    expect(result.blocked).toBeUndefined();
    expect(result.notes).toContain("No picture for Sol, so the model only reads the description.");
  });
});
