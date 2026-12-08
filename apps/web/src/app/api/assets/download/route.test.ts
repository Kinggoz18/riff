import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Asset } from "@riff/core";

/** Made-up files of two people, as the repository and storage hold them; `trashed` is in Trash, so `getAsset` misses it. */
const setup = vi.hoisted(() => ({
  user: "u1" as string | null,
  limits: { maxFiles: 100, maxBytes: 5 * 1024 ** 3 },
  reads: [] as string[],
  ended: [] as string[],
  failAfter: null as number | null,
}));

const bytes = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 0xff);
const FILES: Record<string, { asset: Partial<Asset>; data: Uint8Array }> = {
  a1: { asset: { id: "a1", ownerId: "u1", kind: "image", contentType: "image/png", storageKey: "u1/a1", name: "Hero" }, data: bytes(1200, 1) },
  a2: { asset: { id: "a2", ownerId: "u1", kind: "video", contentType: "video/mp4", storageKey: "u1/a2", name: "Hero" }, data: bytes(70_000, 2) },
  a3: { asset: { id: "a3", ownerId: "u1", kind: "audio", contentType: "audio/mpeg", storageKey: "u1/a3", name: "Voice" }, data: bytes(3000, 3) },
  a4: { asset: { id: "a4", ownerId: "u1", kind: "image", contentType: "image/png", storageKey: "u1/a4", name: "Hero" }, data: bytes(40, 5) },
  b1: { asset: { id: "b1", ownerId: "u2", kind: "image", contentType: "image/png", storageKey: "u2/b1", name: "Theirs" }, data: bytes(10, 4) },
};

vi.mock("@/composition", async () => {
  const { planAssetDownload } = await import("@/asset-download");
  const { RiffError: Err, isRiffError } = await import("@riff/core");
  const who = async () => { if (!setup.user) throw new Err("unauthorized", "Sign in to continue.", "Sign in with your email, then try again."); return { id: setup.user }; };
  return {
    identity: { currentUser: who },
    httpError: (e: unknown) => isRiffError(e) ? { message: e.message, hint: e.hint ?? "", status: e.code === "unauthorized" ? 401 : e.code === "not_found" ? 404 : 400 } : { message: "failed", hint: "", status: 500 },
    prepareAssetDownload: async (items: Array<{ id: string; name?: string }>) => planAssetDownload({
      items,
      ownerId: (await who()).id,
      limits: setup.limits,
      getAsset: async (id: string) => (FILES[id] ? ({ createdAt: "2026-12-08T10:00:00.000Z", bytes: 0, ...FILES[id]!.asset } as Asset) : null),
      storage: {
        head: async (key: string) => { const f = Object.values(FILES).find((x) => x.asset.storageKey === key); return f ? { key, bytes: f.data.length, contentType: "x", etag: null, lastModified: "" } as never : null; },
        get: async (key: string) => {
          const f = Object.values(FILES).find((x) => x.asset.storageKey === key)!;
          setup.reads.push(key);
          return { info: {} as never, range: null, body: (async function* () {
            try {
              for (let i = 0; i < f.data.length; i += 1000) {
                if (setup.failAfter !== null && setup.reads.length > setup.failAfter) throw new Error("storage read failed");
                yield f.data.subarray(i, i + 1000);
              }
            } finally { setup.ended.push(key); }
          })() };
        },
      },
    }),
  };
});
import { GET, POST } from "./route";
import { downloadState } from "@/asset-download";

const check = (items: unknown) => POST(new Request("http://localhost/api/assets/download", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items, check: true }) }));
const start = (items: unknown, ref = "dl_0123456789abcdef") => POST(new Request("http://localhost/api/assets/download", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ items: JSON.stringify(items), token: ref }) }));

/** Reads the central directory, as unzip does: names, and each file's stored bytes. */
function entries(zip: Uint8Array): Array<{ name: string; data: Uint8Array }> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const eocd = zip.length - 22;
  const count = v.getUint16(eocd + 10, true);
  let at = v.getUint32(eocd + 16, true);
  const out = [];
  for (let i = 0; i < count; i++) {
    const size = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true);
    const offset = v.getUint32(at + 42, true);
    const start = offset + 30 + v.getUint16(offset + 26, true) + v.getUint16(offset + 28, true);
    out.push({ name: new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLen)), data: zip.subarray(start, start + size) });
    at += 46 + nameLen + v.getUint16(at + 30, true);
  }
  return out;
}

beforeEach(() => {
  setup.user = "u1";
  setup.limits = { maxFiles: 100, maxBytes: 5 * 1024 ** 3 };
  setup.reads = [];
  setup.ended = [];
  setup.failAfter = null;
});

describe("Download selected", () => {
  it("streams a zip of three mixed files whose bytes match the originals, with names made distinct", async () => {
    const res = await start([{ id: "a1", name: "Hero" }, { id: "a2" }, { id: "a3" }]);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="riff-assets-\d{4}-\d{2}-\d{2}\.zip"$/);
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    const zip = new Uint8Array(await res.arrayBuffer());
    expect(zip.length).toBe(Number(res.headers.get("content-length")));
    const got = entries(zip);
    expect(got.map((e) => e.name)).toEqual(["Hero.png", "Hero.mp4", "Voice.mp3"]);
    expect(got.map((e) => Array.from(e.data))).toEqual([FILES.a1!.data, FILES.a2!.data, FILES.a3!.data].map((d) => Array.from(d)));
    expect(downloadState("u1", "dl_0123456789abcdef")).toBe("done");
  });

  it("names a second file of the same name and type with (2), and sends an id picked twice once", async () => {
    const zip = new Uint8Array(await (await start([{ id: "a1", name: "Shot" }, { id: "a4", name: "shot.png" }, { id: "a2", name: "Shot" }, { id: "a1", name: "again" }])).arrayBuffer());
    expect(entries(zip).map((e) => e.name)).toEqual(["Shot.png", "shot (2).png", "Shot.mp4"]);
  });

  it("says before a byte is sent whether the files fit, and reads none of them", async () => {
    const res = await check([{ id: "a1" }, { id: "a2" }]);
    expect(await res.json()).toEqual({ files: 2, bytes: 71_200 });
    expect(setup.reads).toEqual([]);
  });

  it("refuses another person's file, a file in Trash and an unknown id, as if missing, and reads nothing", async () => {
    for (const items of [[{ id: "a1" }, { id: "b1" }], [{ id: "trashed" }], [{ id: "a1" }, { id: "nope" }]]) {
      const res = await start(items);
      expect(res.status, JSON.stringify(items)).toBe(404);
      expect((await res.json()).message).toBe("Some of these files are no longer here.");
    }
    expect(setup.reads).toEqual([]);
  });

  it("asks a guest to sign in", async () => {
    setup.user = null;
    expect((await start([{ id: "a1" }])).status).toBe(401);
    expect((await check([{ id: "a1" }])).status).toBe(401);
    expect((await GET(new Request("http://localhost/api/assets/download?token=dl_0123456789abcdef"))).status).toBe(401);
  });

  it("keeps to the deployment's limits and says plainly to pick fewer", async () => {
    setup.limits = { maxFiles: 2, maxBytes: 5 * 1024 ** 3 };
    const many = await check([{ id: "a1" }, { id: "a2" }, { id: "a3" }]);
    expect(many.status).toBe(400);
    expect((await many.json()).message).toBe("Pick 2 or fewer. One download holds up to 2 files.");
    setup.limits = { maxFiles: 100, maxBytes: 50_000 };
    const big = await check([{ id: "a1" }, { id: "a2" }]);
    expect(big.status).toBe(400);
    expect((await big.json()).message).toMatch(/^Pick fewer files\. One download holds up to /);
    expect((await check([])).status).toBe(400);
    expect(setup.reads).toEqual([]);
  });

  it("stops reading the moment the download is cancelled", async () => {
    const res = await start([{ id: "a2" }, { id: "a3" }], "dl_cancelled_01234567");
    const reader = res.body!.getReader();
    await reader.read();
    await reader.read();
    await reader.cancel();
    expect(setup.reads).toEqual(["u1/a2"]);
    expect(setup.ended).toEqual(["u1/a2"]);
    expect(downloadState("u1", "dl_cancelled_01234567")).toBe("cancelled");
  });

  it("ends the response with an error when storage fails partway, and the page can see it stopped", async () => {
    setup.failAfter = 1;
    const res = await start([{ id: "a1" }, { id: "a2" }], "dl_failed_0123456789");
    await expect(res.arrayBuffer()).rejects.toThrow();
    expect(downloadState("u1", "dl_failed_0123456789")).toBe("failed");
    expect(await (await GET(new Request("http://localhost/api/assets/download?token=dl_failed_0123456789"))).json()).toEqual({ state: "failed" });
    setup.user = "u2";
    expect(await (await GET(new Request("http://localhost/api/assets/download?token=dl_failed_0123456789"))).json()).toEqual({ state: "unknown" });
  });
});

