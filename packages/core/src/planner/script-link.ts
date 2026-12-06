import { readScript } from "./script.js";

/** One piece of a script the person can point at: a scene, or a paragraph of long text. Each maps to the shot at the same position. */
export interface ScriptPiece { index: number; text: string; label: string }

export function scriptPieces(script: string): ScriptPiece[] {
  const read = readScript(script);
  const texts = read.kind === "script" ? read.scenes.map((s) => s.text) : read.kind === "text" ? read.blocks : [];
  const what = read.kind === "script" ? "Scene" : "Paragraph";
  return texts.map((text, index) => ({ index, text: text.trim(), label: `${what} ${index + 1}` }));
}

/** Which shot a piece is, by position. Pieces past the last shot have none. */
export function shotForPiece(piece: ScriptPiece, shotIds: readonly string[]): string | null {
  return shotIds[piece.index] ?? null;
}

/** Which piece a shot came from, or null. */
export function pieceForShot(shotId: string, shotIds: readonly string[], pieces: readonly ScriptPiece[]): ScriptPiece | null {
  const i = shotIds.indexOf(shotId);
  return i >= 0 ? pieces[i] ?? null : null;
}

/**
 * Pieces whose words differ between the script the shots were planned from and the script as it is now.
 * Added or removed pieces count as changed from the first one that no longer lines up.
 */
export function changedPieces(planned: string, current: string): number[] {
  const a = scriptPieces(planned);
  const b = scriptPieces(current);
  const out: number[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i]?.text ?? null) !== (b[i]?.text ?? null)) out.push(i);
  return out;
}
