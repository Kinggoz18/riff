import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { canonicalJson, type Json, type SceneMove, type SceneSpec } from "@riff/core";

/**
 * The local move library: moves the model or the person made in scenes that went on to become takes. Saved in the data folder,
 * offered to later drafts by name, and copied into a scene when a draft uses one, so frozen takes never depend on this file.
 */
export const MOVE_LIBRARY_LIMIT = 200;
const NAME = /^[a-z][a-z0-9-]{1,23}$/;

interface Entry { move: SceneMove; hash: string; uses: number; savedAt: string; lastUsedAt: string }
interface File { format: 1; moves: Entry[] }

const fileOf = (dataDir: string) => join(dataDir, "layout", "moves.json");
let cached: { path: string; mtimeMs: number; file: File } | null = null;
let writing: Promise<unknown> = Promise.resolve();

/** A move's content without its name: two moves that play the same are one move. */
const contentHash = (m: SceneMove) => { const { name: _n, verb: _v, ...rest } = m; return createHash("sha256").update(canonicalJson(rest as unknown as Json)).digest("hex").slice(0, 16); };

async function load(dataDir: string): Promise<File> {
  const path = fileOf(dataDir);
  const st = await stat(path).catch(() => null);
  if (!st) return { format: 1, moves: [] };
  if (cached && cached.path === path && cached.mtimeMs === st.mtimeMs) return cached.file;
  try {
    const raw = JSON.parse(await readFile(path, "utf8")) as File;
    const file: File = { format: 1, moves: Array.isArray(raw.moves) ? raw.moves.filter((e) => e && typeof e.move?.name === "string" && NAME.test(e.move.name)) : [] };
    cached = { path, mtimeMs: st.mtimeMs, file };
    return file;
  } catch {
    // A damaged file never blocks a draft; it is replaced on the next save.
    return { format: 1, moves: [] };
  }
}

/** Saved moves, most used first. */
export async function readSavedMoves(dataDir: string): Promise<SceneMove[]> {
  const file = await load(dataDir);
  return [...file.moves].sort((a, b) => b.uses - a.uses || b.lastUsedAt.localeCompare(a.lastUsedAt)).map((e) => e.move);
}

/**
 * Adds a scene's moves to the library. The same move again counts a use; a new move whose name is taken gets a numbered name.
 * Past the limit, the least used and oldest go first. Writes are serialised and atomic. Returns the names as saved.
 */
export function saveSceneMoves(dataDir: string, scene: Pick<SceneSpec, "moves">, now = new Date()): Promise<string[]> {
  const moves = scene.moves ?? [];
  if (!moves.length) return Promise.resolve([]);
  const run = writing.then(async () => {
    const file = await load(dataDir);
    const entries = [...file.moves];
    const at = now.toISOString();
    const saved: string[] = [];
    for (const move of moves) {
      const hash = contentHash(move);
      const same = entries.find((e) => e.hash === hash);
      if (same) { same.uses += 1; same.lastUsedAt = at; saved.push(same.move.name); continue; }
      let name = move.name;
      for (let n = 2; entries.some((e) => e.move.name === name); n += 1) name = `${move.name.slice(0, 21)}-${n}`;
      entries.push({ move: { ...move, name }, hash, uses: 1, savedAt: at, lastUsedAt: at });
      saved.push(name);
    }
    entries.sort((a, b) => b.uses - a.uses || b.lastUsedAt.localeCompare(a.lastUsedAt));
    const next: File = { format: 1, moves: entries.slice(0, MOVE_LIBRARY_LIMIT) };
    const path = fileOf(dataDir);
    await mkdir(join(dataDir, "layout"), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(next));
    await rename(tmp, path);
    cached = null;
    return saved;
  });
  writing = run.catch(() => undefined);
  return run;
}
