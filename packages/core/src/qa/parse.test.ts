import { describe, expect, it } from "vitest";
import { predictionText } from "../provider/models.js";
import { overall, parseBatchTags, parseLikeness, parsePick, parseScore, parseTags } from "./parse.js";

describe("qa parse", () => {
  it("overall is the minimum", () => {
    expect(overall(86, 70)).toBe(70);
    expect(overall(40, 90)).toBe(40);
    expect(overall(90, 90, 30)).toBe(30);
    expect(overall(90, 90)).toBe(90);
    const score = parseScore('{"identity":86,"style":70,"motion":80}');
    expect(score).toEqual({ identity: 86, style: 70, motion: 80 });
    if ("error" in score) throw new Error("readable");
    expect(overall(score.identity, score.style)).toBe(70);
    expect(score.motion).toBe(80);
  });

  it("joins a live string iterator and reads JSON in surrounding text", () => {
    const joined = predictionText(['{"identity":', "86,", '"style":70,"motion":80}']);
    expect(parseScore(joined)).toEqual({ identity: 86, style: 70, motion: 80 });
    expect(parseScore('Here you go.\n{"identity":86,"style":70,"motion":80}\n')).toEqual({
      identity: 86,
      style: 70,
      motion: 80,
    });
    expect(parseScore('{"identity":"86","style":"70","motion":"80"}')).toEqual({
      identity: 86,
      style: 70,
      motion: 80,
    });
    expect(predictionText(["a", "b"])).toBe("ab");
    expect(predictionText('{"identity":1}')).toBe('{"identity":1}');
    expect(predictionText({ output: ['{"identity":', "86,", '"style":70,"motion":80}'] })).toBe(
      '{"identity":86,"style":70,"motion":80}',
    );
    expect(
      parseScore(predictionText(["Hmm {scratch}", "</think>", '{"identity":86,"style":70,"motion":80}'])),
    ).toEqual({ identity: 86, style: 70, motion: 80 });
  });

  it("prose is unreadable", () => {
    expect(parseScore("the identity looks fine")).toEqual({ error: "unreadable" });
    expect(parseScore('{"identity":"ok","style":70,"motion":80}')).toEqual({ error: "unreadable" });
    expect(parseTags("rainy street with a paper boat")).toEqual({ error: "unreadable" });
  });

  it("101 is unreadable", () => {
    expect(parseScore('{"identity":101,"style":70,"motion":80}')).toEqual({ error: "unreadable" });
    expect(parseScore('{"identity":86,"style":-1,"motion":80}')).toEqual({ error: "unreadable" });
    // A score written with a decimal is the same score, to the nearest whole number.
    expect(parseScore('{"identity":80.5,"style":70,"motion":80}')).toEqual({ identity: 81, style: 70, motion: 80 });
  });

  it("tags are lowercase, deduped, and capped at 8", () => {
    const tags = parseTags('{"tags":["Rain","boat","RAIN","neon","city","gutter","night","wet","extra"]}');
    expect(tags).toEqual(["rain", "boat", "neon", "city", "gutter", "night", "wet", "extra"]);
    expect(parseTags('["Paper Boat","paper boat"]')).toEqual(["paper boat"]);
  });
});

describe("parseBatchTags", () => {
  it("reads tags per numbered image and nulls the rest", () => {
    const text = '{"tags":{"1":["rain","Boat"],"3":["neon"],"2":[]}}';
    expect(parseBatchTags(text, 3)).toEqual([["rain", "boat"], null, ["neon"]]);
  });
  it("treats the single-image shape as unreadable", () => {
    expect(parseBatchTags('{"tags":["a"]}', 2)).toEqual([null, null]);
    expect(parseBatchTags("nope", 2)).toEqual([null, null]);
  });
});

describe("parseLikeness", () => {
  it("reads 0 to 100 and nothing else", () => {
    expect(parseLikeness('{"likeness":88}')).toBe(88);
    expect(parseLikeness('```json\n{"likeness":"61"}\n```')).toBe(61);
    expect(parseLikeness('{"likeness":140}')).toBeNull();
    expect(parseLikeness("same person")).toBeNull();
  });
});

describe("parsePick", () => {
  it("reads 1 or 2 with a reason and nothing else", () => {
    expect(parsePick('{"pick":2,"reason":"Cleaner."}')).toEqual({ index: 2, reason: "Cleaner." });
    expect(parsePick('{"pick":"1"}')).toEqual({ index: 1, reason: "" });
    expect(parsePick('{"pick":3}')).toBeNull();
    expect(parsePick("the first")).toBeNull();
  });
});

describe("a score reads however the model wrapped it", () => {
  const want = { identity: 82, style: 90, motion: 71 };
  const replies: Array<[string, string]> = [
    ["plain", '{"identity":82,"style":90,"motion":71}'],
    ["a fence", '```json\n{"identity":82,"style":90,"motion":71}\n```'],
    ["words around a fence", 'Here are the scores:\n\n```json\n{"identity": 82, "style": 90, "motion": 71}\n```\nLet me know if you need more.'],
    ["reasoning with braces first", 'The frames {1-4} show the same woman.\n{"identity":82,"style":90,"motion":71}'],
    ["a draft, then the answer", '{"identity":50,"style":50,"motion":50}\nOn reflection:\n{"identity":82,"style":90,"motion":71}'],
    ["nested", '{"scores":{"identity":82,"style":90,"motion":71}}'],
    ["decimals", '{"identity":82.0,"style":90.4,"motion":70.6}'],
    ["strings", '{"identity":"82","style":"90/100","motion":"71%"}'],
    ["capitals", '{"Identity":82,"Style":90,"Motion":71}'],
    ["a score with its reason", '{"identity":{"score":82,"reason":"same face"},"style":{"score":90},"motion":{"score":71}}'],
    ["lines, no JSON", "**Identity**: 82\n**Style**: 90\n**Motion**: 71"],
    ["cut short", '{"identity": 82, "style": 90, "motion": 71, "adherence": {"cast": tr'],
  ];
  it.each(replies)("%s", (_name, reply) => { expect(parseScore(reply)).toEqual(want); });

  it("still refuses a reply that does not hold all three, or holds a number out of range", () => {
    for (const reply of ["", "I cannot score this clip.", '{"identity":82,"style":90}', '{"identity":820,"style":90,"motion":71}', '{"identity":"high","style":90,"motion":71}', "identity is fine, style 90, motion 71"]) {
      expect(parseScore(reply), reply).toEqual({ error: "unreadable" });
    }
  });
});
