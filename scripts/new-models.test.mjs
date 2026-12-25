import { describe, expect, it } from "vitest";
import { look } from "./new-models-list.mjs";

const fal = (...ids) => ids.flatMap((id) => [id, `${id}/mcp`]).map((id) => `<url><loc>https://fal.ai/models/${id}</loc></url>`).join("");
const replicate = (...ids) => `<a href="/collections/official">All</a><a href="/docs/start">Docs</a>${ids.map((id) => `<a href="/${id}">m</a>`).join("")}`;
const first = look({ fal: fal("acme/one/text-to-video"), replicate: replicate("acme/one") }, {}, []);

describe("what the providers have added", () => {
  it("remembers a first look and calls none of it new", () => {
    expect(first).toEqual({ seen: { fal: ["acme/one/text-to-video"], replicate: ["acme/one"] }, lines: ["Fal: first look, 1 models remembered.", "Replicate: first look, 1 models remembered."], failed: false });
  });
  it("names each new model once, with its endpoints, and leaves out what Riff has or does not do", () => {
    const next = look({ fal: fal("acme/one/text-to-video", "acme/two/text-to-video", "acme/two/image-to-video", "acme/two-lora", "acme/shape/image-to-3d", "acme/ours"), replicate: replicate("acme/one") }, first.seen, ["fal:acme/ours"]);
    expect(next.lines).toEqual(["Fal: 1 new", "  acme/two (image-to-video, text-to-video)", "Replicate: nothing new."]);
    // Said once: the next look has nothing to add.
    expect(look({ fal: fal("acme/two/text-to-video", "acme/two/image-to-video"), replicate: replicate("acme/one") }, { ...next.seen, fal: next.seen.fal.slice(0, 3) }, []).lines[0]).not.toContain("acme/one");
  });
  it("keeps what it knew when a list cannot be read or comes back nearly empty", () => {
    const seen = { fal: ["a/1", "a/2", "a/3", "a/4"], replicate: ["b/1"] };
    const next = look({ fal: fal("a/1"), replicate: null }, seen, []);
    expect(next).toMatchObject({ seen, failed: true });
    expect(next.lines.join(" ")).not.toContain("new");
  });
});
