import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { StyleRow } from "./style-row";
import { STYLE_PACKS } from "@riff/core";
import { StylePick } from "../library/style-pick";

it.each(STYLE_PACKS)("shows the full $label cover even when Library previews exist", (pack) => {
  const render = (thumb: string | null) => renderToStaticMarkup(<StyleRow packs={[{ ...pack, thumb, assetCount: thumb ? 1 : 0 }]} value={pack.id} previewingIds={new Set()} canPreview onChange={() => undefined} onMakePreviews={() => undefined} />);
  expect(render(null)).toContain(`src="${pack.cover}"`);
  expect(render(null)).toContain("aspect-video");
  expect(render("/api/media/ast_preview?poster=1")).toContain(`src="${pack.cover}"`);
  const avatarTiles = renderToStaticMarkup(<StylePick value={pack.id} onChange={() => undefined} />);
  expect(avatarTiles).toContain(`src="${pack.cover}"`);
});
