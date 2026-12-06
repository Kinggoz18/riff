import { describe, expect, it } from "vitest";
import { buildRegistry, builtInExtensions, extensionCallUsd, parseMcpToolExtension } from "./registry.js";

describe("extensions", () => {
  it("registers Replicate and Fal as built-ins whose clients are the existing ones", () => {
    const built = builtInExtensions();
    expect(built.map((e) => e.id)).toEqual(["replicate", "fal"]);
    expect(built.every((e) => e.builtIn && e.type === "provider")).toBe(true);
    expect(built[0]!.client("fake-token").kind).toBe("replicate");
    expect(built[1]!.client("fake-token").kind).toBe("fal");
  });

  it("reads a tool entry and treats a missing cost as unknown", () => {
    const ext = parseMcpToolExtension({ id: "poster-maker", tool: "make_poster", produces: "image", inputs: { prompt: { type: "string", required: true } } });
    expect(ext).toMatchObject({ type: "mcp-tool", id: "poster-maker", label: "poster-maker", cost: { kind: "unknown" } });
    expect(extensionCallUsd(ext.cost)).toBeNull();
    expect(extensionCallUsd({ kind: "per-call", usd: 0.05 })).toBe(0.05);
    expect(extensionCallUsd({ kind: "per-second", usd: 0.1 }, 4)).toBe(0.4);
  });

  it("reads menus, defaults and descriptions, and drops what does not fit", () => {
    const ext = parseMcpToolExtension({ id: "poster", tool: "make", produces: "image", inputs: {
      style: { type: "string", options: ["flat", "photo", 3], default: "photo", description: " How it looks " },
      steps: { type: "number", options: [10, 20], default: 15 },
      loud: { type: "boolean", options: ["x"], default: true },
    } });
    expect(ext.inputs.style).toEqual({ type: "string", options: ["flat", "photo"], default: "photo", description: "How it looks" });
    expect(ext.inputs.steps).toEqual({ type: "number", options: [10, 20] });
    expect(ext.inputs.loud).toEqual({ type: "boolean", default: true });
  });

  it("refuses what it cannot read and any id used twice or taken by a built-in", () => {
    const ok = { id: "tts", tool: "speak", produces: "audio" };
    expect(() => parseMcpToolExtension({ ...ok, id: "Bad Id" })).toThrow(/id/);
    expect(() => parseMcpToolExtension({ ...ok, produces: "smell" })).toThrow(/say what it makes/);
    expect(() => parseMcpToolExtension({ ...ok, inputs: { a: { type: "object" } } })).toThrow(/valid type/);
    expect(() => buildRegistry([ok, ok])).toThrow(/already used/);
    expect(() => buildRegistry([{ ...ok, id: "fal" }])).toThrow(/already used/);
    expect(buildRegistry([ok]).map((e) => e.id)).toEqual(["replicate", "fal", "tts"]);
  });
});
