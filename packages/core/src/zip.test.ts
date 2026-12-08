import { describe, expect, it } from "vitest";
import { crc32, zipLength, zipNames, zipStream, type ZipEntry } from "./zip.js";

async function collect(it: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const p of it) parts.push(p);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** A small reader that follows the central directory, as unzip does, ZIP64 records included. */
function read(zip: Uint8Array): Array<{ name: string; data: Uint8Array; crc: number; flags: number }> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const eocd = zip.length - 22;
  expect(v.getUint32(eocd, true)).toBe(0x06054b50);
  let count = v.getUint16(eocd + 10, true);
  let cdSize = v.getUint32(eocd + 12, true);
  let cdAt = v.getUint32(eocd + 16, true);
  if (count === 0xffff || cdAt === 0xffffffff || cdSize === 0xffffffff) {
    expect(v.getUint32(eocd - 20, true)).toBe(0x07064b50);
    const rec = Number(v.getBigUint64(eocd - 20 + 8, true));
    expect(v.getUint32(rec, true)).toBe(0x06064b50);
    count = Number(v.getBigUint64(rec + 32, true));
    cdSize = Number(v.getBigUint64(rec + 40, true));
    cdAt = Number(v.getBigUint64(rec + 48, true));
  }
  expect(cdAt + cdSize).toBeLessThanOrEqual(eocd);
  const out = [];
  let at = cdAt;
  for (let i = 0; i < count; i++) {
    expect(v.getUint32(at, true)).toBe(0x02014b50);
    const flags = v.getUint16(at + 8, true);
    expect(v.getUint16(at + 10, true)).toBe(0);
    const crc = v.getUint32(at + 16, true);
    let size = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true);
    const extraLen = v.getUint16(at + 30, true);
    let offset = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLen));
    let x = at + 46 + nameLen;
    if (extraLen) {
      expect(v.getUint16(x, true)).toBe(0x0001);
      x += 4;
      if (size === 0xffffffff) { size = Number(v.getBigUint64(x, true)); x += 16; }
      if (offset === 0xffffffff) offset = Number(v.getBigUint64(x, true));
    }
    expect(v.getUint32(offset, true)).toBe(0x04034b50);
    const start = offset + 30 + v.getUint16(offset + 26, true) + v.getUint16(offset + 28, true);
    out.push({ name, data: zip.subarray(start, start + size), crc, flags });
    at += 46 + nameLen + extraLen;
  }
  return out;
}

const bytes = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);
const pieces = async function* (b: Uint8Array, size = 7) { for (let i = 0; i < b.length; i += size) yield b.subarray(i, i + size); };
const entry = (name: string, data: Uint8Array): ZipEntry => ({ name, size: data.length, modified: new Date(2026, 11, 8, 10, 30), open: async () => pieces(data) });

describe("zip", () => {
  it("knows CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it("stores mixed files whose bytes, CRCs and names come back exactly, at the length it promised", async () => {
    const files = [entry("Hero shot.png", bytes(300, 1)), entry("Clip of the café.mp4", bytes(5000, 2)), entry("empty.mp3", new Uint8Array())];
    const zip = await collect(zipStream(files));
    expect(zip.length).toBe(zipLength(files));
    const got = read(zip);
    expect(got.map((f) => f.name)).toEqual(["Hero shot.png", "Clip of the café.mp4", "empty.mp3"]);
    got.forEach((f, i) => {
      expect(Array.from(f.data)).toEqual(Array.from(bytes(files[i]!.size, i + 1)));
      expect(f.crc).toBe(crc32(f.data));
      expect(f.flags & 0x0808).toBe(0x0808);
    });
  });

  it("uses ZIP64 records for large files and offsets", async () => {
    const files = [entry("a.mp4", bytes(64, 3)), entry("b.mp4", bytes(10, 4)), entry("c.png", bytes(200, 5))];
    const zip = await collect(zipStream(files, { zip64At: 50 }));
    expect(zip.length).toBe(zipLength(files, { zip64At: 50 }));
    expect(read(zip).map((f) => [f.name, f.data.length, f.crc === crc32(f.data)])).toEqual([["a.mp4", 64, true], ["b.mp4", 10, true], ["c.png", 200, true]]);
  });

  it("stops with an error when a file is not the size it was said to be", async () => {
    await expect(collect(zipStream([{ ...entry("a.mp4", bytes(10, 1)), size: 11 }]))).rejects.toThrow(/shorter/);
    await expect(collect(zipStream([{ ...entry("a.mp4", bytes(10, 1)), size: 9 }]))).rejects.toThrow(/longer/);
  });

  it("stops reading the open file and opens no more when the reader stops", async () => {
    const opened: string[] = [];
    let ended = false;
    const files: ZipEntry[] = ["one", "two"].map((name) => ({
      name: `${name}.mp4`, size: 1000, modified: new Date(), open: async () => {
        opened.push(name);
        return (async function* () { try { for (let i = 0; i < 100; i++) yield bytes(10, i); } finally { ended = true; } })();
      },
    }));
    const it = zipStream(files);
    await it.next();
    await it.next();
    await it.return(undefined);
    expect(opened).toEqual(["one"]);
    expect(ended).toBe(true);
  });

  it("makes safe, distinct names with the file's own extension", () => {
    expect(zipNames([
      { name: "Hero shot", ext: "png", fallback: "riff-a" },
      { name: "Hero shot", ext: "png", fallback: "riff-b" },
      { name: "hero SHOT.png", ext: "png", fallback: "riff-c" },
      { name: "../../etc/passwd", ext: "mp4", fallback: "riff-d" },
      { name: "  ...  ", ext: "mp4", fallback: "riff-e" },
      { name: "a:b*c?\u0007", ext: "JPG", fallback: "riff-f" },
      { name: "CON", ext: "png", fallback: "riff-g" },
      { name: null, ext: "mov", fallback: "riff-h" },
      { name: "x".repeat(300), ext: "mp4", fallback: "riff-i" },
    ])).toEqual([
      "Hero shot.png", "Hero shot (2).png", "hero SHOT (3).png", "etc passwd.mp4", "riff-e.mp4", "a b c.jpg", "riff-g.png", "riff-h.mov", `${"x".repeat(120)}.mp4`,
    ]);
  });
});
