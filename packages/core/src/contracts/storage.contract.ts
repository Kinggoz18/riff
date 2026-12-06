import { readAll, type Storage } from "../storage.js";
import { newContext, type ContractContext } from "./context.js";
import { allPages, assert, assertEqual, assertRejects, withSubject, type Runner, type Subject } from "./harness.js";

const bytes = (...b: number[]) => new Uint8Array(b);

async function* chunks(parts: Uint8Array[], failAfter?: number): AsyncGenerator<Uint8Array> {
  let i = 0;
  for (const p of parts) {
    if (failAfter !== undefined && i === failAfter) throw new Error("source broke");
    yield p;
    i++;
  }
}

export function storageContract(t: Runner, make: (ctx: ContractContext) => Promise<Subject<Storage>>): void {
  t.describe("Storage contract", () => {
    const s = withSubject(t, () => make(newContext()));
    const read = async (key: string) => {
      const o = await s().get(key);
      return o === null ? null : Array.from(await readAll(o.body));
    };

    t.it("round-trips bytes from an array or a stream", async () => {
      const info = await s().put("a/one.bin", bytes(1, 2, 3), { contentType: "application/octet-stream" });
      assertEqual(info, { key: "a/one.bin", bytes: 3, contentType: "application/octet-stream" }, "put returns info");
      await s().put("a/two.bin", chunks([bytes(1, 2), bytes(3)]), { contentType: "video/mp4", contentLength: 3 });
      assertEqual(await read("a/two.bin"), [1, 2, 3], "streamed put");
      assertEqual(await s().head("a/two.bin"), { key: "a/two.bin", bytes: 3, contentType: "video/mp4" }, "head");
    });

    t.it("returns null for a missing key", async () => {
      assert((await s().get("nope")) === null && (await s().head("nope")) === null, "missing is null");
    });

    t.it("overwrites, and keeps the old object when a write fails", async () => {
      await s().put("k", bytes(1), { contentType: "x/y" });
      await s().put("k", bytes(2, 2), { contentType: "x/y" });
      assertEqual(await read("k"), [2, 2], "overwrite");
      let threw = false;
      try {
        await s().put("k", chunks([bytes(9), bytes(9)], 1), { contentType: "x/y" });
      } catch {
        threw = true;
      }
      assert(threw, "put rethrows the source error");
      assertEqual(await read("k"), [2, 2], "old object intact after a failed write");
      await assertRejects(s().put("k", bytes(1, 2), { contentType: "x/y", contentLength: 5 }), "invalid_input", "length mismatch");
      assertEqual(await read("k"), [2, 2], "old object intact after a length mismatch");
    });

    t.it("serves byte ranges", async () => {
      await s().put("r", bytes(0, 1, 2, 3, 4, 5, 6, 7, 8, 9), { contentType: "video/mp4" });
      const part = await s().get("r", { range: { start: 2, end: 4 } });
      assert(part, "range found");
      assertEqual(Array.from(await readAll(part.body)), [2, 3, 4], "inclusive range");
      assertEqual(part.range, { start: 2, end: 4 }, "range reported");
      const tail = await s().get("r", { range: { start: 8, end: 99 } });
      assertEqual(tail && Array.from(await readAll(tail.body)), [8, 9], "end clamps");
      const open = await s().get("r", { range: { start: 7 } });
      assertEqual(open && Array.from(await readAll(open.body)), [7, 8, 9], "open-ended range");
      await assertRejects(s().get("r", { range: { start: 10 } }), "invalid_input", "start past the end");
    });

    t.it("lists by prefix, sorted and paged", async () => {
      for (const k of ["p/c", "p/a", "p/b", "q/z"]) await s().put(k, bytes(1), { contentType: "x/y" });
      const keys = (await allPages((cursor) => s().list("p/", cursor === undefined ? { limit: 2 } : { limit: 2, cursor }))).map((o) => o.key);
      assertEqual(keys, ["p/a", "p/b", "p/c"], "prefix list sorted, each once");
    });

    t.it("deletes idempotently", async () => {
      await s().put("d", bytes(1), { contentType: "x/y" });
      await s().delete("d");
      await s().delete("d");
      assert((await s().head("d")) === null, "deleted");
    });

    t.it("rejects unsafe keys", async () => {
      for (const k of ["", "../x", "/a", "a//b", "a/", "A", "a/../b", "a b"]) await assertRejects(s().put(k, bytes(1), { contentType: "x/y" }), "invalid_input", `key "${k}"`);
    });

    t.it("streams a large object without changing it", async () => {
      const chunk = new Uint8Array(64 * 1024).map((_, i) => i % 251);
      const parts = Array.from({ length: 64 }, () => chunk);
      await s().put("big.bin", chunks(parts), { contentType: "video/mp4", contentLength: 64 * chunk.length });
      const o = await s().get("big.bin");
      assert(o && o.info.bytes === 64 * chunk.length, "size");
      let n = 0;
      let ok = true;
      for await (const c of o.body) {
        for (let i = 0; i < c.length; i++) if (c[i] !== ((n + i) % chunk.length) % 251) ok = false;
        n += c.length;
      }
      assert(ok && n === 64 * chunk.length, "content intact");
    });

    t.it("reports usage, a probe result and an optional signed url", async () => {
      await s().put("u", bytes(1, 2, 3, 4), { contentType: "x/y" });
      assert((await s().usage()).bytesUsed >= 4, "usage counts stored bytes");
      assert((await s().test()).ok, "probe succeeds");
      assert((await s().list("riff-probe/")).items.length === 0, "probe cleans up");
      const url = await s().signedUrl("u", 60);
      assert(url === null || /^https?:\/\//.test(url), "signed url is null or http(s)");
      assert((await s().signedUrl("missing-key", 60)) === null, "missing key has no signed url");
      await assertRejects(s().signedUrl("u", 0), "invalid_input", "zero lifetime");
      const get = await s().presignGet("u", 60);
      assert((url === null && get === null) || (typeof get === "string" && /^https?:\/\//.test(get)), "presignGet matches signedUrl");
      assert((await s().presignGet("missing-key", 60)) === null, "missing key has no presignGet");
      await assertRejects(s().presignGet("u", 0), "invalid_input", "zero lifetime");
      await assertRejects(s().put("t", bytes(1), { contentType: "" }), "invalid_input", "empty content type");
      await s().put("neg", bytes(1, 2, 3), { contentType: "video/mp4" });
      await assertRejects(s().get("neg", { range: { start: -1 } }), "invalid_input", "negative range");
    });
  });
}
