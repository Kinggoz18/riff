import { describe, expect, it } from "vitest";
import { INCOMING_UPLOAD_MAX_AGE_MS, incomingUploadKey, isOwnIncomingUpload, isStaleIncomingUpload } from "./incoming-uploads.js";

const HEX = "0123456789abcdef01234567";
const NOW = Date.UTC(2026, 11, 7);

describe("uploads waiting in storage", () => {
  it("are keyed by owner and time, and only their owner can finish them", () => {
    const key = incomingUploadKey("acc_01ABC", NOW, HEX);
    expect(key).toBe(`incoming/acc_01abc/${NOW}-${HEX}`);
    expect(isOwnIncomingUpload(key, "acc_01ABC")).toBe(true);
    expect(isOwnIncomingUpload(key, "acc_02XYZ")).toBe(false);
    // Anything that is not a waiting upload is never finished: an asset's key, a path out of the prefix, a short id.
    for (const other of ["assets/acc_01abc/ast_1/original.mp4", `incoming/acc_01abc/../x/${NOW}-${HEX}`, `incoming/acc_01abc/${NOW}-abc`, `incoming/acc_01abc/${NOW}-${HEX}/more`]) {
      expect(isOwnIncomingUpload(other, "acc_01ABC"), other).toBe(false);
    }
  });

  it("are stale once older than a day, so upkeep removes what a browser never finished", () => {
    const key = incomingUploadKey("acc_01ABC", NOW, HEX);
    expect(isStaleIncomingUpload(key, NOW + INCOMING_UPLOAD_MAX_AGE_MS)).toBe(false);
    expect(isStaleIncomingUpload(key, NOW + INCOMING_UPLOAD_MAX_AGE_MS + 1)).toBe(true);
    expect(isStaleIncomingUpload("assets/acc_01abc/ast_1/original.mp4", NOW * 2)).toBe(false);
  });
});
