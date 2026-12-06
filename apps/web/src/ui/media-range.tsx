export function MediaRange({ partial, startSec, durationSec }: { partial: boolean; startSec: number | null; durationSec?: number }) {
  return <p className="mt-2 text-sm text-muted">{partial
    ? startSec === null ? "Source timing unavailable; this partial take plays on its own." : `Source ${startSec.toFixed(2)}–${(startSec + (durationSec ?? 0)).toFixed(2)} s · partial take`
    : "Full take"}</p>;
}
