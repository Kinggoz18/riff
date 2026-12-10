import { describe, expect, it } from "vitest";
import { assertPlanPayload, planIdempotencyKey } from "./plan.js";

// A stand-in hash: the same text gives the same digest, different text a different one.
const fresh = () => { let text = ""; return { update: (c: Uint8Array) => { text += new TextDecoder().decode(c); }, digestHex: () => [...text].reduce((n, ch) => (Math.imul(n, 31) + ch.charCodeAt(0)) >>> 0, 7).toString(16).padStart(32, "0") }; };
const photo = { source: { type: "asset", id: "ast_PHOTO" }, role: "identity", strength: 0.8 } as const;

describe("a plan's start pictures", () => {
  it("are kept when sent, and left out when none are", () => {
    const sent = assertPlanPayload({ projectId: "prj", short: "Bring my photo to life.", format: "photo-to-life", references: [photo], starts: [photo] });
    expect(sent.starts).toEqual([photo]);
    expect(assertPlanPayload({ projectId: "prj", short: "A short story.", starts: [] })).not.toHaveProperty("starts");
    expect(() => assertPlanPayload({ projectId: "prj", short: "A short story.", starts: "ast_PHOTO" })).toThrow("References must be a list.");
  });

  it("make a different plan from the same words, and leave every other plan's key as it was", () => {
    const base = assertPlanPayload({ projectId: "prj", short: "Bring my photo to life.", format: "photo-to-life", references: [photo] });
    const started = assertPlanPayload({ projectId: "prj", short: "Bring my photo to life.", format: "photo-to-life", references: [photo], starts: [photo] });
    expect(planIdempotencyKey(started, fresh())).not.toBe(planIdempotencyKey(base, fresh()));
    expect(planIdempotencyKey(assertPlanPayload({ projectId: "prj", short: "Bring my photo to life.", format: "photo-to-life", references: [photo], starts: [] }), fresh())).toBe(planIdempotencyKey(base, fresh()));
  });
});
