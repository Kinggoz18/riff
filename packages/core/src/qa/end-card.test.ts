import { describe, expect, it } from "vitest";
import { END_CARD_ID, END_CARD_MIN_MS, END_CARD_MS, firstSpeechMs, placeCaptions, placeEndCard, soundChecks, type Span } from "./sound.js";

type Text = { id: string; text: string; startMs: number; endMs: number };
const card = (lengthMs: number): Text => ({ id: END_CARD_ID, text: "It remembers. So you don't have to.", startMs: Math.max(0, lengthMs - END_CARD_MS), endMs: lengthMs });
const overlaps = (texts: Text[]) => texts.some((a, i) => texts.some((b, j) => j > i && a.startMs < b.endMs && b.startMs < a.endMs));

describe("the end card is timed in one place, from the final captions", () => {
  it("the T1 join: captions from the clip's own speech end 0.3 s before the end, and the card never shares the screen", () => {
    // Shot 8 of T1: 4 s, the line heard from 0.2 to 3.6 s; the card was set for the last 2.5 s before the captions existed.
    const lengthMs = 4000;
    const pieces = ["You need", "this now."];
    const times = placeCaptions(pieces, [[200, 3700]], lengthMs);
    const before: Text[] = [card(lengthMs), ...pieces.map((text, i) => ({ id: `caption-own-${i}`, text, startMs: times[i]![0], endMs: times[i]![1] }))];
    expect(overlaps(before)).toBe(true);
    const placed = placeEndCard(before, lengthMs);
    expect(overlaps(placed)).toBe(false);
    const end = placed.find((row) => row.id === END_CARD_ID)!;
    expect(end.endMs).toBe(lengthMs);
    expect(end.endMs - end.startMs).toBeGreaterThanOrEqual(END_CARD_MIN_MS);
    // Every word is still shown for some time.
    expect(placed.filter((row) => row.id.startsWith("caption-")).length).toBeGreaterThan(0);
  });
  it("holds for any captions and any length, whatever made them", () => {
    for (const lengthMs of [1000, 2000, 3000, 4000, 6000, 10_000]) {
      for (const last of [0, 0.2, 0.5, 0.7, 0.9, 0.93, 1]) {
        for (const prefix of ["caption-own-", "caption-2-"]) {
          const texts: Text[] = [card(lengthMs), { id: `${prefix}0`, text: "a", startMs: 0, endMs: Math.round(lengthMs * last * 0.5) }, { id: `${prefix}1`, text: "b", startMs: Math.round(lengthMs * last * 0.5), endMs: Math.round(lengthMs * last) }].filter((row) => row.endMs > row.startMs);
          const placed = placeEndCard(texts, lengthMs);
          expect(overlaps(placed), `${lengthMs} ${last}`).toBe(false);
          expect(placed.filter((row) => row.id === END_CARD_ID)).toHaveLength(1);
          // Timing it again changes nothing.
          expect(placeEndCard(placed, lengthMs)).toEqual(placed);
        }
      }
    }
  });
  it("captions that leave room keep the card's usual time, and texts with no card are left alone", () => {
    const placed = placeEndCard([card(8000), { id: "caption-own-0", text: "a", startMs: 500, endMs: 3000 }], 8000);
    expect(placed.find((row) => row.id === END_CARD_ID)!.startMs).toBe(8000 - END_CARD_MS);
    const plain = [{ id: "caption-own-0", text: "a", startMs: 0, endMs: 900 }, { id: "title", text: "t", startMs: 0, endMs: 500 }];
    expect(placeEndCard(plain, 1000)).toEqual(plain);
  });
});

describe("the first word is counted from measured speech on any route", () => {
  const check = (firstVoiceMs: number | null) => soundChecks({ durationSec: 30, silenceShare: 0, longestSilenceSec: 0, lufs: -14.1 }, { target: -14, hook: true, firstVoiceMs, unvoiced: 0, unsynced: 0, silentByChoice: false });
  it("the T1 cut is flagged: shot 3 starts at 6 s and its line is heard 2.7 s in", () => {
    const speech: Span[] = [[2700, 5500]];
    // Shots 1 and 2 carry sound but no words were measured in them.
    const heard = firstSpeechMs([{ startMs: 0, speech: [] }, { startMs: 3000, speech: [] }, { startMs: 6000, speech }]);
    expect(heard).toBe(8700);
    expect(check(heard).map((row) => row.id)).toEqual(["hook"]);
    expect(check(heard)[0]!.problem).toContain("8.7 s");
  });
  it("a voice laid at 0 that starts speaking late is late too; one heard at once passes", () => {
    expect(check(firstSpeechMs([{ startMs: 0, speech: [[2400, 4000]] }]))).toHaveLength(1);
    expect(check(firstSpeechMs([{ startMs: 350, speech: [[0, 1800]] }]))).toHaveLength(0);
    expect(firstSpeechMs([])).toBeNull();
    expect(firstSpeechMs([{ startMs: 0, speech: [] }])).toBeNull();
  });
});
