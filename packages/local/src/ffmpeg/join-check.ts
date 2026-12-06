import { join } from "node:path";
import { extractLastFrame, extractPoster } from "./poster.js";
import { scaleGray } from "../recast/mask-stats.js";

/**
 * How far the picture jumps across one join, 0 (the same picture) to 100 (black to white): the mean grey difference
 * between the last frame before the join and the first frame after it, on small copies so grain does not count.
 */
export async function measureJoin(beforePath: string, afterPath: string, workDir: string, tag: string): Promise<number | null> {
  const last = join(workDir, `${tag}-last.png`), first = join(workDir, `${tag}-first.png`);
  if (!(await extractLastFrame(beforePath, last)) || !(await extractPoster(afterPath, first))) return null;
  const [a, b] = await Promise.all([scaleGray(last, 64, 36, join(workDir, `${tag}-a.png`)), scaleGray(first, 64, 36, join(workDir, `${tag}-b.png`))]);
  const n = Math.min(a.pixels.length, b.pixels.length);
  if (n === 0) return null;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(a.pixels[i]! - b.pixels[i]!);
  return Math.round((sum / n / 255) * 100);
}
