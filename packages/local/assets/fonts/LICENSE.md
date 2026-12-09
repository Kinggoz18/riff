# Fonts for text burned into exports

Made from the app's own font files in `apps/web/public/fonts` (SIL Open Font License 1.1, https://openfontlicense.org), so
text in an export looks as it does in the Editor's preview on every machine, whatever fonts it has installed:

| File | Family name here | Made from |
| --- | --- | --- |
| `saira-extrabold.ttf` | Riff Text Sans | Saira (variable), set to weight 800 and width 100 |
| `chakra-petch-semibold.ttf` | Riff Text Display | Chakra Petch SemiBold |
| `jetbrains-mono-medium.ttf` | Riff Text Mono | JetBrains Mono Medium |

Each is the Latin subset, converted from WOFF2 to TrueType with fontTools and renamed, as the licence asks of modified
versions. `sans.glyphs.json`, `display.glyphs.json` and `mono.glyphs.json` hold each font's letter outlines, advances and
kerning, made from these files by `scripts/fonts/text-glyphs.py`; an export draws its text from them as shapes. The licence of
each original font applies to all of these files.
