import { speckle } from "@riff/core";

/** The finest a dissolve's specks are drawn. An export draws them a pixel each; past this the screen cannot show them apart. */
const MAX_WIDTH = 1280;
const MIN_WIDTH = 320;

/** When each speck turns, from 0 to 255 of the way, for one size of picture. Worked out once: it is the same for every dissolve. */
let turns: { width: number; height: number; at: Uint8Array } | null = null;
function turnsFor(width: number, height: number): Uint8Array {
  if (turns?.width === width && turns.height === height) return turns.at;
  const at = new Uint8Array(width * height);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) at[i] = Math.min(255, Math.floor(speckle(x, y) * 256));
  turns = { width, height, at };
  return at;
}

export type SpeckSource = {
  media: HTMLVideoElement | HTMLImageElement;
  fit: "crop" | "pad";
  crop: { zoom: number; x: number; y: number } | null;
  background: string;
};

/** Where a picture sits in a frame, as `object-fit` lays it: whole with bars, or filling it. */
export function fitted(frame: { width: number; height: number }, picture: { width: number; height: number }, fit: "crop" | "pad") {
  const across = frame.width / picture.width, down = frame.height / picture.height;
  const scale = fit === "crop" ? Math.max(across, down) : Math.min(across, down);
  const width = picture.width * scale, height = picture.height * scale;
  return { x: (frame.width - width) / 2, y: (frame.height - height) / 2, width, height };
}

/** How many specks a picture has across: as many as the clip has pixels, within reason. */
export const specksAcross = (naturalWidth: number) => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(naturalWidth) || MIN_WIDTH));

let mask: HTMLCanvasElement | null = null;

/** Draws the clip coming in, only where its specks have turned by `progress`. The canvas lies over the clip going out. */
export function drawSpecks(canvas: HTMLCanvasElement, source: SpeckSource, progress: number): void {
  const { media } = source, box = canvas.getBoundingClientRect();
  const picture = media instanceof HTMLVideoElement ? { width: media.videoWidth, height: media.videoHeight } : { width: media.naturalWidth, height: media.naturalHeight };
  if (!picture.width || !picture.height || !box.width || !box.height) return;
  const width = specksAcross(picture.width), height = Math.max(2, Math.round(width * box.height / box.width));
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const context = canvas.getContext("2d");
  mask ??= document.createElement("canvas");
  if (mask.width !== width || mask.height !== height) { mask.width = width; mask.height = height; }
  const specks = mask.getContext("2d");
  if (!context || !specks) return;
  const image = specks.createImageData(width, height), alpha = new Uint32Array(image.data.buffer), at = turnsFor(width, height), due = progress * 256;
  for (let i = 0; i < alpha.length; i++) if (at[i]! < due) alpha[i] = 0xffffffff;
  specks.putImageData(image, 0, 0);
  const { crop } = source, place = fitted({ width, height }, picture, source.fit);
  context.globalCompositeOperation = "source-over";
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = source.background;
  context.fillRect(0, 0, width, height);
  if (crop) { const x = crop.x * width, y = crop.y * height; context.setTransform(crop.zoom, 0, 0, crop.zoom, x - x * crop.zoom, y - y * crop.zoom); }
  context.drawImage(media, place.x, place.y, place.width, place.height);
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalCompositeOperation = "destination-in";
  context.drawImage(mask, 0, 0);
}
