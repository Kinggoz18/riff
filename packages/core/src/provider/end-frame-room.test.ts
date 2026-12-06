import { afterEach, describe, expect, it } from "vitest";
import type { CatalogModel } from "./models.js";
import { END_FRAME_PICTURES_HINT, forgetLearnedLimits, learnPictureLimit, learnedEndFrameRoom } from "./learned-limits.js";
import { videoLimitsFromSchema } from "./schema.js";
import { referencesWithEndFrame, videoReferenceRoom } from "./video-route.js";
import { withEmptyOpening } from "../planner/open.js";

/**
 * A recorded refusal: shot 1's clip was sent its start picture, its end picture and three pictures of
 * people, and the model refused it. Its schema lists a last frame and up to seven reference pictures and says nothing of
 * the two together; the refusal is where the limit is written.
 */
const REFUSAL = "Prediction failed: Async prediction failed: ModelError: The input was invalid. Please try again with different inputs. (E006) (uIJ6l3ruRD): Cannot use reference images together with end_image when start_image is set (max 2 images with end frame).";
const SCHEMA = { components: { schemas: { Input: { properties: {
  prompt: { type: "string", description: "Text prompt for video generation. Supports <<<image_1>>>, <<<video_1>>> template references. Max 2500 characters." },
  start_image: { type: "string", description: "First frame image." },
  end_image: { type: "string", description: "Last frame image. Requires start_image." },
  reference_images: { type: "array", items: { type: "string" }, description: "Reference images for elements, scenes, or styles. Max 7 without video, 4 with video." },
  reference_video: { type: "string", description: "Reference video (.mp4/.mov)." },
} } } } };
const model = (id: string, referenceSettings: Record<string, unknown> | null): CatalogModel => ({ id, description: "", schema: SCHEMA, caps: { referenceImageMax: 7, imageIn: true, imagesIn: true, output: { referenceSettings } } }) as unknown as CatalogModel;

afterEach(() => forgetLearnedLimits());

describe("pictures of people beside a first and a last frame follow the model", () => {
  it("the draft model: seven pictures without a last frame, none with one, as its refusal says", () => {
    const limits = videoLimitsFromSchema(SCHEMA, "kwaivgi/kling-v3-omni-video");
    expect(limits.output.referenceSettings).toMatchObject({ maxReferenceImages: 4, maxWithEndFrame: 0 });
    const omni = model("kwaivgi/kling-v3-omni-video", limits.output.referenceSettings ?? null);
    expect(videoReferenceRoom(omni, false)).toBe(7);
    expect(videoReferenceRoom(omni, true)).toBe(4);
    // As the refused job was sent: a start picture, an end picture and three pictures of people.
    expect(videoReferenceRoom(omni, false, true)).toBe(0);
    expect(referencesWithEndFrame(omni)).toBe(0);
  });

  it("a model nothing is recorded for keeps its pictures, until its own refusal says otherwise; then it is remembered", () => {
    const other = model("someone/other-video", null);
    expect(referencesWithEndFrame(other)).toBeNull();
    expect(videoReferenceRoom(other, false, true)).toBe(7);
    expect(learnPictureLimit("someone/other-video:0123456789abcdef", REFUSAL)).toBe(true);
    expect(learnedEndFrameRoom("someone/other-video")).toBe(0);
    expect(videoReferenceRoom(other, false, true)).toBe(0);
    // Without a last frame nothing changes.
    expect(videoReferenceRoom(other, false, false)).toBe(7);
    expect(END_FRAME_PICTURES_HINT).toContain("Make the clip again");
  });

  it("only a refusal about pictures beside a last frame teaches it", () => {
    expect(learnPictureLimit("someone/other-video", "The prompt is too long.")).toBe(false);
    expect(learnPictureLimit("someone/other-video", "reference_images: at most 7 items")).toBe(false);
    expect(learnPictureLimit(null, REFUSAL)).toBe(false);
    expect(learnedEndFrameRoom("someone/other-video")).toBeNull();
  });

  it("a schema that says so is read without a refusal", () => {
    const said = { components: { schemas: { Input: { properties: { ...SCHEMA.components.schemas.Input.properties, reference_images: { type: "array", items: { type: "string" }, description: "Reference images. Cannot be used with end_image." } } } } } };
    expect(videoLimitsFromSchema(said, "someone/said-so").output.referenceSettings?.maxWithEndFrame).toBe(0);
    expect(videoLimitsFromSchema(SCHEMA, "someone/silent").output.referenceSettings?.maxWithEndFrame).toBeUndefined();
  });
});

describe("an old plan's opening is cleaned when its picture or clip is made", () => {
  // Shot 1 as an older plan saved it, before openings were cleaned at plan time.
  const SAVED = 'Storm sea, night. Three figures drop onto its hull from an airship. MARELLA: "Don\'t be late." Opens with: Storm hull at night, black waves far below, searchlights sweeping from turrets. The sky-fortress hull stretches wide. The airship hovers above, three small figures visible at its open bay. Motion: First, Volt drops from the airship. Finally, Marella lands lightly. Ends with: The three stand on the hull in a line.\nPeople in frame are limited to Marella, Grim and Volt (at most three people).';
  it("only the opening line changes: the scene's own words, the moves and the ending stay", () => {
    const cleaned = withEmptyOpening(SAVED);
    expect(cleaned).toContain("Opens with: Storm hull at night, black waves far below, searchlights sweeping from turrets. The sky-fortress hull stretches wide. The airship hovers above. Motion: First, Volt drops from the airship.");
    expect(cleaned).toContain("Three figures drop onto its hull from an airship.");
    expect(cleaned).toContain("Ends with: The three stand on the hull in a line.");
    expect(cleaned.length).toBe(SAVED.length - ", three small figures visible at its open bay".length);
    expect(withEmptyOpening(cleaned)).toBe(cleaned);
    expect(withEmptyOpening("A man walks. Motion: he crosses.")).toBe("A man walks. Motion: he crosses.");
  });
});
