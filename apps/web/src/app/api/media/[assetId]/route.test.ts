import { beforeEach, describe, expect, it, vi } from "vitest";

const setup = vi.hoisted(() => ({ media: "stream" as "stream" | "redirect", link: null as string | null, reads: 0 }));

vi.mock("@/brand", () => ({ deployment: { get media() { return setup.media; } } }));
vi.mock("@/composition", () => ({
  httpError: () => ({ message: "failed", hint: "", status: 500 }),
  readGenerateAsset: async () => ({
    asset: { id: "export-cut", kind: "video", storageKey: "cut.mp4", contentType: "video/mp4" },
    storage: {
      head: async () => ({ bytes: 4 }),
      get: async () => { setup.reads++; return { info: { contentType: "video/mp4" }, body: (async function* () { yield new Uint8Array([1, 2, 3, 4]); })() }; },
      presignGet: async () => setup.link,
    },
  }),
}));
import { GET } from "./route";

const get = (query = "") => GET(new Request(`http://localhost/api/media/export-cut${query}`), { params: Promise.resolve({ assetId: "export-cut" }) });

beforeEach(() => { setup.media = "stream"; setup.link = null; setup.reads = 0; });

describe("export download", () => {
  it("serves the cut bytes as an attachment", async () => {
    const response = await get("?download");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="riff-export-cut.mp4"');
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
  });
});

describe("media delivery", () => {
  it("streams the bytes where the deployment streams media, even when the storage could sign a link", async () => {
    setup.link = "https://media.example/cut.mp4?signature=1";
    const response = await get();
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it("sends the browser to the storage's signed link where the deployment redirects media", async () => {
    setup.media = "redirect";
    setup.link = "https://media.example/cut.mp4?signature=1";
    const response = await get();
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(setup.link);
    expect(response.headers.get("cache-control")).toMatch(/^private, max-age=\d+$/);
    expect(setup.reads).toBe(0);
  });

  it("streams when the storage cannot sign a link, and keeps a download's file name", async () => {
    setup.media = "redirect";
    expect((await get()).status).toBe(200);
    setup.link = "https://media.example/cut.mp4?signature=1";
    const download = await get("?download");
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toBe('attachment; filename="riff-export-cut.mp4"');
  });
});
