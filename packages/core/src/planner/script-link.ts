import { readBlocks, readScript } from "./script.js";

/** One piece of a script the person can point at: a scene, or a paragraph of long text. */
export interface ScriptPiece { index: number; text: string; label: string }

/**
 * Whether a film's shots remember the paragraphs of its script and not its scenes. One scene alone was read so before it was read as
 * a script, so those shots point past the only scene there is: taken for scenes, planning one again told the whole story twice.
 */
export function inParagraphs(planned: string | null | undefined, madeFrom: Readonly<Record<string, number>> | undefined): boolean {
  if (!planned || !madeFrom || !Object.values(madeFrom).some((at) => at > 0)) return false;
  const read = readScript(planned);
  return read.kind === "script" && read.scenes.length === 1;
}

/** A script's pieces: its scenes, or the paragraphs of long text. `paragraphs` where the film it belongs to knows it by those (`inParagraphs`). */
export function scriptPieces(script: string, paragraphs = false): ScriptPiece[] {
  const read = paragraphs ? readBlocks(script) : readScript(script);
  const texts = read.kind === "script" ? read.scenes.map((s) => s.text) : read.kind === "text" ? read.blocks : [];
  const what = read.kind === "script" ? "Scene" : "Paragraph";
  return texts.map((text, index) => ({ index, text: text.trim(), label: `${what} ${index + 1}` }));
}

/** A piece beside the shots made from it, by their places in the film. No piece: shots moved away from the rest of theirs. */
export interface ScriptRow { piece: ScriptPiece | null; shots: number[] }

/**
 * The script and its shots side by side: each piece once, in the script's order, with the shots made from it, in the film's
 * order. `madeFrom` says which piece each shot came from; a shot it does not know (added by hand) goes with the one before it.
 * Without it each shot is the piece at its own place, as in a plan made one shot to a scene.
 */
export function scriptRows(pieces: readonly ScriptPiece[], shotIds: readonly string[], madeFrom?: Readonly<Record<string, number>>): ScriptRow[] {
  if (!madeFrom) return Array.from({ length: Math.max(pieces.length, shotIds.length) }, (_v, i) => ({ piece: pieces[i] ?? null, shots: i < shotIds.length ? [i] : [] }));
  const rows: ScriptRow[] = [];
  const shown = new Set<number>();
  let at = 0;
  const show = (index: number, shots: number[]) => { rows.push({ piece: shown.has(index) ? null : pieces[index] ?? null, shots }); shown.add(index); };
  shotIds.forEach((id, i) => {
    const from = madeFrom[id] ?? at;
    if (i > 0 && from === at) { rows[rows.length - 1]!.shots.push(i); return; }
    // A piece no shot was made from keeps its place, with nothing beside it.
    for (let missed = 0; missed < from; missed += 1) if (!shown.has(missed) && !shotIds.some((other) => madeFrom[other] === missed)) show(missed, []);
    show(from, [i]);
    at = from;
  });
  pieces.forEach((_piece, i) => { if (!shown.has(i)) show(i, []); });
  return rows;
}

/** Whether every shot is the piece at its own place, so one can be planned again by its number alone. */
export function oneShotEach(pieces: readonly ScriptPiece[], shotIds: readonly string[], madeFrom?: Readonly<Record<string, number>>): boolean {
  return pieces.length === shotIds.length && shotIds.every((id, i) => (madeFrom?.[id] ?? i) === i);
}

/**
 * The changed pieces that can be planned again while every other shot stays as it is. Null when nothing changed, or when the
 * whole film has to be planned again: a piece was added or taken out, or a changed one has no shot of its own.
 */
export function piecesToReplan(planned: string, current: string, shotIds: readonly string[], madeFrom?: Readonly<Record<string, number>>): number[] | null {
  if (inParagraphs(planned, madeFrom)) return null;
  const changed = changedPieces(planned, current);
  const pieces = scriptPieces(current);
  if (!changed.length || scriptPieces(planned).length !== pieces.length) return null;
  if (oneShotEach(pieces, shotIds, madeFrom)) return changed;
  return readScript(current).kind === "script" && changed.every((at) => shotIds.some((id) => madeFrom?.[id] === at)) ? changed : null;
}

/**
 * Pieces whose words differ between the script the shots were planned from and the script as it is now.
 * Added or removed pieces count as changed from the first one that no longer lines up.
 */
export function changedPieces(planned: string, current: string, paragraphs = false): number[] {
  const a = scriptPieces(planned, paragraphs);
  const b = scriptPieces(current, paragraphs);
  const out: number[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i]?.text ?? null) !== (b[i]?.text ?? null)) out.push(i);
  return out;
}
