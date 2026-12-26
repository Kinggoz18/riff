import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const setup = vi.hoisted(() => ({ media: "stream" as "stream" | "redirect" }));
vi.mock("@/brand", () => ({ deployment: { get media() { return setup.media; } } }));

// The Editor's page renders the first clip on the server, so the browser starts loading it with the page. That markup must be
// what the browser renders too. The clip is never asked for with CORS: where media comes from the storage's own link
// (`media: "redirect"`), a storage without CORS headers would otherwise refuse the clip and nothing would play.
async function serverHtml() {
  // The player reads the deployment once, when it loads, as the app does; each case loads it afresh.
  vi.resetModules();
  const { EditorPlayer } = await import("./player");
  return renderToStaticMarkup(<EditorPlayer assetId="ast_clip" missing={false} playing={false} onPlaying={() => {}} trimInMs={0} trimOutMs={null} durationMs={10_000} prompt="" />);
}

it("renders the clip on the server and never asks for it with CORS, so it plays from a storage link on any host", async () => {
  setup.media = "stream";
  const streamed = await serverHtml();
  expect(streamed).toMatch(/<video[^>]*src="\/api\/media\/ast_clip"/);
  expect(streamed).not.toMatch(/crossorigin/i);
  setup.media = "redirect";
  const redirected = await serverHtml();
  expect(redirected).toMatch(/<video[^>]*src="\/api\/media\/ast_clip"/);
  expect(redirected).not.toMatch(/crossorigin/i);
});

it("renders the clip a transition brings in ahead of it, out of sight and out of reach until it is due", async () => {
  vi.resetModules();
  const { EditorPlayer } = await import("./player");
  const next = { id: "b", assetId: "ast_next", still: false, trimInMs: 0, trimOutMs: null, durationMs: 4000, fit: "pad" as const, effects: { transitionIn: { kind: "fade" as const, durationMs: 500 } } };
  const html = renderToStaticMarkup(<EditorPlayer clipId="a" after={next} assetId="ast_clip" missing={false} playing={false} onPlaying={() => {}} trimInMs={0} trimOutMs={null} durationMs={4000} prompt="" />);
  expect(html).toMatch(/<div class="editor-layer"><video[^>]*src="\/api\/media\/ast_clip"/);
  expect(html).toMatch(/<div class="editor-layer" data-beside="" style="visibility:hidden"><video[^>]*src="\/api\/media\/ast_next"/);
});
