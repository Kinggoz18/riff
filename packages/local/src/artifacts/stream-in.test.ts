import { afterEach, describe, expect, it } from "vitest";
import { ArtifactStore } from "@riff/core";
import { MemoryStorage } from "@riff/core/testing";
import { nodeSha256 } from "../hash.js";
import { streamToArtifacts } from "./stream-in.js";
import type { Artifact, ArtifactRows } from "@riff/core";

class MemoryRows implements ArtifactRows {
  private rows = new Map<string, Artifact>();
  private takes: Artifact[] = [];
  async get(sha256: string) {
    return this.rows.get(sha256) ?? null;
  }
  async insert(row: Artifact) {
    this.rows.set(row.sha256, row);
  }
  async insertTake(row: Artifact) {
    this.takes.push(row);
  }
  async latestTake(sha256: string) {
    for (let i = this.takes.length - 1; i >= 0; i--) {
      if (this.takes[i]!.sha256 === sha256) return this.takes[i]!;
    }
    return null;
  }
}

describe("stream to artifacts", () => {
  const orig = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = orig;
  });

  it("writes a remote body without buffering the caller", async () => {
    globalThis.fetch = (async () =>
      new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "Content-Type": "video/mp4" } })) as typeof fetch;
    const storage = new MemoryStorage();
    (storage as unknown as { kind: "s3" }).kind = "s3";
    const store = new ArtifactStore(storage, new MemoryRows(), nodeSha256, () => 1);
    const rows = await streamToArtifacts(["https://example.test/clip.mp4"], store, { kind: "video", contentType: "video/mp4", inputs: { n: 1 } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.bytes).toBe(3);
    expect(rows[0]?.kind).toBe("video");
  });
});
