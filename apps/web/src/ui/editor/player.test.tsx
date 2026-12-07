import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const setup = vi.hoisted(() => ({ media: "stream" as "stream" | "redirect" }));
vi.mock("@/brand", () => ({ deployment: { get media() { return setup.media; } } }));

// The Editor's page renders the first clip on the server, so the browser starts loading it with the page. That markup must be
// what the browser renders too, and where media comes from the storage's own link (`media: "redirect"`), the clip is asked for
// with CORS so mark-up can still read its frame.
async function serverHtml() {
  // The player reads the deployment once, when it loads, as the app does; each case loads it afresh.
  vi.resetModules();
  const { EditorPlayer } = await import("./player");
  return renderToStaticMarkup(<EditorPlayer assetId="ast_clip" missing={false} playing={false} onPlaying={() => {}} trimInMs={0} trimOutMs={null} durationMs={10_000} prompt="" />);
}

it("renders the clip on the server, asking with CORS only where media comes from the storage's link", async () => {
  setup.media = "stream";
  const streamed = await serverHtml();
  expect(streamed).toMatch(/<video[^>]*src="\/api\/media\/ast_clip"/);
  expect(streamed).not.toMatch(/crossorigin/i);
  setup.media = "redirect";
  const redirected = await serverHtml();
  expect(redirected).toMatch(/<video[^>]*src="\/api\/media\/ast_clip"/);
  expect(redirected).toMatch(/<video[^>]*crossorigin="anonymous"/i);
});
