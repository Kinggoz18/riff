import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { buildImageInput, emptyImagePayload, encodeRolePick, FAL_SCHEMA_SNAPSHOT, falCallRates, imageResolution, providerPresets, REPLICATE_SCHEMA_SNAPSHOT, replicateListedRates, requestedImageSize } from "@riff/core";
import { openLocal } from "../runtime.js";
import { estimateFromQuery } from "./estimate-job.js";
import { listedCallCost } from "./record.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-picture-size-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

const QUERY = { durationSec: 0, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false } as const;

describe("a picture's price line is its hold", () => {
  it("for every pinned picture model, with no size chosen and with each size it lists", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    try {
      s.settings.set("autoTagNewItems", false);
      const pins = providerPresets().filter((pin) => pin.role === "image" || pin.role === "imageEdit");
      const seen = new Set<string>();
      for (const pin of pins) {
        const key = `${pin.provider}:${pin.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const schema = (pin.provider === "fal" ? FAL_SCHEMA_SNAPSHOT : REPLICATE_SCHEMA_SNAPSHOT)[pin.id];
        const rates = pin.provider === "fal" ? falCallRates(pin.id) : replicateListedRates(pin.id);
        // What the worker holds: the price of the size the built request names.
        const hold = (resolution: string) => {
          const input = buildImageInput(schema, { ...emptyImagePayload(), prompt: "x", resolution, aspectRatio: "16:9" }, {});
          return listedCallCost({ pick: { id: pin.id }, modelRates: rates, units: 1, resolution: requestedImageSize(schema, input) });
        };
        const shown = async (kind: "image" | "image-edit", resolution?: string) => (await estimateFromQuery({
          dataDir: s.dataDir, settings: s.settings, roles: { ...s.settings.getModelRoles(), image: encodeRolePick(pin.provider, pin.id), imageEdit: encodeRolePick(pin.provider, pin.id) },
          query: { ...QUERY, kind, modelRates: { id: pin.id, rates }, ...(resolution ? { resolution } : {}) },
        })).oneTake;
        // No size chosen: the request and the price line both take the model's default size.
        expect(await shown("image"), key).toBe(hold(imageResolution(schema)));
        expect(await shown("image-edit"), key).toBe(hold(imageResolution(schema)));
        const listed = new Set(["1K", "2K", "4K", ...((schema?.components?.schemas?.Input?.properties?.resolution as { enum?: string[] } | undefined)?.enum ?? [])]);
        for (const size of listed) expect(await shown("image", size), `${key} ${size}`).toBe(hold(size));
      }
      expect(seen.size).toBe(12);
    } finally {
      s.db.close();
    }
  });
});
