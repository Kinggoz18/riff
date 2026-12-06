import { createHash } from "node:crypto";
import type { HashFactory, IncrementalHash } from "@riff/core";

class NodeSha256 implements IncrementalHash {
  private readonly h = createHash("sha256");
  update(chunk: Uint8Array): void {
    this.h.update(chunk);
  }
  digestHex(): string {
    return this.h.digest("hex");
  }
}

export const nodeSha256: HashFactory = () => new NodeSha256();
