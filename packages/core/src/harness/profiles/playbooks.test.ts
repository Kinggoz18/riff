import { describe, expect, it } from "vitest";
import { providerPresets } from "../../provider/presets.js";
import { FAL_SCHEMA_SNAPSHOT } from "../../provider/fal/snapshot.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "../../provider/replicate/snapshot.js";
import { inputProps, videoLimitsFromSchema } from "../../provider/schema.js";
import policy from "../../router/policy.json";
import { playbookFor, planningHint, resolveProfile } from "./index.js";

const SCHEMAS = { ...FAL_SCHEMA_SNAPSHOT, ...REPLICATE_SCHEMA_SNAPSHOT };
/** Every model Riff offers to make a clip with, from words or a picture. */
const OFFERED = [...new Set([...providerPresets().filter((row) => row.role === "videoPreview" || row.role === "videoFinal").map((row) => row.id), ...Object.keys(policy.models).map((key) => key.slice(key.indexOf(":") + 1))])];

describe("how each model takes the shots of a clip", () => {
  it("is known for every model Riff offers, but the one whose cuts are in its layout clip", () => {
    expect(OFFERED.length).toBeGreaterThan(10);
    for (const id of OFFERED) {
      const book = playbookFor(id);
      if (id.endsWith("/3d-to-video")) { expect(book.clipShotsMax, id).toBeNull(); continue; }
      expect(book.clipShotsMax, id).toBeGreaterThan(1);
      expect(book.clipSecondsMax, id).toBeGreaterThan(0);
      // Read, never supposed: it says where.
      expect(resolveProfile(id).sources?.length, id).toBeGreaterThan(0);
    }
  });
  it("never says a clip holds more seconds than its own schema makes", () => {
    for (const id of OFFERED) {
      const longest = SCHEMAS[id] ? videoLimitsFromSchema(SCHEMAS[id], id).output : null, book = playbookFor(id);
      const max = longest?.max ?? (longest?.durations.length ? Math.max(...longest.durations) : null);
      if (max && book.clipSecondsMax) expect(book.clipSecondsMax, id).toBeLessThanOrEqual(max);
    }
  });
  it("is a field only where the schema has one, and holds together: its shots fit in its longest clip", () => {
    for (const id of OFFERED) {
      const book = playbookFor(id);
      // Kling 4.0 reads its shots from the prompt whoever sells it, where a shot is not held to the field's 512 characters.
      if (SCHEMAS[id] && !id.startsWith("kling/v4/")) expect("multi_prompt" in inputProps(SCHEMAS[id]), id).toBe(book.shotList === "field");
      if (book.shotList === "field") expect(book, id).toMatchObject({ shotWholeSec: true, shotLeastSec: 1, shotWordsMax: 512 });
      if (book.clipShotsMax && book.clipSecondsMax && book.shotLeastSec) expect(book.clipShotsMax * book.shotLeastSec, id).toBeLessThanOrEqual(book.clipSecondsMax);
    }
  });
  it("is one family's answer whichever provider sells it, and nothing is claimed for a model nobody read about", () => {
    expect(playbookFor("fal-ai/kling-video/o3/pro/reference-to-video")).toEqual(playbookFor("kwaivgi/kling-v3-omni-video"));
    expect(playbookFor("bytedance/seedance-2.0/fast/reference-to-video")).toEqual(playbookFor("bytedance/seedance-2.0-fast"));
    for (const id of ["acme/image-to-video", "kwaivgi/kling-v2.5-turbo-pro", "wan-video/wan-2.5-i2v", "google/veo-3", "minimax/hailuo-02", null]) expect(playbookFor(id), String(id)).toMatchObject({ clipShotsMax: null, shotList: "times", shotLeastSec: null, fastApart: false, oneTake: null });
  });
  it("tells a planner of angles what the family asks of an angle, and any other what it always did", () => {
    expect(planningHint("bytedance/seedance-2.0")).toContain("strongest at product shots");
    expect(planningHint("bytedance/seedance-2.0", true)).toContain("one camera move to an angle");
    expect(planningHint("kwaivgi/kling-v4.5-preview", true)).toBe(planningHint("kwaivgi/kling-v4.5-preview"));
    expect(resolveProfile("acme/other").craftHint).toBeUndefined();
    expect(planningHint("acme/other", true)).toBe("");
  });
});
