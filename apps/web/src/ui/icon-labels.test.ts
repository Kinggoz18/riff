import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Every button that shows only an icon or a glyph carries a hover label: a native `title`, the same convention the rest of
 * the app uses. A screen reader already has its `aria-label`; the title is for the person with a pointer who cannot tell what
 * "⋯" or "[" does. This reads the source, so a new icon button without a label fails here before anyone sees it.
 */
const UI = fileURLToPath(new URL(".", import.meta.url));

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, out);
    else if (path.endsWith(".tsx") && !path.includes(".test.")) out.push(path);
  }
  return out;
}

function attribute(node: ts.JsxOpeningLikeElement, name: string): ts.JsxAttribute | undefined {
  return node.attributes.properties.find((prop): prop is ts.JsxAttribute => ts.isJsxAttribute(prop) && prop.name.getText() === name);
}

function opening(node: ts.Node): ts.JsxOpeningLikeElement | null {
  return ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
}

/** A glyph, an icon component or an svg: something that shows a picture rather than words. Two characters at most is a glyph. */
function isIcon(child: ts.JsxChild): boolean {
  if (ts.isJsxText(child)) return child.text.trim() === "";
  const open = opening(child);
  if (!open) return false;
  const tag = open.tagName.getText();
  if (tag === "svg" || /Icon$/.test(tag)) return true;
  if (!attribute(open, "aria-hidden")) return false;
  if (!ts.isJsxElement(child)) return true;
  const text = child.children.filter(ts.isJsxText).map(part => part.text.trim()).join("");
  // Hidden from assistive tech, so what it holds is decoration: a glyph or a picture, unless it spells out words.
  return [...text].length <= 2 && child.children.every(part => ts.isJsxText(part) || ts.isJsxExpression(part) || isIcon(part));
}

function iconOnly(node: ts.JsxElement | ts.JsxSelfClosingElement): boolean {
  const open = opening(node)!;
  const className = attribute(open, "className")?.initializer?.getText() ?? "";
  if (/\bkit-icon\b|\bkit-card-select\b/.test(className)) return true;
  const children = ts.isJsxElement(node) ? node.children.filter(child => !(ts.isJsxText(child) && child.text.trim() === "")) : [];
  return children.length > 0 && children.every(isIcon);
}

function unlabelled(): string[] {
  const misses: string[] = [];
  for (const file of files(UI)) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node) => {
      if ((ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) && opening(node)!.tagName.getText() === "button" && iconOnly(node) && !attribute(opening(node)!, "title")) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart());
        misses.push(`${relative(UI, file)}:${line + 1}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return misses;
}

describe("icon-only buttons", () => {
  // Parsing every screen takes a few seconds on a busy machine.
  it("each have a hover label", () => {
    expect(unlabelled()).toEqual([]);
  }, 60_000);
});
