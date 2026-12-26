/** While both clips of a transition play, the neighbour is put right only when it is this far out: a seek costs a stutter. */
export const LOOSE_S = 0.25;
/** While paused it is put where the export has it, to the frame. */
const EXACT_S = 0.015;

/** The most a clip that lags its neighbour, or runs ahead of it, is hurried or slowed: too little to see or hear. */
const NUDGE = 0.25;

/** What a video element says of itself. */
type Clock = { readyState: number; seeking: boolean; paused: boolean; currentTime: number };

/**
 * What the clip beside the one in view does next. `on`: a transition shows both now. `started`: it has already begun to move in
 * this transition. `toS`: the moment of its own it should be at: along with the clip in view, or ready where it is needed from. `pace` is a share of
 * the clip's own speed.
 */
export function followBeside(el: Clock, ask: { on: boolean; playing: boolean; started: boolean; toS: number }): { wait: boolean; seekTo: number | null; turn: "play" | "pause" | null; pace: number } {
  const moving = ask.on && ask.playing;
  // It is waited for only before it starts: at the end of its media a clip has no more to load, and that is no reason to stop.
  const wait = moving && !ask.started && (el.readyState < 3 || el.seeking);
  const run = moving && !wait;
  const behind = ask.toS - el.currentTime, out = Math.abs(behind) > (run ? LOOSE_S : EXACT_S);
  // A clip takes a moment to start. It makes that up while both are on, so the edit does not step back when it takes over.
  const pace = run && !out && Math.abs(behind) > EXACT_S ? 1 + Math.max(-NUDGE, Math.min(NUDGE, behind * 4)) : 1;
  return { wait, seekTo: out && !el.seeking && el.readyState >= 1 ? ask.toS : null, turn: run && el.paused ? "play" : !run && !el.paused ? "pause" : null, pace };
}
