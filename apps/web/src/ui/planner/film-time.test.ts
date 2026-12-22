import { expect, it } from "vitest";
import { playedLengths } from "./film-time";
import { boardLength } from "./shot-board";

const shot = (durationSec: number, trimOutMs: number | null = null) => ({ durationSec, trimInMs: 0, trimOutMs });

it("a music video is as long as its track: each shot counts for what the cut keeps of it", () => {
  // As planned for a 42 second track: ten clips of 43 seconds, three of them stopped on a beat.
  const shots = [shot(4, 3990), shot(4), shot(4), shot(3), shot(4), shot(4, 3990), shot(4), shot(6, 5010), shot(5), shot(5)];
  expect(boardLength(playedLengths(shots, true))).toBe("0:42");
  expect(boardLength(playedLengths(shots, false))).toBe("0:43");
});

it("a length just short of a minute reads as the minute", () => {
  expect(boardLength([{ durationSec: 59.99 }])).toBe("1:00");
  expect(boardLength([{ durationSec: 119.6 }])).toBe("2:00");
});
