export function qaWhyLine(opts: { identity: number; style: number; floor: number; motion?: number | null }): string {
  if (opts.identity >= opts.floor && opts.style >= opts.floor && typeof opts.motion === "number" && opts.motion < opts.floor) {
    return `Motion ${opts.motion}, under ${opts.floor}.`;
  }
  const identityFails = opts.identity < opts.floor;
  const styleFails = opts.style < opts.floor;
  const axis = identityFails && (!styleFails || opts.identity <= opts.style) ? "Identity" : "Style";
  const n = axis === "Identity" ? opts.identity : opts.style;
  return `${axis} ${n}, under ${opts.floor}.`;
}

export function qaReshootLine(opts: { take: number; maxReshoots: number }): string {
  const total = Math.max(1, opts.maxReshoots + 1);
  return `Reshooting · take ${opts.take} of ${total}.`;
}
