import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openLocal } from "../runtime.js";
import { avatarFaceUses } from "./video-api.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const NOW = "2026-11-09T00:00:00.000Z";

describe("face pictures beside a start frame", () => {
  it("send each avatar's cover picture once, within room, and never another owner's", async () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-faces-")); dirs.push(dir);
    mkdirSync(join(dir, "files"), { recursive: true }); writeFileSync(join(dir, "secret.key"), randomBytes(32));
    const s = openLocal({ dataDir: dir, start: false });
    const avatar = (id: string, ownerId: string, views: Array<[string, number]>) => s.repository.saveAvatar({ id, ownerId, name: id === "ava_mara" ? "Mara" : "Ines", look: "look", locked: true, views: views.map(([assetId, position], i) => ({ id: `${id}_v${i}`, label: "Front", assetId, position })), createdAt: NOW, updatedAt: NOW });
    await avatar("ava_mara", "local", [["ast_side", 1], ["ast_face", 0]]);
    await avatar("ava_ines", "someone-else", [["ast_ines", 0]]);
    expect(await avatarFaceUses(s.repository, "local", ["ava_mara", "ava_mara", "ava_ines"], [], 3)).toEqual([{ source: { type: "asset", id: "ast_face" }, role: "identity", strength: 1, character: "Mara" }]);
    expect(await avatarFaceUses(s.repository, "local", ["ava_mara"], [], 0)).toEqual([]);
    expect(await avatarFaceUses(s.repository, "local", ["ava_mara"], [{ source: { type: "asset", id: "ast_face" }, role: "identity", strength: 1 }], 3)).toEqual([]);
    s.db.close();
  });
});
