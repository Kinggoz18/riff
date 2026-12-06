import { describe, expect, it } from "vitest";
import { chainIdempotencyKey, continuityLine, isChainKeyFor, nextPayload } from "./next.js";
import { CAMERA_PRESETS } from "../cameras/presets.js";
import type { Shot } from "../types.js";

const shot = (over: Partial<Shot> = {}): Shot => ({
  id: "sht_2",
  projectId: "prj_1",
  index: 1,
  title: "Shot 2",
  prompt: "the boat",
  durationSec: 4,
  cameraPresetId: null,
  stylePresetId: null,
  startFrom: "blank",
  startImageAssetId: null,
  mood: "",
  lighting: "",
  framing: "",
  cut: "continue",
  references: [],
  latestGenerationId: null,
  trimInMs: 0,
  trimOutMs: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

describe("nextPayload", () => {
  it("continue uses the last frame", () => {
    const got = nextPayload({ generationId: "gen_1", lastAssetId: "ast_last" }, shot({ cut: "continue" }), null);
    expect(got).toEqual({ startImageAssetId: "ast_last", startFrom: "previous" });
  });

  it("hard cut uses the panel", () => {
    const got = nextPayload(
      { generationId: "gen_1", lastAssetId: "ast_last" },
      shot({ cut: "hard", startFrom: "image", startImageAssetId: "ast_panel" }),
      { id: "ast_panel", source: "frame" },
    );
    expect(got).toEqual({ startImageAssetId: "ast_panel", startFrom: "image" });
  });

  it("user first frame wins", () => {
    const got = nextPayload(
      { generationId: "gen_1", lastAssetId: "ast_last" },
      shot({ cut: "continue", startFrom: "image", startImageAssetId: "ast_user" }),
      { id: "ast_user", source: "upload" },
    );
    expect(got).toEqual({ startImageAssetId: "ast_user", startFrom: "image" });
  });

  it("missing start does not enqueue", () => {
    expect(nextPayload({ generationId: "gen_1", lastAssetId: null }, shot({ cut: "continue" }), null)).toBeNull();
    expect(nextPayload({ generationId: "gen_1", lastAssetId: "ast_last" }, shot({ cut: "hard" }), null)).toBeNull();
  });

  it("only returns a start image id", () => {
    const got = nextPayload({ generationId: "gen_1", lastAssetId: "ast_last" }, shot({ cut: "continue" }), null);
    expect(got).toEqual({ startImageAssetId: "ast_last", startFrom: "previous" });
    expect(got).not.toHaveProperty("frame_images");
    expect(got).not.toHaveProperty("input_references");
  });
});

describe("chainIdempotencyKey", () => {
  it("is stable for the same shot and generation", () => {
    expect(chainIdempotencyKey("sht_2", "gen_1")).toBe("chain:sht_2:gen_1");
  });

  it("names a continuation without replacing the original key", () => {
    expect(chainIdempotencyKey("sht_2", "gen_1", 1)).toBe("chain:sht_2:gen_1:r1");
    expect(isChainKeyFor("chain:sht_2:gen_1", "sht_2", "gen_1")).toBe(true);
    expect(isChainKeyFor("chain:sht_2:gen_1:r1", "sht_2", "gen_1")).toBe(true);
    expect(isChainKeyFor("chain:sht_3:gen_1", "sht_2", "gen_1")).toBe(false);
  });
});

describe("continuity line", () => {
  it("continue prompt opens with the previous end state", () => {
    expect(continuityLine({ prompt: "A kite lifts off. Ends with: The kite drifts out of frame.", cameraPresetId: "push-in" }, CAMERA_PRESETS)).toBe("Continues directly from the previous shot: The kite drifts out of frame. Keep the camera moving: slow push in.");
    expect(continuityLine({ prompt: "A kite lifts off.", cameraPresetId: "static" }, CAMERA_PRESETS)).toBe("Continues directly from the previous shot. Keep the camera still.");
    expect(continuityLine({ prompt: "A kite lifts off.", cameraPresetId: null }, CAMERA_PRESETS)).toBe("Continues directly from the previous shot.");
  });
});
