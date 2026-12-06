export type StitchClip = {
  id: string;
  assetId: string | null;
  width: number;
  height: number;
  codec: string;
  hasAudio: boolean;
};

export type StitchPlan = {
  mode: "copy" | "encode";
  padAspect: string | null;
  mixAudio: boolean;
};

/** Pick copy vs encode, whether silent clips need a pad, and a pad size when aspects differ. */
export function stitchPlan(shots: StitchClip[]): StitchPlan {
  const clips = shots.filter((row) => row.assetId);
  const first = clips[0];
  if (!first) return { mode: "encode", padAspect: null, mixAudio: false };
  const sizeMismatch = clips.some((row) => row.width !== first.width || row.height !== first.height);
  const codecMismatch = clips.some((row) => row.codec !== first.codec);
  const anyAudio = clips.some((row) => row.hasAudio);
  const anySilent = clips.some((row) => !row.hasAudio);
  const mixAudio = anyAudio && anySilent;
  const padAspect = sizeMismatch ? `${first.width}:${first.height}` : null;
  const mode: StitchPlan["mode"] = mixAudio || sizeMismatch || codecMismatch ? "encode" : "copy";
  return { mode, padAspect, mixAudio };
}
