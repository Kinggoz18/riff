import { describe, expect, it } from "vitest";
import { assertPlanPayload, emptyMemory, emptyPlanPayload, emptyWorld, planIdempotencyKey, type CastItem, type NewIdea, type Project } from "@riff/core";
import { MemoryRepository } from "@riff/core/testing";
import { nodeSha256 } from "../hash.js";
import { newIdeaOf, onPaper, withNewIdea, withoutLastPlan } from "./last-plan.js";
import { setFilmModels } from "./shot-pictures.js";
import { renamePlannerProject, setPlannerDefaults } from "./shot-authoring.js";

const AT = "2026-01-01T00:00:00.000Z", OLD = "A soap opera in a car park", NEW = "A presenter shows a flask in a home kitchen";
const person = (name: string, extra: Partial<CastItem> = {}): CastItem => ({ id: `cast_${name.toLowerCase()}`, name, kind: "person", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [], ...extra });
const film = (world: Partial<Project["world"]> = {}): Project => ({
  id: "prj_1", ownerId: "local", title: "Car park", aspectRatio: "16:9", createdAt: AT, updatedAt: AT,
  world: { ...emptyWorld(), logline: OLD, memory: { ...emptyMemory(), cast: [person("Marcus", { by: "plan" }), person("Ada", { voice: "low and dry" })] }, ...world },
});
/** As it comes out of the queue: written to a job, which takes plain data only, then stored and read again. */
const sent = (newIdea: NewIdea) => {
  const job = assertPlanPayload({ ...emptyPlanPayload(), projectId: "prj_1", short: NEW, newIdea }), stored = JSON.parse(JSON.stringify(job)) as typeof job;
  expect(job).toStrictEqual(stored);
  return assertPlanPayload(stored).newIdea;
};

describe("a film given another idea", () => {
  it("leaves behind the people the last plan made up, and keeps the person's own", () => {
    const next = withoutLastPlan(withNewIdea(film(), {}), { short: NEW });
    expect(next.world.memory!.cast.map((item) => [item.name, item.voice])).toEqual([["Ada", "low and dry"]]);
  });

  it("takes on what was chosen with the idea, and keeps every other choice", () => {
    const was = film({ genre: "drama", models: { tier: "high" }, endPictures: false, sound: { talking: "voice", music: null, narratorVoiceId: "voice_1" } });
    const next = withNewIdea(was, { title: "Flask", aspectRatio: "9:16", aspectSource: "user", sound: { talking: "voice", music: { assetId: "ast_song", volume: 0.8 }, narratorVoiceId: "voice_1" } });
    expect(next).toMatchObject({ title: "Flask", aspectRatio: "9:16", aspectSource: "user", world: { logline: OLD, genre: "drama", models: { tier: "high" }, endPictures: false, sound: { music: { assetId: "ast_song" } } } });
    expect(withNewIdea(was, {})).toEqual(was);
    // Going back to the models of Settings is a choice as well.
    expect(withNewIdea(was, { models: null }).world).not.toHaveProperty("models");
  });

  it("is changed on paper by the steps that change a film, and the film itself is not", async () => {
    const repository = new MemoryRepository(), was = await repository.saveProject(film({ models: { tier: "high" } }));
    const paper = onPaper(repository, was), on = { ownerId: "local", projectId: was.id, repository: paper.repository };
    await renamePlannerProject({ ...on, title: "Flask" });
    await setPlannerDefaults({ ...on, references: [], stylePresetId: "clay" });
    await setFilmModels({ ...on, models: null, settings: { getOfferedRoster: () => null } as never });
    expect(await repository.getProject(was.id)).toEqual(was);
    expect(await paper.repository.getProject(was.id)).toMatchObject({ title: "Flask", world: { memory: { look: { stylePackId: "clay" } } } });
    // What changed goes with the plan as it was chosen, through the queue and back, and nothing that did not change goes with it.
    const idea = newIdeaOf(was, paper.film());
    expect(Object.keys(idea).sort()).toEqual(["defaults", "memory", "models", "title"]);
    const landed = withNewIdea(was, sent(idea)!);
    expect(landed.title).toBe("Flask"); expect(landed.world.memory!.look.stylePackId).toBe("clay"); expect(landed.world).not.toHaveProperty("models");
    expect(landed.world.memory!.cast.map((item) => [item.name, item.by, item.voice])).toEqual([["Marcus", "plan", undefined], ["Ada", undefined, "low and dry"]]);
    expect(newIdeaOf(was, structuredClone(was))).toEqual({});
  });

  it("is one request however often it is asked for, and another once something else is chosen with it", () => {
    const key = (newIdea?: NewIdea) => planIdempotencyKey(assertPlanPayload({ ...emptyPlanPayload(), projectId: "prj_1", short: NEW, ...(newIdea ? { newIdea } : {}) }), nodeSha256());
    expect(key({})).toBe(key({})); expect(new Set([key(), key({}), key({ title: "Flask" }), key({ aspectRatio: "9:16" })]).size).toBe(4);
    expect(sent({ title: "  ", aspectRatio: "7:3", world: "x" } as never)).toEqual({});
  });
});
