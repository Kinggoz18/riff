/**
 * A streaming zip writer for downloads of several files at once. Every file is stored as it is (no compression: pictures
 * and clips are compressed already), so the archive's length is known before the first byte and each file passes
 * through in the pieces its storage reads it in: nothing is held whole in memory or written to disk.
 *
 * Each file's CRC-32 is known only once it has passed, so it follows the file in a data descriptor (general purpose bit 3),
 * and the local header carries the sizes. Files, offsets or counts past the classic format's limits use ZIP64 records.
 * Names are UTF-8 (bit 11).
 */

/** One file in the archive. `open` is called only when the file's turn comes, so a cancelled download stops reading. */
export type ZipEntry = {
  name: string;
  size: number;
  modified: Date;
  open: () => Promise<AsyncIterable<Uint8Array>>;
};

/** Where the classic format's 32-bit fields run out. A test lowers it to reach the ZIP64 paths with small files. */
export type ZipOptions = { zip64At?: number };

const MAX32 = 0xffffffff;
const MAX16 = 0xffff;
const FLAGS = 0x0008 | 0x0800;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** Folds `bytes` into a running CRC-32; start from 0. */
export function crc32(bytes: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

function dosTime(d: Date): { time: number; date: number } {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

class Writer {
  private readonly view: DataView;
  readonly bytes: Uint8Array;
  private at = 0;
  constructor(length: number) {
    this.bytes = new Uint8Array(length);
    this.view = new DataView(this.bytes.buffer);
  }
  u16(v: number) { this.view.setUint16(this.at, v, true); this.at += 2; return this; }
  u32(v: number) { this.view.setUint32(this.at, v >>> 0, true); this.at += 4; return this; }
  u64(v: number) { this.view.setBigUint64(this.at, BigInt(v), true); this.at += 8; return this; }
  raw(b: Uint8Array) { this.bytes.set(b, this.at); this.at += b.length; return this; }
}

type Planned = { entry: ZipEntry; name: Uint8Array; offset: number; big: boolean };

const localLength = (p: Pick<Planned, "name" | "big">) => 30 + p.name.length + (p.big ? 20 : 0);
const descriptorLength = (big: boolean) => (big ? 24 : 16);

function centralExtra(p: Planned, limit: number): number {
  return (p.big ? 16 : 0) + (p.offset >= limit ? 8 : 0);
}

function plan(entries: readonly ZipEntry[], limit: number): { files: Planned[]; centralAt: number } {
  const encoder = new TextEncoder();
  const files: Planned[] = [];
  let offset = 0;
  for (const entry of entries) {
    if (!Number.isSafeInteger(entry.size) || entry.size < 0) throw new Error(`A zip entry has no size: ${entry.name}`);
    const p: Planned = { entry, name: encoder.encode(entry.name), offset, big: entry.size >= limit };
    files.push(p);
    offset += localLength(p) + entry.size + descriptorLength(p.big);
  }
  return { files, centralAt: offset };
}

function centralLength(files: Planned[], limit: number): number {
  return files.reduce((sum, p) => sum + 46 + p.name.length + (centralExtra(p, limit) ? 4 + centralExtra(p, limit) : 0), 0);
}

function needsZip64End(count: number, centralAt: number, centralSize: number, limit: number): boolean {
  return count >= MAX16 || centralAt >= limit || centralSize >= limit;
}

/** The archive's exact length in bytes, for Content-Length. */
export function zipLength(entries: readonly ZipEntry[], opts: ZipOptions = {}): number {
  const limit = opts.zip64At ?? MAX32;
  const { files, centralAt } = plan(entries, limit);
  const size = centralLength(files, limit);
  return centralAt + size + (needsZip64End(files.length, centralAt, size, limit) ? 56 + 20 : 0) + 22;
}

function localHeader(p: Planned): Uint8Array {
  const { time, date } = dosTime(p.entry.modified);
  const w = new Writer(localLength(p));
  w.u32(0x04034b50).u16(p.big ? 45 : 20).u16(FLAGS).u16(0).u16(time).u16(date).u32(0);
  if (p.big) w.u32(MAX32).u32(MAX32);
  else w.u32(p.entry.size).u32(p.entry.size);
  w.u16(p.name.length).u16(p.big ? 20 : 0).raw(p.name);
  if (p.big) w.u16(0x0001).u16(16).u64(p.entry.size).u64(p.entry.size);
  return w.bytes;
}

function descriptor(p: Planned, crc: number): Uint8Array {
  const w = new Writer(descriptorLength(p.big)).u32(0x08074b50).u32(crc);
  return (p.big ? w.u64(p.entry.size).u64(p.entry.size) : w.u32(p.entry.size).u32(p.entry.size)).bytes;
}

function centralRecord(p: Planned, crc: number, limit: number): Uint8Array {
  const { time, date } = dosTime(p.entry.modified);
  const extra = centralExtra(p, limit);
  const version = extra ? 45 : 20;
  const w = new Writer(46 + p.name.length + (extra ? 4 + extra : 0));
  w.u32(0x02014b50).u16(version).u16(version).u16(FLAGS).u16(0).u16(time).u16(date).u32(crc);
  if (p.big) w.u32(MAX32).u32(MAX32);
  else w.u32(p.entry.size).u32(p.entry.size);
  w.u16(p.name.length).u16(extra ? 4 + extra : 0).u16(0).u16(0).u16(0).u32(0);
  w.u32(p.offset >= limit ? MAX32 : p.offset).raw(p.name);
  if (extra) {
    w.u16(0x0001).u16(extra);
    if (p.big) w.u64(p.entry.size).u64(p.entry.size);
    if (p.offset >= limit) w.u64(p.offset);
  }
  return w.bytes;
}

function end(count: number, centralAt: number, centralSize: number, limit: number): Uint8Array {
  const zip64 = needsZip64End(count, centralAt, centralSize, limit);
  const w = new Writer((zip64 ? 56 + 20 : 0) + 22);
  if (zip64) {
    const recordAt = centralAt + centralSize;
    w.u32(0x06064b50).u64(44).u16(45).u16(45).u32(0).u32(0).u64(count).u64(count).u64(centralSize).u64(centralAt);
    w.u32(0x07064b50).u32(0).u64(recordAt).u32(1);
  }
  w.u32(0x06054b50).u16(0).u16(0);
  w.u16(zip64 ? MAX16 : count).u16(zip64 ? MAX16 : count);
  w.u32(zip64 ? MAX32 : centralSize).u32(zip64 ? MAX32 : centralAt).u16(0);
  return w.bytes;
}

/**
 * The archive, piece by piece. Each file is opened only when its turn comes and read through once; a file whose length
 * differs from `size` stops the archive with an error rather than produce a broken one. Ending the iteration early (a
 * cancelled download) ends the file being read too, so its storage stops reading.
 */
export async function* zipStream(entries: readonly ZipEntry[], opts: ZipOptions = {}): AsyncGenerator<Uint8Array> {
  const limit = opts.zip64At ?? MAX32;
  const { files, centralAt } = plan(entries, limit);
  const crcs: number[] = [];
  for (const p of files) {
    yield localHeader(p);
    let crc = 0;
    let seen = 0;
    const body = await p.entry.open();
    for await (const chunk of body) {
      seen += chunk.length;
      if (seen > p.entry.size) throw new Error(`A file is longer than expected: ${p.entry.name}`);
      crc = crc32(chunk, crc);
      yield chunk;
    }
    if (seen !== p.entry.size) throw new Error(`A file is shorter than expected: ${p.entry.name}`);
    crcs.push(crc);
    yield descriptor(p, crc);
  }
  const records = files.map((p, i) => centralRecord(p, crcs[i]!, limit));
  for (const r of records) yield r;
  yield end(files.length, centralAt, records.reduce((sum, r) => sum + r.length, 0), limit);
}

const UNSAFE = /[\u0000-\u001f\u007f<>:"/\\|?*]/g;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/**
 * File names for the archive from the names people gave their files: path parts, control and reserved characters and
 * trailing dots go, the extension is the file's own, and a name used twice gets " (2)", " (3)" and so on, as a computer
 * does when it saves a second file of the same name. `fallback` names a file whose name leaves nothing.
 */
export function zipNames(items: ReadonlyArray<{ name: string | null | undefined; ext: string; fallback: string }>, maxLength = 120): string[] {
  const used = new Set<string>();
  return items.map(({ name, ext, fallback }) => {
    const known = `.${ext.toLowerCase()}`;
    let base = (name ?? "").normalize("NFC").replace(UNSAFE, " ").replace(/\s+/g, " ").trim();
    if (base.toLowerCase().endsWith(known)) base = base.slice(0, -known.length);
    base = base.replace(/[. ]+$/, "").replace(/^[. ]+/, "");
    if (!base || RESERVED.test(base)) base = fallback;
    base = Array.from(base).slice(0, maxLength).join("").trim();
    let candidate = `${base}${known}`;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})${known}`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}
