import type { Clock } from "./clock.js";
import { systemClock } from "./clock.js";
import type { Id } from "./types.js";

// Web Crypto is global in Node 20+ and browsers; core ships without DOM or Node typings, so declare only what is used.
declare const crypto: { getRandomValues<T extends Uint8Array>(array: T): T };

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export const ID_PREFIXES = {
  project: "prj",
  shot: "sht",
  clip: "clp",
  asset: "ast",
  reference: "ref",
  job: "job",
  usage: "use",
  generation: "gen",
  avatar: "avt",
  reservation: "rsv",
  recipe: "rcp",
} as const;

export type IdKind = keyof typeof ID_PREFIXES;

/**
 * `<prefix>_<26 chars>`: 10 chars of milliseconds then 16 random chars (Crockford base32).
 * Ids sort by creation time, which keeps list ordering stable when timestamps tie.
 */
export function newId(kind: IdKind, clock: Clock = systemClock): Id {
  let t = Math.floor(clock.now());
  let time = "";
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const rnd = crypto.getRandomValues(new Uint8Array(16));
  let rand = "";
  for (const b of rnd) rand += CROCKFORD[b % 32];
  return `${ID_PREFIXES[kind]}_${time}${rand}`;
}

export function isId(value: unknown, kind?: IdKind): value is Id {
  if (typeof value !== "string") return false;
  const m = /^([a-z]{3})_[0-9A-HJKMNP-TV-Z]{26}$/.exec(value);
  return m !== null && (kind === undefined || m[1] === ID_PREFIXES[kind]);
}
