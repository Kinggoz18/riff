import { describe, expect, it } from "vitest";
import { BRIEF_MEDIA, MEDIA_MIXES, mediaAspect, mediaMix, mediaUseLine, startPictures, suitedTo, type MediaMix } from "./media.js";
import { PLAN_TEMPLATES, planTemplate, templatesForMedia } from "./templates.js";

const ids = (mix: MediaMix) => templatesForMedia(mix).map((t) => t.id);
const line = (id: string, pictures: number, clips: number) => mediaUseLine(planTemplate(id)!.media, { pictures, clips });

describe("what was brought", () => {
  it("reads every combination of pictures and clips", () => {
    expect(mediaMix({ pictures: 0, clips: 0 })).toBe("none");
    expect(mediaMix({ pictures: 1, clips: 0 })).toBe("picture");
    expect(mediaMix({ pictures: 3, clips: 0 })).toBe("pictures");
    expect(mediaMix({ pictures: 0, clips: 1 })).toBe("clip");
    expect(mediaMix({ pictures: 0, clips: 4 })).toBe("clips");
    expect(mediaMix({ pictures: 1, clips: 1 })).toBe("clips-and-pictures");
    expect(mediaMix({ pictures: 2, clips: 3 })).toBe("clips-and-pictures");
    expect(mediaMix({ pictures: -1, clips: 0.5 })).toBe("none");
  });
});

describe("the kinds of film offered follow what was brought", () => {
  it("with nothing brought, the six starts from words, in their order, and none that needs media", () => {
    expect(ids("none")).toEqual(["ugc-ad", "influencer", "explainer", "music-video", "product-demo", "short-story"]);
  });

  it("one picture: bring it to life first, then the kinds a single photo can lead", () => {
    expect(ids("picture")).toEqual(["photo-to-life", "product-demo", "ugc-ad", "short-story", "influencer", "music-video"]);
  });

  it("several pictures: turn them into a film first; an explainer can use them, a music video cannot lead with them", () => {
    expect(ids("pictures")).toEqual(["photo-story", "short-story", "explainer", "product-demo", "ugc-ad", "influencer"]);
  });

  it("clips: only kinds that cut clips in, since a plan's shots are made from pictures and words", () => {
    expect(ids("clip")).toEqual(["clip-cut"]);
    expect(ids("clips")).toEqual(["clip-cut"]);
    expect(ids("clips-and-pictures")).toEqual(["clips-and-photos"]);
  });

  it("every combination has a kind to start from, and every kind says what it makes of what it suits", () => {
    for (const mix of MEDIA_MIXES) expect(templatesForMedia(mix).length, mix).toBeGreaterThan(0);
    for (const t of PLAN_TEMPLATES) {
      const suits = Object.keys(t.media.suits) as MediaMix[];
      expect(suits.length, t.id).toBeGreaterThan(0);
      // A kind that takes clips cuts them in; one that suits pictures says what a picture becomes.
      if (suits.some((mix) => mix === "clip" || mix === "clips" || mix === "clips-and-pictures")) expect(t.media.clips, t.id).toBe("cut-in");
      else expect(t.media.clips, t.id).toBeNull();
      if (suits.some((mix) => mix === "picture" || mix === "pictures" || mix === "clips-and-pictures")) expect(t.media.pictures, t.id).not.toBeNull();
      for (const mix of suits) if (mix !== "none") expect(line(t.id, mix.includes("picture") ? (mix === "picture" ? 1 : 2) : 0, mix.includes("clip") ? (mix === "clip" ? 1 : 2) : 0), `${t.id} ${mix}`).toBeTruthy();
    }
  });

  it("kinds that rank alike keep their own order", () => {
    const kinds = [{ id: "a", media: { suits: { picture: 2 }, pictures: "cast", clips: null } }, { id: "b", media: { suits: { picture: 1 }, pictures: "cast", clips: null } }, { id: "c", media: { suits: { picture: 2 }, pictures: "cast", clips: null } }] as const;
    expect(suitedTo(kinds, "picture").map((row) => row.id)).toEqual(["b", "a", "c"]);
    expect(suitedTo(kinds, "none")).toEqual([]);
  });
});

describe("how each kind uses what was brought", () => {
  it("says nothing when nothing was brought", () => {
    for (const t of PLAN_TEMPLATES) expect(mediaUseLine(t.media, { pictures: 0, clips: 0 }), t.id).toBeNull();
  });

  it("a product demo and a UGC ad make the first photo the product", () => {
    expect(line("product-demo", 1, 0)).toBe("Your photo is the product, kept as pictured in every shot that shows it.");
    expect(line("ugc-ad", 3, 0)).toMatch(/^Your first photo is the product, kept as pictured in every shot that shows it\. The others go into the plan too\.$/);
  });

  it("a short story and a photo story put the photos into the plan", () => {
    expect(line("short-story", 1, 0)).toBe("Your photo goes into the plan, so who and what is in it keep their look in every shot that shows them.");
    expect(line("photo-story", 4, 0)).toBe("Your photos go into the plan, so who and what is in them keep their look in every shot that shows them.");
  });

  it("bringing a photo to life moves the photo itself: its first shot starts from it, with no picture made or paid for", () => {
    expect(line("photo-to-life", 1, 0)).toBe("Your photo is the first frame: the first shot moves it just as it is, so no picture is made or paid for that shot.");
    expect(mediaUseLine({ ...BRIEF_MEDIA, pictures: "start" }, { pictures: 3, clips: 0 })).toBe("Your first photo is the first frame: the first shot moves it just as it is, so no picture is made or paid for that shot. The others go into the plan.");
  });

  it("only a kind that starts from a picture takes one, and only the first", () => {
    const brought = ["face", "shop", "street"];
    expect(startPictures(planTemplate("photo-to-life")!.media, brought)).toEqual(["face"]);
    for (const id of ["product-demo", "ugc-ad", "short-story", "photo-story", "clips-and-photos"]) expect(startPictures(planTemplate(id)!.media, brought), id).toEqual([]);
    expect(startPictures(BRIEF_MEDIA, brought)).toEqual([]);
    expect(startPictures(planTemplate("photo-to-life")!.media, [])).toEqual([]);
    // A kind starts from a picture only where it suits pictures, and no kind does it for clips.
    for (const t of PLAN_TEMPLATES.filter((row) => row.media.pictures === "start")) expect(Object.keys(t.media.suits).every((mix) => mix === "picture" || mix === "pictures"), t.id).toBe(true);
  });

  it("clips are cut in on the Editor's timeline in the order brought, and photos hold between them", () => {
    expect(line("clip-cut", 0, 1)).toBe("Your clip goes on the Editor’s timeline, ready to cut.");
    expect(line("clip-cut", 0, 3)).toBe("Your clips go on the Editor’s timeline in the order you added them, ready to cut.");
    expect(line("clips-and-photos", 2, 2)).toBe("Your clips and photos go on the Editor’s timeline in the order you added them, and each photo holds for 3 seconds.");
  });

  it("a kind never describes media it does not suit", () => {
    expect(line("short-story", 0, 2)).toBeNull();
    expect(line("clip-cut", 2, 0)).toBeNull();
    expect(line("explainer", 1, 0)).toBeNull();
    expect(line("music-video", 2, 0)).toBeNull();
  });
});

describe("the film's shape from the brought media", () => {
  it("follows the media when every one is wide, tall or square", () => {
    expect(mediaAspect([{ width: 1920, height: 1080 }])).toBe("16:9");
    expect(mediaAspect([{ width: 1080, height: 1920 }, { width: 3024, height: 4032 }])).toBe("9:16");
    expect(mediaAspect([{ width: 1000, height: 1000 }, { width: 1100, height: 1000 }])).toBe("1:1");
    // A 4:5 feed photo is square enough; a 3:4 one is tall.
    expect(mediaAspect([{ width: 1080, height: 1350 }])).toBe("1:1");
    expect(mediaAspect([{ width: 3024, height: 4032 }])).toBe("9:16");
    // A 4:3 photo reads as wide; a 5:4 one is square enough.
    expect(mediaAspect([{ width: 4032, height: 3024 }])).toBe("16:9");
    expect(mediaAspect([{ width: 1250, height: 1000 }])).toBe("1:1");
  });

  it("leaves the shape alone when it is not clear", () => {
    expect(mediaAspect([])).toBeNull();
    expect(mediaAspect([{ width: 1920, height: 1080 }, { width: 1080, height: 1920 }])).toBeNull();
    expect(mediaAspect([{ width: 1920, height: 1080 }, { width: null, height: null }])).toBeNull();
    expect(mediaAspect([{ width: 0, height: 1080 }])).toBeNull();
  });
});
