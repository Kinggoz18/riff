import { expect, it } from "vitest";
import { importLine } from "./editor-studio";

it("says what an import brings in, in plain words", () => {
  expect(importLine([{ type: "image/png" }])).toBe("Importing your photo…");
  expect(importLine([{ type: "image/png" }, { type: "image/jpeg" }])).toBe("Importing your photos…");
  expect(importLine([{ type: "video/mp4" }])).toBe("Importing your clip…");
  expect(importLine([{ type: "video/mp4" }, { type: "video/webm" }])).toBe("Importing your clips…");
  expect(importLine([{ type: "video/mp4" }, { type: "image/webp" }])).toBe("Importing your clips and photos…");
});
