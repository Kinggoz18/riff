export const MODEL_ROLES = [
  "planner",
  "image",
  "imageEdit",
  "videoPreview",
  "videoFinal",
  "qaVision",
  "describe",
  "depth",
  "segment",
  "stemSplit",
  "upscale",
  "videoEdit",
  "sfx",
  "speech",
  "lipSync",
  "music",
] as const;

export type ModelRole = (typeof MODEL_ROLES)[number];

export const ROLE_LABELS: Record<ModelRole, string> = {
  planner: "Planner",
  image: "Image",
  imageEdit: "Image edit",
  videoPreview: "Video preview",
  videoFinal: "Video final",
  qaVision: "QA vision",
  describe: "Describe",
  depth: "Depth",
  segment: "Segment",
  stemSplit: "Stem split",
  upscale: "Upscale",
  videoEdit: "Video edit",
  sfx: "Sound effects",
  speech: "Speech",
  lipSync: "Lip sync",
  music: "Music",
};

export const ROLE_SEARCH: Record<ModelRole, string> = {
  planner: "language",
  image: "image",
  imageEdit: "image edit",
  videoPreview: "video",
  videoFinal: "video",
  qaVision: "vision",
  describe: "vision",
  depth: "depth",
  segment: "segment",
  stemSplit: "audio stem",
  upscale: "upscale",
  videoEdit: "video edit",
  sfx: "sound effects",
  speech: "speech",
  lipSync: "lip sync",
  music: "music",
};

export function isModelRole(value: string): value is ModelRole {
  return (MODEL_ROLES as readonly string[]).includes(value);
}

export const TEXT_ROLES = ["planner", "qaVision", "describe"] as const;

export function isTextRole(role: ModelRole): boolean {
  return (TEXT_ROLES as readonly string[]).includes(role);
}
