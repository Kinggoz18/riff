import { describe, expect, it, vi } from "vitest";

vi.mock("@/composition", () => ({
  httpError: () => ({ message: "failed", hint: "", status: 500 }),
  readGenerateAsset: async () => ({
    asset: { id: "export-cut", kind: "video", storageKey: "cut.mp4", contentType: "video/mp4" },
    storage: {
      head: async () => ({ bytes: 4 }),
      get: async () => ({ info: { contentType: "video/mp4" }, body: (async function* () { yield new Uint8Array([1, 2, 3, 4]); })() }),
    },
  }),
}));
import { GET } from "./route";

describe("export download", () => {
  it("serves the cut bytes as an attachment", async () => {
    const response = await GET(new Request("http://localhost/api/media/export-cut?download"), { params: Promise.resolve({ assetId: "export-cut" }) });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="riff-export-cut.mp4"');
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
  });
});
