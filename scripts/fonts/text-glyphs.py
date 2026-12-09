#!/usr/bin/env python3
"""Makes the letter shapes text is drawn with in exports, from the font files in packages/local/assets/fonts.

Each font becomes a JSON file of outlines (SVG path data in font units), advance widths and kerning pairs, so an export
draws text as shapes, the same on every machine, with no font engine involved. Run it with fontTools installed:

    python3 scripts/fonts/text-glyphs.py
"""
import json
import os
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib import TTFont

ROOT = os.path.join(os.path.dirname(__file__), "..", "..", "packages", "local", "assets", "fonts")
FONTS = {"sans": "saira-extrabold.ttf", "display": "chakra-petch-semibold.ttf", "mono": "jetbrains-mono-medium.ttf"}


def pairs(font, cmap):
    """Kerning from the GPOS pair adjustments (format 1 lists only), by character pair, in font units."""
    out = {}
    if "GPOS" not in font:
        return out
    by_glyph = {}
    for code, name in cmap.items():
        by_glyph.setdefault(name, chr(code))
    for lookup in font["GPOS"].table.LookupList.Lookup:
        for sub in lookup.SubTable:
            sub = getattr(sub, "ExtSubTable", sub)
            if getattr(sub, "LookupType", None) not in (None, 2) or getattr(sub, "Format", None) != 1:
                continue
            for first, pset in zip(sub.Coverage.glyphs, sub.PairSet):
                for rec in pset.PairValueRecord:
                    value = getattr(rec.Value1, "XAdvance", 0) if rec.Value1 else 0
                    a, b = by_glyph.get(first), by_glyph.get(rec.SecondGlyph)
                    if value and a and b:
                        out[a + b] = value
    return out


for key, file in FONTS.items():
    font = TTFont(os.path.join(ROOT, file))
    cmap = font.getBestCmap()
    glyphs = font.getGlyphSet()
    hmtx = font["hmtx"]
    out = {}
    for code, name in sorted(cmap.items()):
        pen = SVGPathPen(glyphs)
        glyphs[name].draw(pen)
        out[chr(code)] = [hmtx[name][0], pen.getCommands()]
    data = {"unitsPerEm": font["head"].unitsPerEm, "ascender": font["hhea"].ascent, "descender": font["hhea"].descent, "glyphs": out, "kern": pairs(font, cmap)}
    with open(os.path.join(ROOT, f"{key}.glyphs.json"), "w") as handle:
        json.dump(data, handle, separators=(",", ":"), ensure_ascii=False)
    print(key, len(out), "glyphs,", len(data["kern"]), "kerning pairs,", os.path.getsize(os.path.join(ROOT, f"{key}.glyphs.json")), "bytes")
