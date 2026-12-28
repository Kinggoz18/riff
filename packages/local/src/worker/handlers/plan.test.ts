import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { beatSeconds, stillWords, filmLength, PLAN_TEMPLATES } from "@riff/core";
import { spawnSync } from "node:child_process";
import { resolveFfmpeg } from "../../ffmpeg/bin.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { craftFor, IMPROVE_SHOT_OPENING, loadRoleModel, picksForTier, planFieldRoom, PLANNER_OPENING, resolveRole, REVIEW_OPENING, RiffError, runFieldRoom, shotPromptRoom, type ReferenceUse } from "@riff/core";
import { fakeStillBytes } from "@riff/core/testing";
import { createFakeProvider } from "@riff/core/testing";
import { nodeSha256 } from "../../hash.js";
import { openLocal } from "../../runtime.js";
import { createPlanHandler } from "./plan.js";
import { resetWorkerForTests } from "../loop.js";
import { clearHandlers } from "../registry.js";
import { enqueuePlanJob } from "../../jobs/plan-api.js";
import { voiceLines } from "../../jobs/planner-sound.js";
import { needsShotPicture } from "../../jobs/shot-pictures.js";

const dirs: string[] = [];
/** An action after a joining word: "The door" is "the door", "Four drones" is "four drones"; a name keeps its capital. */
const joined = (beat: string) => beat.replace(/^(?:The|A|An|Four) /, (word) => word.toLowerCase());
afterEach(async () => {
  resetWorkerForTests();
  clearHandlers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-plan-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

describe("plan handler", () => {
  it("plan writes shots only when the project is empty", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "planner");
    const client = createFakeProvider({ kind: "replicate" });
    const handler = createPlanHandler(() => ({
      sleep: async () => undefined,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      usage: s.usage,
      ledger: s.ledger,
      log: s.log,
      dataDir,
      clock: { now: () => Date.now() },
      hash: nodeSha256,
      clientFor: () => ({ client, pick }),
    }));
    const job = await enqueuePlanJob({
      ownerId: "local",
      body: { short: "[plan] A paper boat crosses a rainy city.", groupId: "group_TESTPLAN00000000" },
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["plan"] });
    expect(claimed?.id).toBe(job.id);
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    const shots = await s.repository.listShots((claimed!.payload as { projectId: string }).projectId);
    expect(shots.items).toHaveLength(2);
    expect(shots.items[0]?.cut).toBe("hard");
    expect(shots.items[0]?.mood).toBe("quiet");
  });

  /** `reply` replaces what the fake planner answers, for plan shapes the fixtures do not cover. */
  /** The heist calls itself an action animation and is planned as one. Chosen a genre of its own, it is made of single views, which these tests are about. */
  const asThriller = async () => ({ genre: "thriller" }) as { references?: ReferenceUse[] };
  async function runPlan(short: string, setup?: (s: ReturnType<typeof openLocal>) => Promise<{ references?: ReferenceUse[] }>, reply?: string | ((prompt: string) => string), before?: (s: ReturnType<typeof openLocal>, claimed: { id: string; claimToken: string }) => Promise<void>, onSubmit?: (role: string) => void) {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.secrets.set("fal", Buffer.from("fake-token"));
    // Kling Omni lists 3 to 15 seconds, so script timing has limits to fit.
    const roles = { ...picksForTier("medium"), videoPreview: "replicate:kwaivgi/kling-v3-omni-video" };
    s.settings.set("modelRoles", roles);
    const prompts: string[] = [];
    const extra = setup ? await setup(s) : {};
    const handler = createPlanHandler(() => ({
      sleep: async () => undefined,
      queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository,
      usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256,
      clientFor: ({ role }) => {
        const pick = resolveRole(roles, role);
        const client = createFakeProvider({ kind: pick.provider === "fal" ? "fal" : "replicate" });
        const submit = client.submit.bind(client);
        client.submit = async (req, signal) => { prompts.push(String((req.input as { prompt?: unknown }).prompt ?? "")); onSubmit?.(role); return submit(req, signal); };
        if (reply && role === "planner") {
          const get = client.getPrediction.bind(client);
          client.getPrediction = async (...args) => { const pred = await get(...args); return pred.status === "succeeded" ? { ...pred, output: typeof reply === "string" ? reply : reply(prompts.at(-1) ?? "") } : pred; };
        }
        return { client, pick };
      },
    }));
    await enqueuePlanJob({ ownerId: "local", body: { short, groupId: "group_TESTPLAN00000000", ...extra }, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 });
    const claimed = await s.jobQueue.claim({ kinds: ["plan"] });
    if (before) await before(s, claimed!);
    const ctx = { queue: s.jobQueue, heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update) };
    const result = await handler(claimed!, ctx, new AbortController().signal);
    const projectId = (claimed!.payload as { projectId: string }).projectId;
    return { shots: (await s.repository.listShots(projectId)).items, project: (await s.repository.getProject(projectId))!, prompts, result: result as Record<string, unknown> };
  }

  it("is planned to the lengths of the film's own model, not the default one's", async () => {
    const asked = async (models?: object) => (await runPlan("[plan] A dancer on a roof.", async (s) => {
      const p = await s.repository.saveProject({ id: "prj_ownmodel", ownerId: "local", title: "Roof", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: null, shots: [], ...(models ? { models } : {}) }, createdAt: NOW, updatedAt: NOW } as never);
      return { projectId: p.id } as never;
    })).prompts[0]!;
    // The default takes any length from 3 to 15 seconds; this one makes 4, 6 or 8.
    expect(await asked()).toContain("makes each shot 3-15 seconds long");
    const own = await asked({ clips: { provider: "replicate", id: "google/veo-3.1" } });
    expect(own).toContain("only makes shots of 4, 6, 8 seconds"); expect(own).not.toContain("3-15 seconds long");
  });

  it("a plan that cannot be stored leaves the project as it was: no shot of it is written", async () => {
    let held!: ReturnType<typeof openLocal>;
    const planned = runPlan("[plan] A dancer on a roof.", async (s) => {
      held = s;
      vi.spyOn(Object.getPrototypeOf(s.getArtifacts()) as { put: () => Promise<unknown> }, "put").mockRejectedValueOnce(new RiffError("storage_unavailable", "Storage could not be reached.", ""));
      return {};
    });
    await expect(planned).rejects.toThrow("Storage could not be reached.");
    vi.restoreAllMocks();
    const [job] = (await held.jobQueue.list({ ownerId: "local", kind: ["plan"] })).items;
    const projectId = (job!.payload as { projectId: string }).projectId;
    // Written first, the shots stood with no cast, no story and no script behind them.
    expect((await held.repository.listShots(projectId)).items).toEqual([]);
    expect((await held.repository.getProject(projectId))!.world.story ?? "").toBe("");
  });

  it("people the plan invents join the project cast with one look line, and each shot that shows them names them", async () => {
    const { shots, project, prompts } = await runPlan("[plan-cast] A phone ad for a cold brew bottle.");
    expect(prompts[0]).toContain('"characters":[{"name":"","look":"","voice":""}]');
    const cast = project.world.memory!.cast;
    expect(cast.map((item) => [item.name, item.description, item.kind, item.pin])).toEqual([["Maya", "person, 30s, short black hair, green bomber jacket", "person", "named"]]);
    expect(shots[0]!.spec?.subjects?.map((subject) => subject.castId)).toEqual([cast[0]!.id]);
    expect(shots[1]!.spec?.subjects ?? []).toEqual([]);
  });

  it("people the plan invents stay in the cast when the plan also settles the one place the short is set in", async () => {
    const reply = JSON.stringify({
      story: "",
      scene: { setting: "a sunny kitchen", lighting: "morning sun", props: "", colours: "", camera: "" },
      characters: [{ name: "Maya", look: "30s, short black hair, green bomber jacket" }],
      shots: [{ prompt: "Maya pours cold brew in a sunny kitchen", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Maya"] }],
    });
    const { shots, project } = await runPlan("[plan] A cold brew ad.", undefined, reply);
    const cast = project.world.memory!.cast;
    expect(cast.map((item) => [item.name, item.description])).toEqual([["Maya", "person, 30s, short black hair, green bomber jacket"]]);
    expect(shots[0]!.spec?.subjects?.map((subject) => subject.castId)).toEqual([cast[0]!.id]);
    expect(project.world.scene?.setting).toBe("a sunny kitchen");
    expect(project.world.memory!.scene?.setting).toBe("a sunny kitchen");
  });

  it("the planner is told the room its video model gives a shot, and the plan is fitted to that same room", async () => {
    const pick = resolveRole({ ...picksForTier("medium"), videoPreview: "replicate:kwaivgi/kling-v3-omni-video" }, "videoPreview");
    const model = await loadRoleModel(createFakeProvider({ kind: "replicate" }), pick);
    const room = shotPromptRoom(model.caps.promptMax, pick.id);
    const long = "Maya walks slowly along the wet harbour wall at dusk, coat collar up, watching the boats rock. ".repeat(60);
    const reply = JSON.stringify({ story: "", shots: [{ prompt: long, durationSec: 5, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], motion: long }] });
    // An ad style that older projects still have is planned in single views, which have the whole room to themselves.
    const { shots, prompts } = await runPlan("[plan] A walk by the harbour.", async () => ({ format: "talking-head" }) as never, reply);
    const fields = planFieldRoom(room);
    expect(prompts[0]).toContain(`Keep every shot prompt under ${fields.words} characters`);
    // The words and the motion line together fit the room the clip is sent with, and use far more of it than the old 600.
    const [words, motion] = shots[0]!.prompt.split(" Motion: ");
    expect(words!.length).toBeLessThanOrEqual(fields.words!);
    expect(motion!.length).toBeLessThanOrEqual(fields.motion + 2);
    expect(shots[0]!.prompt.length).toBeLessThanOrEqual(room);
    expect(words!.length).toBeGreaterThan(600);
    // A scene cut between angles shares the same room out over them.
    const scene = await runPlan("[plan] A walk by the harbour.", undefined, reply), inAngles = runFieldRoom(fields, room, craftFor({ modelId: pick.id })!.angles);
    expect(scene.prompts[0]).toContain(`Keep every shot prompt under ${inAngles.words} characters`);
    expect(scene.shots[0]!.prompt.length).toBeLessThanOrEqual(room);
    // One answered in a single view has that room to itself again: it loses none of its words to angles that are not there.
    expect(inAngles.words!).toBeLessThan(fields.words!);
    expect(scene.shots[0]!.prompt.split(" Motion: ").map((part) => part.length)).toEqual(shots[0]!.prompt.split(" Motion: ").map((part) => part.length));
  });

  describe("planning in steps", () => {
    const steps = async (s: ReturnType<typeof openLocal>) => { s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, planInPasses: true }); return {}; };
    const kind = (p: string) => p.startsWith("Write the treatment") ? "treatment" : p.startsWith("Break this treatment") ? "beats" : p.startsWith(REVIEW_OPENING) ? "review" : p.startsWith(PLANNER_OPENING) ? "shots" : "other";

    it("goes treatment, beats, shots, then a review, and the review's edits land", async () => {
      const { shots, prompts, result } = await runPlan("[plan] A paper boat crosses a rainy city.", steps);
      expect(prompts.map(kind).filter((k) => k !== "other")).toEqual(["treatment", "beats", "shots", "review"]);
      // The shots pass is told the story, and that the film shows every beat of it in its time.
      expect(prompts.find((p) => kind(p) === "shots")).toContain("The film shows every beat, in this order, inside its time.");
      expect(prompts.find((p) => kind(p) === "shots")).toContain("[Street] A child sets the boat on the stream");
      // The scripted review moves shot 1 to a wide with a slow push in.
      expect(shots[0]!.spec?.shotType).toBe("wide");
      expect(result).toMatchObject({ passes: ["treatment", "beats", "shots", "review"], review: { edits: 1 } });
    });

    it("the steps before the shots know the film they write for: its kind, its style, how long it runs and what it already has, apart from the brief", async () => {
      const clay = async (s: ReturnType<typeof openLocal>) => {
        await steps(s);
        const project = await (await import("../../jobs/plan-api.js")).ensurePlannerProject({ ownerId: "local", repository: s.repository });
        const memory = { revision: 1, cast: [], look: { photoreal: false, stylePackId: "clay", lookPresetId: null, notes: "" }, rules: [], scene: null, sceneReferences: [], sceneNotes: {} };
        await s.repository.saveProject({ ...project, world: { ...project.world, memory } } as never);
        return { format: "short-story" } as never;
      };
      const brief = "[plan] A paper boat crosses a rainy city. About 20 seconds.";
      const { prompts } = await runPlan(brief, clay);
      const of = (step: string) => prompts.find((p) => kind(p) === step)!;
      for (const step of ["treatment", "beats"]) {
        expect(of(step), step).toMatch(/THIS FILM\n- Format: Short story\.[\s\S]*clay[\s\S]*runs 17 to 23 seconds in all/i);
        // The person's words stand alone between the lines, and Riff's own words about the film stand before them.
        expect(of(step), step).toContain(`\n---\n${brief}\n---`);
      }
      expect(of("beats")).toMatch(/has room for \d+ to \d+ beats/);
      // How a scene is covered is said once, in the storyboard's own words.
      expect(of("shots")).not.toContain("Cover each scene");
    });

    it("a story is told in full only when the person asked to read one", async () => {
      const told = await runPlan("[plan] A paper boat crosses a rainy city.", async () => ({ storyHelp: true }) as never);
      expect(told.prompts[0]).toContain("- story: the story itself, written to be read, before you plan a shot of it");
      expect(told.prompts[0]).not.toContain("- story: what happens, in two or three sentences.");
      const plain = await runPlan("[plan] A paper boat crosses a rainy city.");
      expect(plain.prompts[0]).toContain("- story: what happens, in two or three sentences.");
      for (const { prompts } of [told, plain]) expect(prompts[0]).not.toContain("Write a short story in the story field");
    });

    it("writes the look and the world once, into the project, where nothing was written", async () => {
      const { project } = await runPlan("[plan] A paper boat crosses a rainy city.", steps);
      const memory = project.world.memory!;
      expect(memory.look.bible?.palette).toBe("wet greys with one red boat");
      expect(memory.places?.map((p) => p.name)).toEqual(["Harbour"]);
      // What the plan wrote is marked as the plan's, so a plan from another brief does not inherit it.
      expect(memory.props?.[0]).toEqual({ name: "paper boat", look: "folded from red newspaper", by: "plan" });
      expect(memory.look.bibleBy).toBe("plan");
    });

    it("picks up after a restart without paying again for the steps already made", async () => {
      const { FAKE_TREATMENT, FAKE_BEATS } = await import("@riff/core/testing");
      const { prompts } = await runPlan("[plan] A paper boat crosses a rainy city.", steps, undefined, async (s, claimed) => {
        await s.jobQueue.heartbeat(claimed.id, claimed.claimToken, { checkpoint: { passes: { treatment: FAKE_TREATMENT, beats: FAKE_BEATS } } });
      });
      expect(prompts.map(kind).filter((k) => k !== "other")).toEqual(["shots", "review"]);
    });

    it("plans in one call as before, and says why, when the call cap is too low for every step", async () => {
      const { prompts, result } = await runPlan("[plan] A paper boat crosses a rainy city.", async (s) => { await steps(s); s.settings.set("budget", { perJobCalls: 3, perProjectCalls: 80, perJobRetries: 3, perProjectRetries: 24 }); return {}; });
      expect(prompts.map(kind).filter((k) => k !== "other")).toEqual(["shots"]);
      expect(String(result.passNote)).toContain("Planned in one step");
    });

    it("steps are off by default, and the plan is still reviewed: the shots, then the review", async () => {
      const { prompts, result } = await runPlan("[plan] A paper boat crosses a rainy city.");
      expect(prompts.map(kind).filter((k) => k !== "other")).toEqual(["shots", "review"]);
      expect(result).toMatchObject({ passes: ["shots", "review"], review: { edits: 1 } });
      expect(result.passNote).toBeUndefined();
      // The review is shown the whole shot and the rules the plan was written to.
      const review = prompts.find((p) => kind(p) === "review")!;
      expect(review).toContain("Show a feeling as something done with the body, a prop or the place");
      expect(review).toContain('"durationSec"');
    });

    it("the review can be switched off: one call", async () => {
      const { prompts, result } = await runPlan("[plan] A paper boat crosses a rainy city.", async (s) => { s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, planReview: false }); return {}; });
      expect(prompts.map(kind).filter((k) => k !== "other")).toEqual(["shots"]);
      expect(result.passes).toBeUndefined();
    });

    it("the review stays inside the call cap: too few calls plans in one step and says so", async () => {
      const { prompts, result, shots } = await runPlan("[plan] A paper boat crosses a rainy city.", async (s) => { s.settings.set("budget", { perJobCalls: 2, perProjectCalls: 80, perJobRetries: 3, perProjectRetries: 24 }); return {}; });
      expect(prompts.map(kind).filter((k) => k !== "other")).toEqual(["shots"]);
      expect(String(result.passNote)).toContain("without the review");
      expect(shots.length).toBeGreaterThan(0);
    });

    it("a pasted script keeps its words and gets the review only", async () => {
      const script = "SCENE 1. A paper boat leaves the harbour at dawn.\nSCENE 2. The boat meets a storm on open water.";
      const { shots, prompts, result } = await runPlan(script, steps);
      expect(prompts.map(kind).filter((k) => k === "treatment" || k === "beats")).toEqual([]);
      expect(prompts.some((p) => kind(p) === "review")).toBe(true);
      expect(result.passes).toEqual(["review"]);
      expect(shots[0]!.prompt).toContain("A paper boat leaves the harbour at dawn.");
    });
  });

  describe("direction: a real plan that came back as slow, sincere portraits", () => {
    const soap = async (setup?: Parameters<typeof runPlan>[1]) => {
      const { SOAP_BRIEF, SOAP_PLAN } = await import("@riff/core/testing");
      const reply = JSON.stringify({ story: "", characters: [{ name: "Marco", look: "45, salt-and-pepper hair, red apron" }, { name: "Lisa", look: "38, blonde ponytail, blue chef jacket" }], shots: SOAP_PLAN });
      return { ...(await runPlan(SOAP_BRIEF, setup, reply)), plan: SOAP_PLAN };
    };

    it("a parody brief is planned as comedy, and a genre the person chose still wins", async () => {
      const { prompts } = await soap();
      expect(prompts[0]).toContain("Genre: Comedy");
      expect(prompts[0]).toContain("played completely straight");
      expect(prompts[0]).not.toContain("Decide which one kind of story this is");
      const chosen = await soap(async () => ({ genre: "drama" }) as never);
      expect(chosen.prompts[0]).toContain("Genre: Drama");
      expect(chosen.prompts[0]).not.toContain("Genre: Comedy");
    });

    it("the review is told what the free checks found", async () => {
      const { prompts } = await soap();
      const review = prompts.find((p) => p.startsWith(REVIEW_OPENING))!;
      expect(review).toContain("Names a feeling");
      expect(review).toContain("Asks for small face acting");
      expect(review).toContain("Another face close-up");
      expect(review).toContain("Asks for words to be shown in the picture");
      expect(review).toContain("No shared place was written");
      expect(review).toContain("talking shots show the speaker alone");
      expect(review).toContain("THE BRIEF, whose tone every shot keeps\n---\nTwo rival food-truck owners");
    });

    it("the saved shots are corrected even though the review changed nothing", async () => {
      const { shots, project, result, plan } = await soap();
      const words = shots.map((shot) => shot.prompt).join("\n");
      expect(words).not.toMatch(/Marco's Tacos|Lisa's Kitchen/);
      expect(words).not.toMatch(/\btears?\b|trembl|glisten|vulnerab|defian|raw emotion/i);
      // Nobody moves slowly; the last shot's camera still pulls back slowly.
      expect(words.match(/(?:\S+ ){2}slow(?:ly)?\b/gi)).toEqual(["pulling back slowly"]);
      // No shot is dropped, lines are kept word for word, and the short is shorter than it came back.
      expect(shots).toHaveLength(plan.length);
      expect(shots.flatMap((shot) => shot.spec?.sound?.dialogue ?? []).map(({ who, line }) => ({ who, line }))).toEqual(plan.flatMap((shot) => shot.dialogue ?? []));
      expect(shots.reduce((sum, shot) => sum + shot.durationSec, 0)).toBeLessThan(plan.reduce((sum, shot) => sum + shot.durationSec, 0));
      // Fewer face close-ups than the seven it came back with.
      expect(shots.filter((shot) => shot.spec?.shotType === "close" || shot.spec?.shotType === "extreme-close").length).toBeLessThanOrEqual(5);
      // The place is kept for every picture and clip, close shots included.
      expect(project.world.scene?.setting).toMatch(/food trucks/i);
      expect(project.world.memory?.scene?.setting).toMatch(/food trucks/i);
      expect(result.directed).toMatchObject({ sign: 1 });
      expect(Object.keys(result.directed as object)).toEqual(expect.arrayContaining(["feeling", "micro", "portrait", "pace", "slow", "eyeline"]));
    });

    it("the same checks run when the review is off", async () => {
      const { shots, prompts } = await soap(async (s) => { s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, planReview: false }); return {}; });
      expect(prompts.some((p) => p.startsWith(REVIEW_OPENING))).toBe(false);
      expect(shots.map((shot) => shot.prompt).join("\n")).not.toMatch(/Marco's Tacos|\btears?\b|vulnerab/i);
    });
  });

  describe("direction: the same brief planned again, with a late third person and a still camera", () => {
    const again = async (setup?: Parameters<typeof runPlan>[1], review?: string) => {
      const { SOAP_BRIEF, SOAP_AFTER, SOAP_AFTER_PEOPLE } = await import("@riff/core/testing");
      // The review answers with no purposes and no characters unless a test gives it more.
      const shots = SOAP_AFTER.map(({ purpose: _purpose, ...shot }) => shot);
      const plan = JSON.stringify({ story: "", characters: SOAP_AFTER_PEOPLE, scene: { setting: "asphalt parking lot", lighting: "overcast", props: "red truck frame-left, yellow truck frame-right", colours: "", camera: "static" }, shots });
      return runPlan(SOAP_BRIEF, setup, (prompt) => (prompt.startsWith(REVIEW_OPENING) ? review ?? '{"edits":[]}' : plan));
    };

    it("a person who speaks but was never listed joins the cast with a look, and every shot he is in names him", async () => {
      const { shots, project, prompts, result } = await again();
      const cast = project.world.memory!.cast;
      expect(cast.map((item) => item.name)).toEqual(["Maria", "Frank", "Ricardo"]);
      const ricardo = cast[2]!;
      expect(ricardo.description).toContain("grey hair slicked back");
      for (const n of [12, 13, 15, 19]) expect(shots[n - 1]!.spec?.subjects?.map((subject) => subject.castId), `shot ${n}`).toContain(ricardo.id);
      expect(shots[11]!.prompt).not.toMatch(/identical/i);
      // The review is told who is missing and asked for a look.
      const review = prompts.find((p) => p.startsWith(REVIEW_OPENING))!;
      expect(review).toContain("Ricardo speaks but is not among the characters");
      expect(review).toContain('"characters":[{"name":"","look":""}]');
      expect(Object.keys(result.directed as object)).toEqual(expect.arrayContaining(["cast", "twin", "still", "stunt", "purpose"]));
    });

    it("a look the review writes for him is the one kept", async () => {
      const { project } = await again(undefined, JSON.stringify({ edits: [], characters: [{ name: "Ricardo", look: "50s, bald, thick moustache, green overalls" }] }));
      expect(project.world.memory!.cast.map((item) => item.name)).toEqual(["Maria", "Frank", "Ricardo"]);
      expect(project.world.memory!.cast.find((item) => item.name === "Ricardo")!.description).toBe("person, 50s, bald, thick moustache, green overalls");
    });

    it("every shot keeps a purpose on the shot itself, even when the review wrote none", async () => {
      const { shots } = await again();
      for (const shot of shots) expect(shot.spec?.purpose, shot.title).toBeTruthy();
      expect(shots[2]!.spec?.purpose).toMatch(/^Maria: That recipe is mine/);
    });

    it("the camera moves in at least one shot in six, and the spin and the drop are smaller moves", async () => {
      const { shots } = await again();
      expect(shots.filter((shot) => shot.cameraPresetId === "push-in").length).toBeGreaterThanOrEqual(3);
      const words = shots.map((shot) => shot.prompt).join("\n");
      expect(words).not.toMatch(/360|full circle|knees buckle|drops to her knees/i);
      expect(words).toContain("turns halfway and back");
    });
  });

  describe("direction: a third plan, whose prompts open with the shot size", () => {
    const third = async () => {
      const { SOAP_BRIEF, SOAP_THIRD, SOAP_THIRD_PEOPLE } = await import("@riff/core/testing");
      const plan = JSON.stringify({ story: "", characters: SOAP_THIRD_PEOPLE, scene: { setting: "asphalt parking lot", lighting: "midday sun", props: "red truck frame-left, blue truck frame-right", colours: "", camera: "" }, shots: SOAP_THIRD });
      // The review moves nothing here, so what the saved shots show is what the free fixes did after it.
      return runPlan(SOAP_BRIEF, undefined, (prompt) => (prompt.startsWith(REVIEW_OPENING) ? '{"edits":[]}' : plan));
    };

    it("nobody but the plan's people is put in a shot, and the cast stays Marco and Linda", async () => {
      const { shots, project } = await third();
      expect(project.world.memory!.cast.map((item) => item.name)).toEqual(["Marco", "Linda"]);
      const words = shots.map((shot) => shot.prompt).join("\n");
      expect(words).not.toMatch(/Medium's shoulder|Close's shoulder/);
      expect(words).toMatch(/Seen over Marco's shoulder: Marco at the frame-left edge/);
      for (const shot of shots) for (const subject of shot.spec?.subjects ?? []) expect(["Marco", "Linda"]).toContain(subject.label);
    });

    it("every shot has a camera, at least one in six moves, and half or fewer of the people-shots are one person alone", async () => {
      const { shots } = await third();
      const moves = (shot: (typeof shots)[number]) => (shot.cameraPresetId && shot.cameraPresetId !== "static") || !/^static$/.test(shot.spec?.camera?.motion ?? "static");
      // A pick, or camera words that name a move no pick has (shot 2 pans right).
      for (const shot of shots) expect(Boolean(shot.cameraPresetId) || moves(shot), shot.title).toBe(true);
      expect(shots[1]!.spec?.camera?.motion).toBe("pan right following Marco's walk");
      expect(shots.filter(moves).length).toBeGreaterThanOrEqual(3);
      const withPeople = shots.filter((shot) => (shot.spec?.subjects ?? []).length > 0);
      expect(withPeople.filter((shot) => shot.spec!.subjects!.length === 1).length).toBeLessThanOrEqual(Math.floor(withPeople.length / 2));
    });

    it("camera words that name a pick choose it, and a shot with no pick and still words is still", async () => {
      const reply = JSON.stringify({ story: "", shots: [
        { prompt: "A boat leaves the quay.", durationSec: 4, cameraPreset: "static", cameraMotion: "push in over 4 seconds", mood: "", lighting: "", cut: "hard", references: [] },
        { prompt: "The quay, empty.", durationSec: 4, cameraPreset: "not-a-pick", cameraMotion: "static", mood: "", lighting: "", cut: "hard", references: [] },
      ] });
      const { shots } = await runPlan("[plan] A boat leaves.", undefined, (prompt) => (prompt.startsWith(REVIEW_OPENING) ? '{"edits":[]}' : reply));
      expect(shots.map((shot) => shot.cameraPresetId)).toEqual(["push-in", "static"]);
    });
  });

  describe("coherence: a plan whose shots said two things", () => {
    const fourth = async () => {
      const { SOAP_BRIEF, SOAP_FOURTH, SOAP_FOURTH_PEOPLE } = await import("@riff/core/testing");
      const plan = JSON.stringify({ story: "", characters: SOAP_FOURTH_PEOPLE, scene: { setting: "empty parking lot", lighting: "overcast", props: "red truck frame-left, yellow truck frame-right", colours: "", camera: "" }, shots: SOAP_FOURTH });
      return runPlan(SOAP_BRIEF, undefined, (prompt) => (prompt.startsWith(REVIEW_OPENING) ? '{"edits":[]}' : plan));
    };

    it("the saved shots pass every invariant: one camera, a cast the words show, a size the words open with", async () => {
      const { shotIncoherence } = await import("@riff/core");
      const { project } = await fourth();
      const people = project.world.memory!.cast.map((item) => ({ name: item.name }));
      expect(shotIncoherence(project.world.shots as import("@riff/core").PlannedShot[], { people })).toEqual([]);
    });

    it("someone the words call off screen is not a subject of the shot, so their picture is not attached", async () => {
      const { shots } = await fourth();
      const who = (n: number) => (shots[n - 1]!.spec?.subjects ?? []).map((subject) => subject.label);
      // "stares camera-left at Miguel offscreen", "Rosa's face fills the frame", "stares camera-right at Rosa offscreen".
      expect(who(5)).toEqual(["Rosa"]);
      expect(who(13)).toEqual(["Rosa"]);
      expect(who(14)).toEqual(["Miguel"]);
      for (const shot of shots) {
        const listener = /Seen over (\w+)'s shoulder/.exec(shot.prompt)?.[1];
        if (listener) { expect((shot.spec?.subjects ?? []).map((subject) => subject.label)).toContain(listener); expect(shot.prompt).not.toMatch(new RegExp(`${listener} offscreen`)); }
      }
      const withPeople = shots.filter((shot) => (shot.spec?.subjects ?? []).length > 0);
      expect(withPeople.filter((shot) => shot.spec!.subjects!.length === 1).length).toBeLessThanOrEqual(Math.floor(withPeople.length / 2));
    });

    it("the pick and the words say one thing about the camera", async () => {
      const { shots } = await fourth();
      expect(shots[4]!.prompt).toContain("camera still");
      expect([shots[4]!.cameraPresetId, shots[4]!.spec?.camera?.motion, shots[4]!.spec?.recipe]).toEqual(["static", "static", undefined]);
      expect(shots[8]!.cameraPresetId).toBe("pan-right");
      for (const shot of shots) if (shot.cameraPresetId && shot.cameraPresetId !== "static") expect(shot.prompt, shot.title).not.toMatch(/camera still/);
    });
  });

  describe("spatial continuity: a plan whose people swapped sides", () => {
    const fifth = async (extra: Record<string, unknown> = {}, review = '{"edits":[]}') => {
      const { SOAP_BRIEF, SOAP_FIFTH, SOAP_FIFTH_PEOPLE, SOAP_SCENES } = await import("@riff/core/testing");
      const plan = JSON.stringify({ story: "", characters: SOAP_FIFTH_PEOPLE, scene: { ...SOAP_SCENES.fifth, lighting: "midday sun", colours: "", camera: "" }, shots: SOAP_FIFTH, ...extra });
      return runPlan(SOAP_BRIEF, undefined, (prompt) => (prompt.startsWith(REVIEW_OPENING) ? review : plan));
    };

    it("the planner is asked for a layout, and the review is told where everyone stands", async () => {
      const { prompts } = await fifth();
      expect(prompts[0]).toContain('"layout":[{"place":"","people":[{"name":"","side":"left","by":""}]');
      expect(prompts[0]).toContain("Everybody keeps their own side of the frame");
      const review = prompts.find((p) => p.startsWith(REVIEW_OPENING))!;
      expect(review).toContain("Where everyone stands: Marco stands frame-left and faces camera-right; Linda stands frame-right and faces camera-left; red taco truck frame-left; yellow taco truck frame-right");
      expect(review).toContain("Marco is frame-right here but stands frame-left in this place");
    });

    it("every saved shot keeps Marco frame-left and Linda frame-right, facing each other", async () => {
      const { shotIncoherence } = await import("@riff/core");
      const { shots, project, result } = await fifth();
      const people = project.world.memory!.cast.map((item) => ({ name: item.name }));
      expect(shotIncoherence(project.world.shots as import("@riff/core").PlannedShot[], { people, scene: project.world.scene })).toEqual([]);
      const words = shots.map((shot) => shot.prompt).join("\n");
      expect(words).not.toMatch(/Marco frame-right|Linda frame-left/);
      expect(shots[3]!.prompt).toMatch(/^Marco frame-left faces camera-right/);
      expect(shots[4]!.prompt).toMatch(/^Linda frame-right faces camera-left/);
      expect(Object.keys(result.directed as object)).toEqual(expect.arrayContaining(["coherent"]));
    });

    it("a layout the planner writes is the one the shots are held to, and one the review writes replaces it", async () => {
      const flipped = [{ place: "", people: [{ name: "Marco", side: "right" }, { name: "Linda", side: "left" }], props: [] }];
      const planned = await fifth({ layout: flipped });
      expect(planned.shots[3]!.prompt).toMatch(/^Marco frame-right faces camera-left/);
      expect(planned.shots[2]!.prompt).toContain("Marco frame-right");
      const reviewed = await fifth({ layout: flipped }, JSON.stringify({ edits: [], layout: [{ place: "", people: [{ name: "Marco", side: "left" }, { name: "Linda", side: "right" }], props: [] }] }));
      expect(reviewed.shots[3]!.prompt).toMatch(/^Marco frame-left faces camera-right/);
    });
  });

  it("a plan picks a staged shot per shot from the recipe list, and the shot keeps it", async () => {
    const reply = JSON.stringify({ story: "", shots: [
      { prompt: "Mia and Sam walk along the quay, talking", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], recipe: "walk-and-talk" },
      { prompt: "The paper boat on the water", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [] },
    ] });
    const { shots, prompts } = await runPlan("[plan] Two friends on a quay.", async () => ({ format: "talking-head" }) as never, reply);
    expect(prompts[0]).toMatch(/recipe, a staged move \(.*walk-and-talk \(/);
    expect(shots[0]!.spec?.recipe).toBe("walk-and-talk");
    expect(shots[1]!.spec?.recipe).toBeUndefined();
  });

  it("a shot keeps its size and beats, ending on how it ends, so the critic can check both", async () => {
    const reply = JSON.stringify({
      story: "",
      shots: [{ prompt: "A woman lifts a cup by a window", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], shotType: "medium-close", beats: ["She lifts the cup", "She looks out"], endState: "She sets the cup down" }],
    });
    const { shots } = await runPlan("[plan] A quiet morning.", undefined, reply);
    expect(shots[0]!.spec?.shotType).toBe("medium-close");
    expect(shots[0]!.spec?.beats).toEqual(["She lifts the cup", "She looks out", "She sets the cup down"]);
  });

  it("spoken lines stay on the shot exactly as written and the shot lasts as long as they take to say", async () => {
    const { shots } = await runPlan("[plan-cast] A phone ad for a cold brew bottle.");
    expect(shots[0]!.spec?.sound?.dialogue?.map(({ who, line }) => ({ who, line }))).toEqual([{ who: "Maya", line: "I have used this every single morning for a month and I am never going back" }]);
    // Every line says how it is said; the words themselves are untouched.
    expect(shots[0]!.spec?.sound?.dialogue?.[0]?.delivery).toBeTruthy();
    // 16 words at about 2.6 a second plus a breath is 7 s, inside the model's 3 to 15 s.
    expect(shots[0]!.durationSec).toBe(7);
    expect(shots[1]!.durationSec).toBe(4);
  });

  it("people already in the short are offered by name so a new plan does not invent them again", async () => {
    const { project, prompts } = await runPlan("[plan-cast] A second ad.", async (s) => {
      const p = await s.repository.saveProject({ id: "prj_known", ownerId: "local", title: "Ad", aspectRatio: "9:16", world: { logline: "", story: "", scene: null, format: null, shots: [], memory: { revision: 1, cast: [{ id: "cast_maya", name: "Maya", kind: "person", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: "green jacket", pin: "named", identityAssets: [] }], look: { photoreal: false, stylePackId: null, lookPresetId: null, notes: "" }, rules: [], scene: null, sceneReferences: [], sceneNotes: {} } }, createdAt: NOW, updatedAt: NOW } as never);
      return { projectId: p.id } as never;
    });
    expect(prompts[0]).toContain("People already in this short (keep their names and looks, do not list them in characters): Maya: green jacket.");
    expect(project.world.memory!.cast.map((item) => item.id)).toEqual(["cast_maya"]);
  });

  it("a format that sells something, or cuts to a track, cannot be planned without it", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const plan = (format: string) => enqueuePlanJob({ ownerId: "local", body: { short: "An ad.", format, groupId: "group_TESTPLAN00000000" }, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 });
    await expect(plan("ugc-ad")).rejects.toThrow("Add a product picture first.");
    await expect(plan("music-video")).rejects.toThrow("Add the track first.");
    await expect(plan("short-story")).resolves.toBeTruthy();
  });

  it("a product attached from the Library is looked at and named too, and a shot whose words skip it does not get it", async () => {
    const reply = JSON.stringify({ story: "", shots: [
      { prompt: "Maya taps through photos on the phone", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Maya", "the light blue smartphone"] },
      { prompt: "Maya fills a water bottle at the sink", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Maya", "the light blue smartphone"] },
    ] });
    const { shots, project, prompts } = await runPlan("[plan] A short phone-shot ad.", async (s) => {
      const bytes = fakeStillBytes(); const key = "assets/local/ast_lib_phone/original.png";
      await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
      await s.repository.saveAsset({ id: "ast_LIBPHONE", ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: NOW });
      await s.repository.saveReference({ id: "ref_phone", ownerId: "local", kind: "character", name: "phione", notes: "", assetIds: ["ast_LIBPHONE"], createdAt: NOW, updatedAt: NOW });
      const product = { id: "cast_product_ref_phone", name: "The product", kind: "product", sourceId: "ref_phone", references: [{ source: { type: "reference", id: "ref_phone" }, role: "object", strength: 1, character: "The product" }], sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [] };
      const p = await s.repository.saveProject({ id: "prj_libphone", ownerId: "local", title: "Ad", aspectRatio: "9:16", world: { logline: "", story: "", scene: null, format: "ugc-ad", shots: [], memory: { revision: 1, cast: [product], look: { photoreal: false, stylePackId: null, lookPresetId: null, notes: "" }, rules: [], scene: null, sceneReferences: [], sceneNotes: {} } }, createdAt: NOW, updatedAt: NOW } as never);
      return { projectId: p.id, format: "ugc-ad" } as never;
    }, reply);
    const plan = prompts.find((text) => text.startsWith(PLANNER_OPENING))!;
    expect(plan).toContain("Product: the light blue smartphone (a light blue phone with three round rear cameras");
    const product = project.world.memory!.cast.find((item) => item.kind === "product")!;
    expect(product.name).toBe("the light blue smartphone");
    expect(shots[0]!.spec?.subjects?.some((row) => row.castId === product.id)).toBe(true);
    // The planner listed the phone on the bottle shot too; its words never show it, so its picture stays off.
    expect(shots[1]!.spec?.subjects?.some((row) => row.castId === product.id)).toBe(false);
  });

  it("the product photo is looked at once and named, the planner is told what it is, and only shots that show it get it", async () => {
    const { shots, project, prompts } = await runPlan("[plan-product] A phone ad.", async (s) => {
      const bytes = fakeStillBytes(); const key = "assets/local/ast_phone/original.png";
      await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
      await s.repository.saveAsset({ id: "ast_PHONE", ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: NOW });
      const product = { id: "cast_product_ast_PHONE", name: "The product", kind: "product", sourceId: "ast_PHONE", references: [{ source: { type: "asset", id: "ast_PHONE" }, role: "object", strength: 1, character: "The product" }], sheetAssetId: "ast_PHONE", viewAssetIds: [], description: "", pin: "always", identityAssets: [] };
      const p = await s.repository.saveProject({ id: "prj_phone", ownerId: "local", title: "Ad", aspectRatio: "9:16", world: { logline: "", story: "", scene: null, format: "ugc-ad", shots: [], memory: { revision: 1, cast: [product], look: { photoreal: false, stylePackId: null, lookPresetId: null, notes: "" }, rules: [], scene: null, sceneReferences: [], sceneNotes: {} } }, createdAt: NOW, updatedAt: NOW } as never);
      return { projectId: p.id, format: "ugc-ad" } as never;
    });
    const plan = prompts.find((text) => text.startsWith(PLANNER_OPENING))!;
    expect(plan).toContain('Product: the light blue smartphone (a light blue phone with three round rear cameras in a vertical row and a flat glass screen Used: held in one hand, tapped and swiped). This is the exact product being sold.');
    expect(plan).not.toMatch(/Cast \(.*The product/);
    const product = project.world.memory!.cast.find((item) => item.kind === "product")!;
    expect([product.name, product.pin]).toEqual(["the light blue smartphone", "named"]);
    expect(shots[0]!.spec?.subjects?.map((row) => row.label).sort()).toEqual(["Maya", "the light blue smartphone"]);
    expect(shots[0]!.spec?.subjects?.some((row) => row.castId === product.id)).toBe(true);
    expect(shots[1]!.spec?.subjects?.some((row) => row.castId === product.id)).toBe(false);
  });

  it("a story's props are looked at together, once, and each is told as a prop; an ad's product is still sold", async () => {
    const things = async (s: ReturnType<typeof openLocal>, format: string, described = false) => {
      const cast = [];
      for (const name of ["Umbrella", "Cello case"]) {
        const id = `ast_${name.toUpperCase().replace(" ", "")}`, key = `assets/local/${id.toLowerCase()}/original.png`, bytes = fakeStillBytes();
        await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
        await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: NOW });
        cast.push({ id: `cast_${id}`, name, kind: "product", sourceId: id, references: [{ source: { type: "asset", id }, role: "object", strength: 1, character: name }], sheetAssetId: id, viewAssetIds: [], description: described ? `the ${name.toLowerCase()} from before` : "", pin: "always", identityAssets: [] });
      }
      const p = await s.repository.saveProject({ id: "prj_props", ownerId: "local", title: "Train", aspectRatio: "9:16", world: { logline: "", story: "", scene: null, format, shots: [], memory: { revision: 1, cast, look: { photoreal: false, stylePackId: null, lookPresetId: null, notes: "" }, rules: [], scene: null, sceneReferences: [], sceneNotes: {} } }, createdAt: NOW, updatedAt: NOW } as never);
      return { projectId: p.id, format } as never;
    };
    const told = (prompts: string[]) => prompts.find((text) => text.startsWith(PLANNER_OPENING))!, looks = (prompts: string[]) => prompts.filter((text) => text.startsWith("Each picture shows one object from the same story"));
    const story = await runPlan("[plan] A woman on a night train.", (s) => things(s, "short-story"));
    expect(looks(story.prompts)).toHaveLength(1);
    for (const name of ["Umbrella", "Cello case"]) expect(told(story.prompts)).toContain(`Prop: ${name}`);
    expect(told(story.prompts)).not.toMatch(/being sold|always the hero/);
    const again = await runPlan("[plan] A woman on a night train.", (s) => things(s, "short-story", true));
    expect(looks(again.prompts)).toHaveLength(0); expect(told(again.prompts)).toContain("Prop: Cello case (the cello case from before).");
    const ad = await runPlan("[plan] An umbrella ad.", (s) => things(s, "ugc-ad", true));
    expect(told(ad.prompts)).toContain("Product: Umbrella (the umbrella from before). This is the exact product being sold."); expect(told(ad.prompts)).not.toContain("Prop: ");
  });

  /** A photo the person brought, kept as an upload of `ownerId`. */
  async function broughtPhoto(s: ReturnType<typeof openLocal>, id: string, ownerId = "local"): Promise<ReferenceUse> {
    const bytes = fakeStillBytes(); const key = `assets/${ownerId}/${id.toLowerCase()}/original.png`;
    await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id, ownerId, kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 64, height: 96, durationSec: null, posterKey: null, createdAt: NOW });
    return { source: { type: "asset", id }, role: "identity", strength: 0.8 };
  }

  it("Photo to life starts its first shot from the brought photo itself, as a picked start picture, so no picture is made for it", async () => {
    const { shots } = await runPlan("[plan] Bring my photo to life.", async (s) => {
      const use = await broughtPhoto(s, "ast_PORTRAIT");
      return { format: "photo-to-life", references: [use], starts: [use] } as never;
    });
    expect(shots.length).toBeGreaterThan(1);
    expect([shots[0]!.startFrom, shots[0]!.startImageAssetId, shots[0]!.cut]).toEqual(["image", "ast_PORTRAIT", "hard"]);
    expect(needsShotPicture(shots[0]!)).toBe(false);
    // Only the first shot starts from it: the others are pictured as usual, from the plan's cast and the first shot's picture.
    expect(shots.slice(1).map((shot) => [shot.startFrom, shot.startImageAssetId])).toEqual(shots.slice(1).map(() => ["blank", null]));
  });

  it("Product demo with one photo keeps it as the product and never as a first frame, even when one is sent", async () => {
    const { shots, project } = await runPlan("[plan] A bottle demo.", async (s) => {
      const use = await broughtPhoto(s, "ast_BOTTLEPIC");
      const product = { id: "cast_product_ast_BOTTLEPIC", name: "The product", kind: "product", sourceId: "ast_BOTTLEPIC", references: [{ ...use, role: "object", strength: 1, character: "The product" }], sheetAssetId: "ast_BOTTLEPIC", viewAssetIds: [], description: "", pin: "named", identityAssets: [] };
      const p = await s.repository.saveProject({ id: "prj_bottle", ownerId: "local", title: "Demo", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: "product-demo", shots: [], memory: { revision: 1, cast: [product], look: { photoreal: false, stylePackId: null, lookPresetId: null, notes: "" }, rules: [], scene: null, sceneReferences: [], sceneNotes: {} } }, createdAt: NOW, updatedAt: NOW } as never);
      // The kind's own setting decides: a product kind's photo is the product, whatever the request says.
      return { projectId: p.id, format: "product-demo", starts: [use] } as never;
    });
    expect(shots.map((shot) => [shot.startFrom, shot.startImageAssetId])).toEqual(shots.map(() => ["blank", null]));
    expect(needsShotPicture(shots[0]!)).toBe(true);
    expect(project.world.memory!.cast.filter((item) => item.kind === "product").map((item) => item.sourceId)).toEqual(["ast_BOTTLEPIC"]);
  });

  it("a start picture is used only when it is the person's own picture", async () => {
    const { shots } = await runPlan("[plan] Bring my photo to life.", async (s) => {
      const use = await broughtPhoto(s, "ast_THEIRS", "someone-else");
      return { format: "photo-to-life", starts: [use] } as never;
    });
    expect([shots[0]!.startFrom, shots[0]!.startImageAssetId]).toEqual(["blank", null]);
  });

  it("a short that moves between places gives each shot its own setting and keeps no single place for all", async () => {
    const { shots, project } = await runPlan("[plan-places] A day in two places.");
    expect(shots.map((shot) => [shot.spec?.setting, shot.spec?.light])).toEqual([["a small sunny kitchen with pastel cupboards", "morning sun"], ["a city rooftop with string lights", "dusk"]]);
    expect(project.world.scene?.setting ?? "").toBe("");
  });

  it("a spoken part longer than the longest clip is split across a continue shot, never over a different picture", async () => {
    const { shots } = await runPlan("[plan-long] A long testimonial.");
    expect(shots.length).toBeGreaterThan(1);
    expect(shots.slice(1).every((shot) => shot.cut === "continue")).toBe(true);
    expect(shots.every((shot) => shot.durationSec <= 15)).toBe(true);
    const said = shots.flatMap((shot) => shot.spec?.sound?.dialogue ?? []).map((row) => row.line).join(" ");
    expect(said).toBe("I tried every cold brew in the shop and none of them tasted like this one. It is smooth, it is not bitter, and it keeps me going through the whole morning. Honestly I buy two boxes every week now and my sister does too.");
  });

  /** A music video's project, with a click every 0.6 s for a track. */
  const clicking = (seconds: number) => async (s: ReturnType<typeof openLocal>) => {
    const dir = mkdtempSync(join(tmpdir(), "riff-track-")); dirs.push(dir);
    const path = join(dir, "track.wav");
    const made = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", `aevalsrc='if(lt(mod(t,0.6),0.02),0.9*sin(2*PI*1000*t),0)':s=22050:d=${seconds}`, path]);
    expect(made.status).toBe(0);
    const bytes = readFileSync(path); const key = "assets/local/ast_track/original.wav";
    await s.getStorage().put(key, (async function* () { yield new Uint8Array(bytes); })(), { contentType: "audio/wav" });
    await s.repository.saveAsset({ id: "ast_TRACK", ownerId: "local", kind: "audio", source: "upload", storageKey: key, contentType: "audio/wav", bytes: bytes.length, width: null, height: null, durationSec: seconds, posterKey: null, createdAt: NOW });
    const p = await s.repository.saveProject({ id: "prj_track", ownerId: "local", title: "Song", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: "music-video", shots: [], sound: { talking: "voice", music: { assetId: "ast_TRACK", volume: 1 }, narratorVoiceId: "" } }, createdAt: NOW, updatedAt: NOW } as never);
    return { projectId: p.id, format: "music-video" } as never;
  };
  const offBeat = (ms: number) => Math.abs(ms - Math.round(ms / 600) * 600);

  it("a music video is cut on its track's beats: shots are made at model lengths and trimmed to a beat", async () => {
    const { shots, prompts } = await runPlan("[over] A dancer on a roof.", clicking(90));
    // The track sets the length, so the planner is not also told to keep under 30 seconds.
    expect(prompts[0]).toContain("The film lasts about 90 seconds, the length of its track: plan enough shots to fill it.");
    expect(prompts[0]).not.toContain("so plan at most");
    expect(shots.some((shot) => shot.trimOutMs !== null)).toBe(true);
    // A continue from a shot trimmed to a beat would start from a frame the cut never shows.
    shots.forEach((shot, i) => { if (i > 0 && shots[i - 1]!.trimOutMs !== null) expect(shot.cut).toBe("hard"); });
    // Every cut lands on a click (one each 0.6 s), within 60 ms.
    let at = 0;
    for (const shot of shots.slice(0, -1)) {
      at += shot.trimOutMs ?? shot.durationSec * 1000;
      expect(offBeat(at), `cut at ${at} ms`).toBeLessThan(60);
      expect(shot.trimOutMs ?? 0).toBeLessThanOrEqual(shot.durationSec * 1000);
    }
  });

  it("the cuts inside a music video's clips land on the beat as the ones between them do", async () => {
    const row = (secs: number[], action: string) => ({ prompt: action, durationSec: Math.round(secs.reduce((a, b) => a + b, 0)), openState: `${action}, in the middle of it`, openPeople: [], cast: [], cut: "hard", angles: secs.map((sec, i) => ({ sec, size: i % 2 ? "close" : "medium", camera: "panning right", action: `${action} ${i + 1}` })) });
    // On a model that takes its cuts to a tenth of a second. One that counts in whole seconds keeps only the cuts between its clips on the beat.
    const onKling = async (s: ReturnType<typeof openLocal>) => { s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "replicate:kwaivgi/kling-v4.5-preview", videoFinal: "replicate:kwaivgi/kling-v4.5-preview" }); return clicking(24)(s); };
    const { shots, prompts } = await runPlan("A dancer on a roof.", onKling, JSON.stringify({ story: "", shots: [row([1.6, 1, 1.9, 1.5], "She spins"), row([1.1, 1.4, 0.8, 2.7], "She stamps"), row([1.7, 1.3, 3], "She leaps"), row([2, 2.2, 1.8], "She falls")] }));
    expect(prompts[0]).toContain("The track leads, and every cut is a hit.");
    let from = 0;
    for (const [i, shot] of shots.entries()) {
      const angles = shot.spec!.angles!, kept = shot.trimOutMs ?? shot.durationSec * 1000;
      expect(shot.spec!.craft).toBe("music-video");
      // What the clip is told and what is saved are one and the same, and fill all of it: the last view runs on past the trim.
      expect(angles.reduce((sum, angle) => sum + angle.sec, 0)).toBeCloseTo(shot.durationSec, 1);
      let at = from;
      for (const angle of angles.slice(0, -1)) { at += angle.sec * 1000; expect(offBeat(at), `shot ${i + 1}, ${at} ms`).toBeLessThan(80); }
      from += kept; if (i < shots.length - 1) expect(offBeat(from), `after shot ${i + 1}`).toBeLessThan(80);
    }
    expect(from).toBeCloseTo(24_000, -2);
  });

  it("music laid under a format is cut to the edit, so its length does not set the plan's", async () => {
    const { prompts } = await runPlan("[plan] A morning routine.", async (s) => {
      await s.repository.saveAsset({ id: "ast_BED", ownerId: "local", kind: "audio", source: "upload", storageKey: "assets/local/ast_bed/original.wav", contentType: "audio/wav", bytes: 10, width: null, height: null, durationSec: 90, posterKey: null, createdAt: NOW });
      const p = await s.repository.saveProject({ id: "prj_bed", ownerId: "local", title: "Routine", aspectRatio: "9:16", world: { logline: "", story: "", scene: null, format: "influencer", shots: [], sound: { talking: "voice", music: { assetId: "ast_BED", volume: 0.8 }, narratorVoiceId: "" } }, createdAt: NOW, updatedAt: NOW } as never);
      return { projectId: p.id, format: "influencer" } as never;
    });
    expect(prompts[0]).not.toContain("Track: 90 seconds");
    // The format's own short length sets the plan, not the bed's 90 seconds.
    expect(prompts[0]).toContain("The film runs 20 to 45 seconds in all. That time is the limit: share it between the takes.");
    expect(prompts[0]).not.toContain("as many shots as the story needs");
    expect(prompts[0]).not.toContain("90 seconds");
  });

  it("for every format, the same brief with no length comes back inside that format's time, however long the planner's answer", async () => {
    const twenty = JSON.stringify({ story: "A day.", shots: Array.from({ length: 20 }, (_v, i) => ({ prompt: `Oksana does thing ${i + 1} in a new place`, durationSec: 13, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: [] })) });
    // A format that needs a product picture or a track cannot be planned here without one: its length is covered by the
    // rule's own test, which walks every format.
    for (const format of PLAN_TEMPLATES.filter((row) => !row.needs.includes("product") && !row.needs.includes("track"))) {
      const { shots, prompts } = await runPlan('A "day in my life" vlog of a houseplant influencer who takes fame very seriously.', async () => ({ format: format.id }) as never, twenty);
      const held = filmLength(format.id, "no length here");
      if (!held) { expect(shots.length, format.id).toBe(20); continue; }
      expect(prompts[0], format.id).toContain(`The film runs ${held.seconds[0]} to ${held.seconds[1]} seconds in all. That time is the limit`);
      // The time is held, and as many of the shots as fit in it are kept: quick shots are a pace, not a fault.
      const total = shots.reduce((sum, shot) => sum + shot.durationSec, 0);
      expect(total, format.id).toBeLessThanOrEqual(held.seconds[1]);
      expect(shots.length, format.id).toBeGreaterThanOrEqual(held.shots[0]);
      // The opening and the ending are the planner's own.
      expect(shots[0]!.prompt).toContain("thing 1 ");
      expect(shots.at(-1)!.prompt).toContain("thing 20 ");
    }
    // A length the brief states is kept: twenty shots asked for, twenty planned.
    const asked = await runPlan("A 20 shot day in the life of a houseplant influencer.", async () => ({ format: "influencer" }) as never, twenty);
    expect(asked.shots).toHaveLength(20);
    // No format and no length: a story takes what it needs, as before.
    const story = await runPlan("A day in the life of a houseplant influencer.", undefined, twenty);
    expect(story.shots).toHaveLength(20);
  }, 120_000);

  it("a plan whose lines run past its format's time asks once for shorter lines, and lands inside it", async () => {
    const long = (n: number) => Array.from({ length: n }, (_v, i) => `word${i}`).join(" ");
    const plan = JSON.stringify({ story: "A day.", shots: [26, 0, 20, 0, 28, 0, 0, 33].map((words, i) => ({ prompt: `Oksana does thing ${i + 1}`, durationSec: 8, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Oksana"], ...(words ? { dialogue: [{ who: "Oksana", line: long(words) }] } : {}) })) });
    let asked = "";
    const reply = (prompt: string) => {
      if (!prompt.includes("Shorten each line")) return plan;
      asked = prompt;
      const rows = [...prompt.matchAll(/^(\d+)\.(\d+) \(Oksana, at most (\d+) words\)/gm)].map((m) => ({ shot: Number(m[1]), line: Number(m[2]), text: long(Number(m[3])) }));
      return JSON.stringify({ lines: rows });
    };
    const { shots } = await runPlan('A "day in my life" vlog of a houseplant influencer who takes fame very seriously.', async () => ({ format: "influencer" }) as never, reply);
    expect(asked).toContain("must run 20 to 45 seconds");
    const total = shots.reduce((sum, shot) => sum + shot.durationSec, 0);
    expect(total).toBeLessThanOrEqual(45);
    // Every spoken shot still has its line, now shorter; the silent shots are untouched in words.
    expect(shots.filter((shot) => shot.spec?.sound?.dialogue?.length)).toHaveLength(4);
    // A plan that already fits makes no extra call.
    asked = "";
    const short = JSON.stringify({ story: "A day.", shots: [6, 0, 6, 0, 6].map((words, i) => ({ prompt: `Oksana does thing ${i + 1}`, durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Oksana"], ...(words ? { dialogue: [{ who: "Oksana", line: long(words) }] } : {}) })) });
    await runPlan("A day in the life of a plant influencer.", async () => ({ format: "influencer" }) as never, (prompt) => { if (prompt.includes("Shorten each line")) asked = prompt; return short; });
    expect(asked).toBe("");
  }, 120_000);

  it("a chosen genre sends only its grammar and is kept on the project; without one the planner picks", async () => {
    const chosen = await runPlan("[plan] A night shift in an empty hospital.", async () => ({ genre: "thriller" }) as never);
    expect(chosen.prompts[0]).toContain("Genre: Thriller or horror: slow push-ins and long holds");
    expect(chosen.prompts[0]).not.toContain("Decide which one kind of story this is");
    expect(chosen.project.world.genre).toBe("thriller");
    const open = await runPlan("[plan] A night shift in an empty hospital.");
    expect(open.prompts[0]).toContain("Decide which one kind of story this is and film it that way throughout.");
    expect(open.project.world.genre).toBeUndefined();
    // A story builds to its biggest moment; only feed formats lead with it.
    expect(open.prompts[0]).not.toContain("Put the biggest moments early");
    expect(open.prompts[0]).toContain("a story builds to its biggest moment near the end");
  });

  it("a format sends its own planner rules", async () => {
    const { prompts } = await runPlan("[plan] A morning routine.", async () => ({ format: "influencer" }) as never);
    expect(prompts[0]).toContain("Format: Influencer. Vertical, walk and talk");
    expect(prompts[0]).toContain("Hook within the first 2 seconds and put the biggest moment early.");
  });

  it("a pasted script keeps its text and timing and the model only fills blanks", async () => {
    const script = "Scene 1 (0:00–0:05)\nA kite lifts off a hill. [plan]\nCAMERA: slow tilt up.\nScene 2 (0:05–0:25)\nThe string snaps.\nEND: The kite drifts out of frame.";
    const { shots, project, prompts } = await runPlan(script);
    expect(prompts[0]).toContain("THE SCRIPT, 2 scenes, each in numbered parts");
    expect(prompts[0]).toContain("Scene 1 (5 seconds in all, room for about 2 angles)\n  [1] A kite lifts off a hill. [plan]");
    expect(prompts[0]).not.toContain("Avatars:");
    expect(shots.map((shot) => shot.prompt)).toEqual(["A kite lifts off a hill. [plan]\nCAMERA: slow tilt up.", "The string snaps. Ends with: The kite drifts out of frame."]);
    expect(shots[0]).toMatchObject({ cut: "hard", mood: "quiet", cameraPresetId: "push-in" });
    expect(project.world.script).toMatchObject({ text: script, scriptSec: 25 });
    expect(shots.map((shot) => shot.durationSec)).toEqual([5, 15]);
    expect(project.world.script!.notes).toEqual({ [shots[1]!.id]: "Script asks 20 s. This model makes up to 15 s. Set to 15 s so it can be made. Carry on, or change the scene yourself." });
  });

  it("an unreadable reply still keeps one shot per scene", async () => {
    const { shots, prompts: all } = await runPlan("1. A bell rings. [json-bad-twice]\n2. Pigeons scatter.\n3. The square is empty.");
    const prompts = all.filter((p) => !p.startsWith(REVIEW_OPENING));
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("Previous output was unreadable.");
    expect(shots.map((shot) => shot.prompt)).toEqual(["A bell rings. [json-bad-twice]", "Pigeons scatter.", "The square is empty."]);
    // Three different pictures with no answer to say otherwise: each scene is its own hard cut, never a chain from the last frame.
    expect(shots.map((shot) => shot.cut)).toEqual(["hard", "hard", "hard"]);
  });

  const NOW = "2026-11-03T00:00:00.000Z";
  async function library(s: ReturnType<typeof openLocal>) {
    for (const [id, name] of [["ref_mara", "Mara"], ["ref_dock", "Dock"], ["ref_other", "Library Only"]] as const) {
      await s.repository.saveReference({ id, ownerId: "local", kind: "character", name, notes: "", assetIds: [], createdAt: NOW, updatedAt: NOW });
    }
    const use = (id: string): ReferenceUse => ({ source: { type: "reference", id }, role: "identity", strength: 1 });
    return { references: [use("ref_mara"), use("ref_dock"), use("ref_missing")] };
  }

  it("plan sends only attached references and the library list is not in the prompt", async () => {
    const { shots, prompts } = await runPlan("1. Mara walks onto the pier. [plan]\n2. Image 2 at night, empty.\n3. Rain on the water.", library);
    expect(prompts[0]).toContain("Mara (from a picture); Dock (from a picture)");
    expect(prompts[0]).not.toContain("Library Only");
    expect(prompts[0]).not.toContain("ref_missing");
    expect(prompts[0]).not.toMatch(/^Avatars:|^References:/m);
    expect(shots.map((shot) => shot.references.map((use) => use.source.id))).toEqual([["ref_mara"], ["ref_dock"], ["ref_mara", "ref_dock"]]);
    // A script's words are the writer's: "Image 2" there means that picture and stays as written.
    expect(shots[1]!.prompt).toMatch(/^Image 2 at night, empty\./);
  });

  it("an attached picture a script cuts to stays on the shot, and one the words call off screen is left off", async () => {
    const { shots } = await runPlan("1. Mara walks onto the pier. [plan]\n2. Hard cut to Image 2, empty, lamps coming on.\n3. Mara turns, Dock offscreen behind her.", library);
    expect(shots.map((shot) => shot.references.map((use) => use.source.id))).toEqual([["ref_mara"], ["ref_dock"], ["ref_mara"]]);
  });

  it("a brief plan with no attachments gives shots no cast", async () => {
    const { shots, prompts } = await runPlan("[plan] A paper boat crosses a rainy city.", async (s) => { await library(s); return {}; });
    expect(prompts[0]).not.toContain("Cast (");
    expect(prompts[0]).not.toContain("Mara");
    expect(shots.every((shot) => shot.references.length === 0)).toBe(true);
  });

  async function sceneAssets(s: ReturnType<typeof openLocal>, ids: Array<{ id: string; stored: boolean }>) {
    for (const { id, stored } of ids) {
      const bytes = fakeStillBytes(); const key = `assets/local/${id.toLowerCase()}/original.png`;
      if (stored) await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
      await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: NOW });
    }
    return ids.map(({ id }): ReferenceUse => ({ source: { type: "asset", id }, role: "scene", strength: 0.8 }));
  }

  it("a scene picture from the Library is a place, described and offered as one, never cast as a person", async () => {
    const { prompts } = await runPlan("[plan] A paper boat crosses a rainy city.", async (s) => {
      await sceneAssets(s, [{ id: "ast_01LIBHARBOUR", stored: true }]);
      await s.repository.saveReference({ id: "ref_harbour", ownerId: "local", kind: "scene", name: "Harbour", notes: "", assetIds: ["ast_01LIBHARBOUR"], createdAt: NOW, updatedAt: NOW } as never);
      return { references: [{ source: { type: "reference", id: "ref_harbour" }, role: "scene", strength: 0.8 }] };
    });
    const plannerPrompt = prompts.find((row) => row.startsWith(PLANNER_OPENING))!;
    expect(plannerPrompt).toContain("Scenes (pictures of the places this short is set in): Harbour: A harbour village at dusk.");
    expect(plannerPrompt).not.toContain("Cast (only these may appear");
  });

  it("scene pictures are described, offered to the planner and set on each shot, with the places they hold", async () => {
    const { shots, project, prompts } = await runPlan("[plan] A paper boat crosses a rainy city.", async (s) => ({ references: await sceneAssets(s, [{ id: "ast_01HARBOUR", stored: true }]) }));
    const plannerPrompt = prompts.find((row) => row.includes("Scenes (pictures of the places"))!;
    expect(plannerPrompt).toContain("Scene 1: A harbour village at dusk.. Places: lighthouse (tall tower on the left); market square (stalls in the centre).");
    expect(project.world.sceneNotes?.ast_01HARBOUR?.places.map((row) => row.name)).toEqual(["lighthouse", "market square"]);
    expect(shots.every((shot) => shot.references.some((use) => use.source.id === "ast_01HARBOUR" && use.role === "scene"))).toBe(true);
    expect(shots.every((shot) => /Setting: Scene 1(: [^\n]+)?\.$/.test(shot.prompt))).toBe(true);
  });

  it("a look at a place that fails is taken once more, whatever kind of film it is for", async () => {
    let looks = 0;
    const { project } = await runPlan("[plan] A paper boat crosses a rainy city.", async (s) => ({ references: await sceneAssets(s, [{ id: "ast_01HARBOUR", stored: true }]) }), undefined, undefined, (role) => {
      if (role === "describe" && (looks += 1) === 1) throw new RiffError("provider_unavailable", "Could not reach the model.", "Try again.");
    });
    expect(looks).toBe(2);
    expect(project.world.sceneNotes?.ast_01HARBOUR?.places.map((row) => row.name)).toEqual(["lighthouse", "market square"]);
  });

  it("a shot that names a place gets it, and a scene that cannot be read is still attached", async () => {
    const script = "1. Wide on the lighthouse at dusk. [plan]\n2. A rope on a barrel.\n3. Rain on a window.";
    const { shots, project } = await runPlan(script, async (s) => ({ references: await sceneAssets(s, [{ id: "ast_01HARBOUR", stored: true }, { id: "ast_missing", stored: false }]) }));
    expect(shots[0]!.prompt).toMatch(/^Wide on the lighthouse at dusk\. \[plan\] Setting: lighthouse \(Scene 1\)(: [^\n]+)?\.$/);
    expect(shots[1]!.prompt).toMatch(/^A rope on a barrel\. Setting: Scene 1(: [^\n]+)?\.$/);
    expect(shots.every((shot) => shot.references.some((use) => use.source.id === "ast_01HARBOUR"))).toBe(true);
    expect(shots.some((shot) => shot.references.some((use) => use.source.id === "ast_missing"))).toBe(false);
    expect(Object.keys(project.world.sceneNotes ?? {})).toEqual(["ast_01HARBOUR"]);
  });

  it("looking at scenes leaves room for the planner within the per-job call cap", async () => {
    const { shots, project, prompts } = await runPlan("[plan] A paper boat crosses a rainy city.", async (s) => {
      s.settings.set("budget", { ...s.settings.getBudget(), perJobCalls: 2 });
      return { references: await sceneAssets(s, [{ id: "ast_01ONE", stored: true }, { id: "ast_01TWO", stored: true }]) };
    });
    expect(shots).toHaveLength(2);
    expect(project.world.sceneNotes).toBeUndefined();
    expect(prompts.filter((row) => row.includes("Scenes (pictures of the places"))).toHaveLength(1);
  });

  it("a markdown script with bold labels plans one shot per scene and the model is not asked to copy the text", async () => {
    const md = "# Scene prompts\n\n## 01 · The meeting\n**00:00–00:04 · Tension**\n\n**OPEN:** A grey harbour.\n\n**CAMERA:** Slow push in.\n\n**END:** They face each other.\n\n## 02 · The turn\n**00:04–00:09 · Speed**\n\n**OPEN:** One walks away.\n\n## 03 · The end\n**00:09–00:12 · Quiet**\n\n**OPEN:** Mist on the water.";
    const { shots, prompts } = await runPlan(md);
    expect(shots).toHaveLength(3);
    expect(shots.map((shot) => shot.durationSec)).toEqual([4, 5, 3]);
    expect(shots[1]!.prompt).toBe("The turn\nSpeed\nOPEN: One walks away.");
    expect(shots[0]!.prompt).toContain("OPEN: A grey harbour.\nCAMERA: Slow push in. Ends with: They face each other.");
    expect(prompts[0]).toContain("Never copy the words: the app puts them in.");
    expect(prompts[0]).toContain("OPEN: A grey harbour.\n");
  });

  describe("a pasted script is shot like a film: a scene is as many shots as it takes", () => {
    const BAKER = `The Loaf. A clay explainer about patience.
INT. KITCHEN - DAY
A clay baker, JUNO, looks into an empty jar. She shakes it. Nothing falls out.
JUNO: Bread is just flour, water, salt and time.

INT. KITCHEN - NIGHT
Juno covers a bowl with a cloth. The dough doubles.
JUNO: Leave it alone.`;
    const answer = JSON.stringify({
      story: "A baker waits.", characters: [{ name: "Juno", look: "woman, 50s, grey bun, floury apron", voice: "warm, dry" }],
      places: [{ name: "Kitchen", setting: "a small tiled kitchen", lighting: "window light" }],
      shots: [
        { from: { scene: 1, parts: [1, 2] }, durationSec: 4, shotType: "wide", cameraPreset: "static", openState: "Juno stands at the counter, the jar before her.", beats: ["Juno looks into the jar"], cast: ["Juno"], location: "Kitchen", cut: "hard", purpose: "She has nothing" },
        { from: { scene: 1, parts: [3, 4] }, durationSec: 4, shotType: "close", cameraPreset: "static", openState: "The jar in Juno's two hands.", beats: ["Juno shakes the jar", "The jar stays empty"], cast: ["Juno"], location: "Kitchen", cut: "hard", purpose: "The joke" },
        { from: { scene: 1, parts: [5] }, visual: "Juno looks up from the jar and speaks.", durationSec: 5, shotType: "medium-close", cameraPreset: "static", beats: ["Juno looks up"], cast: ["Juno"], dialogue: [{ who: "Juno", line: "bread is just flour, water, salt and time", delivery: "flat, then fond of the last word" }], location: "Kitchen", cut: "hard", purpose: "The rule" },
        { from: { scene: 2, parts: [1, 2] }, durationSec: 4, shotType: "medium", cameraPreset: "static", beats: ["Juno lays a cloth over the bowl"], cast: ["Juno"], location: "Kitchen", cut: "hard", purpose: "Leave it" },
        { from: { scene: 2, parts: [3, 4] }, durationSec: 5, shotType: "close", cameraPreset: "static", beats: ["The cloth rises"], cast: ["Juno"], location: "Kitchen", cut: "hard", purpose: "Time works" },
      ],
    });
    const clay = async (s: ReturnType<typeof openLocal>) => {
      const p = await s.repository.saveProject({ id: "prj_clay", ownerId: "local", title: "Loaf", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: "explainer", shots: [], memory: { revision: 1, cast: [], look: { photoreal: false, stylePackId: "clay", lookPresetId: null, notes: "" }, rules: [], scene: null, sceneReferences: [], sceneNotes: {} } }, createdAt: "2026-11-03T00:00:00.000Z", updatedAt: "2026-11-03T00:00:00.000Z" } as never);
      return { projectId: p.id, format: "explainer" } as never;
    };

    it("two scenes become five shots, each with the writer's own words for its part, and the script knows which shots are whose", async () => {
      const { shots, project, prompts } = await runPlan(BAKER, clay, (prompt) => (prompt.startsWith(REVIEW_OPENING) ? '{"edits":[]}' : answer));
      expect(shots).toHaveLength(5);
      const words = shots.map((shot) => shot.prompt.split(/ (?:Opens with|Motion|Ends with|Setting): /)[0]!.trim());
      expect(words[0]).toMatch(/A clay baker, JUNO, looks into an empty jar\.$/);
      expect(words[1]).toBe("She shakes it. Nothing falls out.");
      expect(words[2]).toBe("Juno looks up from the jar and speaks.\nJUNO: Bread is just flour, water, salt and time.");
      expect(words[3]).toMatch(/Juno covers a bowl with a cloth\.$/);
      expect(words[4]).toBe("The dough doubles.\nJUNO: Leave it alone.");
      // Every word of the script is in the film, once.
      for (const line of ["looks into an empty jar", "She shakes it", "Nothing falls out", "Bread is just flour", "covers a bowl", "The dough doubles", "Leave it alone"]) expect(words.filter((row) => row.includes(line)), line).toHaveLength(1);
      expect(Object.values(project.world.script!.madeFrom!)).toEqual([0, 0, 0, 1, 1]);
      expect(Object.keys(project.world.script!.madeFrom!)).toEqual(shots.map((shot) => shot.id));
      // The planner hears the film's title line, its style and its own timing, and is not told footage's limits.
      expect(prompts[0]).toContain("WHAT THE WRITER SAYS ABOUT THE FILM\nThe Loaf. A clay explainer about patience.");
      expect(prompts[0]).toContain("The film is clay stop motion on a tabletop set");
      expect(prompts[0]).toContain("Each angle is a set-up of its own on the table top");
    });

    it("a line with no quotation marks is spoken by the character the plan made, word for word, in her own voice", async () => {
      const { shots, project } = await runPlan(BAKER, clay, (prompt) => (prompt.startsWith(REVIEW_OPENING) ? '{"edits":[]}' : answer));
      const said = shots.map((shot) => shot.spec?.sound?.dialogue ?? []);
      expect(said.map((rows) => rows.map((row) => [row.who, row.line]))).toEqual([[], [], [["Juno", "Bread is just flour, water, salt and time."]], [], [["Juno", "Leave it alone."]]]);
      expect(said[2]![0]!.delivery).toBe("flat, then fond of the last word");
      expect(project.world.memory!.cast.map((item) => item.name)).toEqual(["Juno"]);
      expect(voiceLines(shots, project.world.memory!, "").map((row) => row.shotId)).toEqual([shots[2]!.id, shots[4]!.id]);
    });

    it("a reply that forgets half the script still films all of it", async () => {
      const lazy = JSON.stringify({ shots: [JSON.parse(answer).shots[0], JSON.parse(answer).shots[3]] });
      const { shots } = await runPlan(BAKER, clay, (prompt) => (prompt.startsWith(REVIEW_OPENING) ? '{"edits":[]}' : lazy));
      const all = shots.map((shot) => shot.prompt).join("\n");
      expect(shots).toHaveLength(2);
      for (const line of ["looks into an empty jar", "She shakes it", "Nothing falls out", "Bread is just flour", "covers a bowl", "The dough doubles", "Leave it alone"]) expect(all, line).toContain(line);
    });
  });

  it("a style that moves in small steps keeps a picture as long as it was planned, and paint and live action are cut alike", async () => {
    const reply = JSON.stringify({ story: "", shots: [{ prompt: "Wide shot of a heron standing in the shallows as mist lifts", durationSec: 9, shotType: "wide", cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Heron"], beats: ["The heron lifts one foot"] }, { prompt: "Close shot of the still water", durationSec: 8, shotType: "close", cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Heron"], beats: ["A ring spreads on the water"] }] });
    const styled = (stylePackId: string | null) => runPlan("A heron waits in the cold.", async (s) => {
      const p = await s.repository.saveProject({ id: "prj_heron", ownerId: "local", title: "Heron", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: null, shots: [], memory: { revision: 1, cast: [], look: { photoreal: false, stylePackId, lookPresetId: null, notes: "" }, rules: [], scene: null, sceneReferences: [], sceneNotes: {} } }, createdAt: "2026-11-03T00:00:00.000Z", updatedAt: "2026-11-03T00:00:00.000Z" } as never);
      return { projectId: p.id } as never;
    }, (prompt) => (prompt.startsWith(REVIEW_OPENING) ? '{"edits":[]}' : reply));
    expect((await styled("clay")).shots.map((shot) => shot.durationSec)).toEqual([9, 8]);
    expect((await styled("watercolor")).shots.map((shot) => shot.durationSec)).toEqual([4, 8]);
    // A wide of a place with nobody in it is read in four seconds; a close shot of a thing is held as planned.
    expect((await styled(null)).shots.map((shot) => shot.durationSec)).toEqual([4, 8]);
  });

  it("long text with no markers keeps every paragraph, word for word, and the model only picks where shots start", async () => {
    const paras = ["Dawn on the harbour.", "A fisher unties a boat.", "The boat leaves.", "Gulls follow it.", "Fog closes in. [plan]"];
    const { shots, prompts } = await runPlan(paras.join("\n\n"));
    expect(prompts[0]).toContain("THE TEXT, in 5 numbered parts");
    expect(prompts[0]).toContain("[3] The boat leaves.");
    expect(shots.map((shot) => shot.prompt)).toEqual(paras);
    expect(shots[0]!.cut).toBe("hard");
  });

  it("a shot with an avatar keeps its scene picture and its Setting sentence", async () => {
    const { shots } = await runPlan("[plan] A paper boat crosses a rainy city.", async (s) => {
      await s.repository.saveAvatar({ id: "avt_ada", ownerId: "local", name: "Ada", look: "Cel. woman", stylePackId: "cel", traits: { gender: "woman" }, sourceAssetId: null, locked: true, views: [], createdAt: NOW, updatedAt: NOW } as never);
      const scene = await sceneAssets(s, [{ id: "ast_01HARBOUR", stored: true }]);
      return { references: [{ source: { type: "avatar", id: "avt_ada" }, role: "identity", strength: 1 } as ReferenceUse, ...scene] };
    });
    expect(shots.every((shot) => shot.references.some((use) => use.source.type === "avatar") && shot.references.some((use) => use.source.id === "ast_01HARBOUR"))).toBe(true);
    expect(shots.every((shot) => /Setting: Scene 1(: [^\n]+)?\.$/.test(shot.prompt))).toBe(true);
  });

  describe("routing: the plan is made for the model its shots really go to", () => {
    // A draft model that takes pictures as references only, no start frame; the fallback's lengths are a list from 3 s.
    const NO_START = "fal:alibaba/wan-3.0/reference-to-video";
    const TAKES_START = "fal:fal-ai/kling-video/o3/standard/reference-to-video";
    const shot = (prompt: string, durationSec: number) => ({ prompt, durationSec, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [] });
    const idea = JSON.stringify({ story: "A boat.", shots: [shot("Wide shot of a harbour at dawn as a paper boat leaves the quay", 2), shot("Close shot of the paper boat rocking on a wave", 5)] });
    const onNoStart = async (s: ReturnType<typeof openLocal>) => { s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: NO_START }); s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, planReview: false }); return {}; };

    it("an idea is told, and fitted to, the lengths of the model a pictured shot goes to, and each shot carries its route", async () => {
      const { shots, prompts } = await runPlan("[plan] A paper boat crosses a harbour.", onNoStart, idea);
      // Planned for the Settings model (which lists no lengths) and made on another, the 2 s shot fit no model.
      expect(prompts[0]).toContain("The video model only makes shots of 3, 4, 5,");
      expect(shots[0]!.durationSec).toBe(3);
      expect(shots.every((row) => row.durationSec >= 3)).toBe(true);
      expect(shots[0]!.spec!.route).toMatchObject({ model: TAKES_START, madeSec: 3 });
      expect(shots[0]!.spec!.route!.note).toMatch(/^Goes to .+: .+ does not accept a start frame\.$/);
    });

    it("a script's timing is fitted to the routed model's lengths, with the script's own note saying so", async () => {
      const script = "Scene 1 (0:00–0:02)\nA kite lifts off a hill. [plan]\nScene 2 (0:02–0:08)\nThe string snaps.";
      const { shots, project } = await runPlan(script, onNoStart);
      // Fitted to the Settings model, which lists no lengths, the 2 s scene stayed 2 s and no model could make it.
      expect(shots.map((row) => row.durationSec)).toEqual([3, 6]);
      expect(project.world.script!.notes![shots[0]!.id]).toMatch(/^Script asks 2 s\. This model makes 3, 4, .+ s\. Set to 3 s so it can be made\. Carry on, or change the scene yourself\.$/);
      expect(shots[0]!.spec!.route).toMatchObject({ model: TAKES_START, madeSec: 3 });
    });
  });

  describe("context: what a plan invents belongs to that plan", () => {
    it("marks the place it settled and the people it invented, so a plan from another brief does not inherit them", async () => {
      const reply = JSON.stringify({ story: "Two cooks.", scene: { setting: "An empty car park with two food trucks", lighting: "noon", props: "", colours: "", camera: "" }, characters: [{ name: "Marcus", look: "40s, shaved head, white apron" }],
        shots: [{ prompt: "Wide shot of Marcus standing by a red truck in the car park", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Marcus"] }] });
      const { project } = await runPlan("[plan] Two cooks argue in a car park.", async (s) => { s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, planReview: false }); return {}; }, reply);
      const memory = project.world.memory!;
      expect(memory.sceneBy).toBe("plan");
      expect(memory.cast.find((item) => item.name === "Marcus")).toMatchObject({ by: "plan" });
    });
  });

  describe("improve", () => {
    async function improve(prompt: string, extra: { planner?: boolean; maxChars?: number; shot?: { id: string; film: string[]; facts: string[] } } = {}, setup?: (s: ReturnType<typeof openLocal>) => Promise<string>, reply?: (call: number) => string) {
      const dataDir = tmp();
      const s = openLocal({ dataDir, start: false });
      s.secrets.set("replicate", Buffer.from("fake-token"));
      const roles = picksForTier("medium");
      s.settings.set("modelRoles", roles);
      const pick = resolveRole(roles, "planner");
      const client = createFakeProvider({ kind: "replicate" });
      const prompts: string[] = [];
      const submit = client.submit.bind(client), get = client.getPrediction.bind(client);
      client.submit = (req, signal) => { prompts.push(String((req.input as { prompt?: unknown }).prompt ?? "")); return submit(req, signal); };
      if (reply) client.getPrediction = async (...args) => { const pred = await get(...args); return pred.status === "succeeded" ? { ...pred, output: reply(prompts.length), costUsd: prompts.length / 1000 } : pred; };
      const handler = createPlanHandler(() => ({
        sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository,
        usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, clientFor: () => ({ client, pick }),
      }));
      const own = setup ? await s.repository.getProject(await setup(s)) : null;
      const project = own ?? (await s.repository.listProjects("local", { limit: 1 })).items[0] ?? (await (await import("../../jobs/plan-api.js")).ensurePlannerProject({ ownerId: "local", repository: s.repository }));
      const { enqueueImproveJob } = await import("../../jobs/plan-api.js");
      await enqueueImproveJob({ ownerId: "local", projectId: project.id, groupId: "group_IMPROVE0000000000", prompt, modelId: "kwaivgi/kling-v4.0", ...extra, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 });
      const claimed = await s.jobQueue.claim({ kinds: ["plan"] });
      const ctx = { queue: s.jobQueue, heartbeat: (u?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, u) };
      const result = (await handler(claimed!, ctx, new AbortController().signal)) as unknown as { improve: { prompt: string; changed: boolean; line: string | null }; costMicroUsd: number };
      return { result, prompts, shots: (await s.repository.listShots(project.id)).items, project: (await s.repository.getProject(project.id))! };
    }
    it("a Planner shot is improved in its description only: how it ends and its cast line stay as written", async () => {
      const { result } = await improve("[improve] Maya waves at the door Ends with: She steps out.\nPeople in frame are limited to Maya (at most one person).", { planner: true });
      expect(result.improve.prompt).toBe("Wide shot. [improve] Maya waves at the door Camera: static. Ends with: She steps out.\nPeople in frame are limited to Maya (at most one person).");
    });
    describe("a Planner shot's new words are held to the shot", () => {
      const WORDS = "Tom stands frame-left at the bench, a green glove in his hand, and turns to Rosa frame-right.";
      const KEPT = " Motion: Tom holds out the glove. Ends with: Tom holds the glove out to Rosa.";
      const person = (id: string, name: string, description: string) => ({ id, name, kind: "person" as const, sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description, pin: "named" as const, identityAssets: [] });
      const film = async (s: ReturnType<typeof openLocal>) => {
        const at = "2026-01-01T00:00:00.000Z";
        const memory = { revision: 1, cast: [person("c1", "Tom", "man, red coat"), person("c2", "Rosa", "old woman, grey hair"), person("c3", "Ivo", "boy, 9")], look: { photoreal: true, stylePackId: null, lookPresetId: null, notes: "" }, rules: [], scene: null, sceneReferences: [], sceneNotes: {} };
        const p = await s.repository.saveProject({ id: "prj_glove", ownerId: "local", title: "Glove", aspectRatio: "16:9", world: { logline: "A lost glove finds its owner.", story: "", scene: null, format: "short-story", shots: [], memory }, createdAt: at, updatedAt: at } as never);
        await s.repository.insertShot({ id: "sht_glove", projectId: p.id, index: 0, title: "Shot 1", prompt: `${WORDS}${KEPT}`, durationSec: 4, cameraPresetId: "static", stylePresetId: null, startFrom: "blank", startImageAssetId: null, mood: "", lighting: "", framing: "medium", cut: "hard", references: [], latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: at, updatedAt: at,
          spec: { shotType: "medium", camera: { motion: "static" }, subjects: [{ castId: "c1", label: "Tom", action: "" }, { castId: "c2", label: "Rosa", action: "" }] } } as never);
        return p.id;
      };
      const shot = { id: "sht_glove", film: ["Format: Short story."], facts: ["Size: medium.", "Camera: still."] };
      const better = "In a pool of lamplight Tom stands frame-left at the wet bench, a small green glove in his hand, and turns to Rosa frame-right.";

      it("it is asked as a director is, with the shot's facts, and a good answer is used after one call", async () => {
        const { result, prompts } = await improve(`${WORDS}${KEPT}`, { planner: true, shot }, film, () => JSON.stringify({ prompt: better }));
        expect(prompts).toHaveLength(1);
        expect(prompts[0]!.startsWith(IMPROVE_SHOT_OPENING)).toBe(true);
        expect(prompts[0]).toContain("- Camera: still.");
        expect(prompts[0]!.endsWith(`\n---\n${WORDS}\n---`)).toBe(true);
        expect(result.improve).toEqual({ prompt: `${better}${KEPT}`, changed: true, line: null });
        expect(result.costMicroUsd).toBe(1000);
      });
      it("an answer that brings in somebody else and a second camera is asked for once more, told why, and both calls are counted", async () => {
        const { result, prompts } = await improve(`${WORDS}${KEPT}`, { planner: true, shot }, film, (n) => JSON.stringify({ prompt: n === 1 ? `${better} Ivo watches. The camera pushes in fast.` : better }));
        expect(prompts).toHaveLength(2);
        expect(prompts[1]).toContain("YOUR LAST ANSWER COULD NOT BE USED:\n- Ivo is not in this shot.");
        expect(result.improve).toEqual({ prompt: `${better}${KEPT}`, changed: true, line: null });
        // The first call cost $0.001 and the second $0.002.
        expect(result.costMicroUsd).toBe(3000);
      });
      it("the people a plan made up are held to like the person's own: none joins, and none is dropped", async () => {
        const invented = async (s: ReturnType<typeof openLocal>) => {
          const id = await film(s), p = (await s.repository.getProject(id))!;
          await s.repository.saveProject({ ...p, world: { ...p.world, memory: { ...p.world.memory!, cast: p.world.memory!.cast.map((item) => ({ ...item, by: "plan" as const })) } } });
          return id;
        };
        const answers = [`${better} Ivo watches.`, better.replace("turns to Rosa frame-right", "turns away")];
        const { result, prompts } = await improve(`${WORDS}${KEPT}`, { planner: true, shot }, invented, (n) => JSON.stringify({ prompt: answers[n - 1] }));
        expect(prompts[1]).toContain("- Ivo is not in this shot.");
        expect(result.improve).toEqual({ prompt: `${WORDS}${KEPT}`, changed: false, line: "Improve didn't finish. Your prompt is unchanged." });
      });
      it("a second answer that is no better leaves the shot as it is, and says so", async () => {
        const { result, prompts } = await improve(`${WORDS}${KEPT}`, { planner: true, shot }, film, () => JSON.stringify({ prompt: `${better} Ivo watches.` }));
        expect(prompts).toHaveLength(2);
        expect(result.improve).toEqual({ prompt: `${WORDS}${KEPT}`, changed: false, line: "Improve didn't finish. Your prompt is unchanged." });
      });
    });
    it("returns an improved prompt, writes no shots", async () => {
      const { result, shots } = await improve("[improve] A fox runs.");
      expect(result.improve).toMatchObject({ changed: true, line: null });
      expect(result.improve.prompt).toContain("Wide shot.");
      expect(shots).toHaveLength(0);
    });
    it("never pays to look at the project's product photo: only a plan reads that note", async () => {
      const { result, project } = await improve("[improve] A phone on a desk.", {}, async (s) => {
        const bytes = fakeStillBytes(); const key = "assets/local/ast_phone_improve/original.png";
        await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
        await s.repository.saveAsset({ id: "ast_PHONEIMP", ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: NOW });
        const product = { id: "cast_product_ast_PHONEIMP", name: "The product", kind: "product", sourceId: "ast_PHONEIMP", references: [{ source: { type: "asset", id: "ast_PHONEIMP" }, role: "object", strength: 1, character: "The product" }], sheetAssetId: "ast_PHONEIMP", viewAssetIds: [], description: "", pin: "always", identityAssets: [] };
        const p = await s.repository.saveProject({ id: "prj_phoneimp", ownerId: "local", title: "Ad", aspectRatio: "9:16", world: { logline: "", story: "", scene: null, format: "ugc-ad", shots: [], memory: { revision: 1, cast: [product], look: { photoreal: false, stylePackId: null, lookPresetId: null, notes: "" }, rules: [], scene: null, sceneReferences: [], sceneNotes: {} } }, createdAt: NOW, updatedAt: NOW } as never);
        return p.id;
      });
      expect(result.improve.changed).toBe(true);
      const product = project.world.memory!.cast.find((item) => item.kind === "product")!;
      expect([product.name, product.description, product.pin]).toEqual(["The product", "", "always"]);
    });
    it("returns the original when there is nothing to add", async () => {
      const { result } = await improve("[improve-same] A fox runs.");
      expect(result.improve).toEqual({ prompt: "[improve-same] A fox runs.", changed: false, line: null });
    });
    it("keeps the original and says so when the model answers with something unreadable", async () => {
      const { result } = await improve("[json-bad-twice] A fox runs.");
      expect(result.improve).toEqual({ prompt: "[json-bad-twice] A fox runs.", changed: false, line: "Improve didn't finish. Your prompt is unchanged." });
    });
  });

  describe("action over time: a pasted heist script, replanned", () => {
    const HEIST = `Tidebreak. A high-intensity heist told as a cel-shaded 2D action animation, played straight.
1. Storm sea, night. A sky-fortress hangs over black waves, searchlights sweeping. Three figures drop onto its hull from an airship: Volt lands first and cracks the plating, Grim rolls out of the landing, Marella lands lightly, crests flaring. MARELLA: "Ninety seconds before the tide turns. Don't be late."
2. Vault corridor, a grid of red lasers. Marella flips through the beams in slow motion; Grim slices a gap with the plasma blade, sparks. GRIM: "Volt. The door is yours."
3. Corridor. Four guard drones swarm in. Volt's shoulder cannon fires and a drone explodes into the lens; Grim cuts one in two mid-air; Marella kicks a third into the wall. Fast cuts, speed lines. VOLT: "Calculating. No. Smashing."
4. The vault. Volt punches the door off its hinges. Inside, the Abyss Pearl glows blue on a pedestal. Marella lifts it and the room floods with light. MARELLA: "Got it. Everyone out."
5. Fortress, alarms. A huge guard mech drops from the ceiling and swings. Grim vaults its arm, Marella slides under it, Volt catches the next blow with both hands, sparks and screaming metal.
6. The hull at dawn. The fortress explodes behind them. The three leap from the hull as the airship swoops in; Marella dives off the edge toward the sea, the Pearl in her hand, a wide shot over the water.
About 30 seconds, 6 shots.`;
    // What a planner told to list beats and an opening returns for these scenes; the lengths are the 4 s it gave.
    const BEATS = [
      ["Volt lands first and cracks the plating", "Grim rolls out of the landing", "Marella lands lightly, crests flaring"],
      ["Marella flips through the beams in slow motion", "Grim slices a gap with the plasma blade"],
      ["Volt's shoulder cannon fires and a drone explodes into the lens", "Grim cuts one drone in two mid-air", "Marella kicks a third into the wall"],
      ["Volt punches the door off its hinges", "Marella steps in and lifts the Pearl", "The room floods with light"],
      ["A guard mech drops from the ceiling and swings", "Grim vaults its arm", "Marella slides under it", "Volt catches the next blow with both hands"],
      ["The fortress explodes behind them", "The three leap from the hull", "Marella dives toward the sea with the Pearl"],
    ];
    const OPENS = ["The empty fortress hull at night, an airship low overhead with three figures at its hatch", "The corridor's laser grid unbroken, the three at its near end", "The red corridor, the three in a line, four drones entering at the far end", "The shut vault door, Volt squared up to it, Marella a step behind", "The fortress hall under alarm lights, the three looking up as a mech falls from the ceiling", "The hull at dawn, the three running toward its edge, the fortress intact behind them"];
    const reply = (prompt: string) => prompt.startsWith(REVIEW_OPENING) ? JSON.stringify({ edits: [] }) : JSON.stringify({ shots: BEATS.map((beats, i) => ({ prompt: String(i + 1), durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], motion: "Everything happens.", beats, openState: OPENS[i], endState: "They move on" })) });

    it("each scene opens on its first moment, plays its beats in order, lasts as long as they need, and the closing note is nobody's words", async () => {
      const { shots, prompts, result } = await runPlan(HEIST, asThriller, reply);
      expect(shots).toHaveLength(6);
      // The planner was asked for angles and an opening, and this one answered with single views, as a planner may: they are made as they came.
      expect(prompts[0]).toMatch(/- angles: the scene, in order, about one for every 3\.2 seconds/);
      expect(prompts[0]).toMatch(/- openState[^:]*: the first frame, caught in the middle of what the first angle begins with/);
      // It hears what the writer says about the whole film, above the scenes and below them.
      expect(prompts[0]).toContain("WHAT THE WRITER SAYS ABOUT THE FILM\nTidebreak. A high-intensity heist told as a cel-shaded 2D action animation, played straight.\nAbout 30 seconds, 6 shots.");
      for (const [i, shot] of shots.entries()) {
        // The person's scene is kept word for word.
        expect(shot.prompt.startsWith(HEIST.split("\n")[i + 1]!.replace(/^\d\.\s/, ""))).toBe(true);
        expect(shot.prompt).toContain(`Opens with: ${OPENS[i]}.`);
        expect(shot.prompt).toContain(`Motion: First, ${joined(BEATS[i]![0]!)}.`);
        expect(shot.prompt).toContain(`Finally, ${joined(BEATS[i]!.at(-1)!)}.`);
        expect(shot.prompt).not.toContain("Everything happens");
        expect(shot.prompt).not.toMatch(/About 30 seconds|6 shots/);
        // No shot has less time than its beats need: none of the six is the 4 s it had.
        expect(shot.durationSec).toBeGreaterThanOrEqual(beatSeconds(BEATS[i]));
        // Its picture is drawn from the opening only.
        const picture = stillWords(shot.prompt);
        expect(picture.startsWith(`${OPENS[i]}.`)).toBe(true);
        for (const beat of BEATS[i]!) expect(picture).not.toContain(beat);
      }
      expect(shots.map((shot) => shot.durationSec)).toEqual([5, 4, 5, 5, 6, 5]);
      // 30 s for "About 30 seconds", against the 24 s the planner gave.
      expect(shots.reduce((sum, shot) => sum + shot.durationSec, 0)).toBe(30);
      expect(String((result as { note?: string }).note ?? "")).not.toMatch(/longer than/);
    });
  });

  describe("a pasted script's lines are heard to the end", () => {
    const LOAF = `INT. BAKERY - MORNING (5s)
Mara opens the flour bin, then lifts it and tips it over the bowl. Nothing comes out.
NARRATOR: This morning, Mara ran out of flour.

INT. BAKERY, BY THE OVEN - MORNING (6s)
Mara lifts a loaf out of the oven, as hard as a brick, and raps on it. It sounds like wood.
MARA: I baked it the whole long night.`;
    const shot = (scene: number, parts: number[], beats: string[], durationSec: number) => ({ from: { scene, parts }, durationSec, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], beats, cast: ["Mara"], endState: "Mara stands still" });
    const made = async (shots: unknown[], script = LOAF) => { const out = await runPlan(script, undefined, (prompt) => prompt.startsWith(REVIEW_OPENING) ? JSON.stringify({ edits: [] }) : JSON.stringify({ shots })); return { seconds: out.shots.map((row) => row.durationSec), notes: out.shots.map((row) => out.project.world.script?.notes?.[row.id] ?? ""), lines: out.shots.map((row) => row.spec?.sound?.dialogue?.map((said) => said.line) ?? []) }; };
    const first = shot(1, [1, 2, 3], ["Mara tips the bin", "Mara looks into it"], 5);
    it("a line said after the action gets its own time, a narrator's runs over the picture, and the scene says why it is longer", async () => {
      const out = await made([first, shot(2, [1, 2, 3], ["Mara lifts out the loaf", "Mara raps on it"], 5)], LOAF.replace("(6s)", "(5s)"));
      // Two actions and seven words do not fit in five seconds; the narrator's seven words do, over the first scene's actions.
      expect(out.seconds).toEqual([5, 6]);
      expect(out.notes).toEqual(["", "Script asks 5 s. Its lines need 6 s to be heard to the end, so it is set to 6 s. Carry on, or change the scene yourself."]);
      expect(out.lines).toEqual([["This morning, Mara ran out of flour."], ["I baked it the whole long night."]]);
    });
    it("a scene split in two gives the shot that speaks what it needs", async () => {
      const out = await made([first, shot(2, [1], ["Mara lifts out the loaf"], 3), shot(2, [2, 3], ["Mara raps on it"], 3)]);
      expect(out.seconds).toEqual([5, 3, 5]);
      expect(out.notes[1]).toBe("Script asks 6 s for this scene. Its 2 shots make 8 s, so every line is heard to its end.");
    });
  });

  describe("a pasted heist script on a model with room", () => {
    const HEIST = `Tidebreak. A high-intensity heist told as a cel-shaded 2D action animation, played straight.
1. Storm sea, night. A sky-fortress hangs over black waves, searchlights sweeping. Three figures drop onto its hull from an airship: Volt lands first and cracks the plating, Grim rolls out of the landing, Marella lands lightly, crests flaring. MARELLA: "Ninety seconds before the tide turns. Don't be late."
2. Vault corridor, a grid of red lasers. Marella flips through the beams in slow motion; Grim slices a gap with the plasma blade, sparks. GRIM: "Volt. The door is yours."
3. Corridor. Four guard drones swarm in. Volt's shoulder cannon fires and a drone explodes into the lens; Grim cuts one in two mid-air; Marella kicks a third into the wall. Fast cuts, speed lines. VOLT: "Calculating. No. Smashing."
4. The vault. Volt punches the door off its hinges. Inside, the Abyss Pearl glows blue on a pedestal. Marella lifts it and the room floods with light. MARELLA: "Got it. Everyone out."
5. Fortress, alarms. A huge guard mech drops from the ceiling and swings. Grim vaults its arm, Marella slides under it, Volt catches the next blow with both hands, sparks and screaming metal.
6. The hull at dawn. The fortress explodes behind them. The three leap from the hull as the airship swoops in; Marella dives off the edge toward the sea, the Pearl in her hand, a wide shot over the water.
About 30 seconds, 6 shots.`;
    // Lines as a planner wrote them, whole: each is longer than the 120 characters a script's fields once had.
    const BLOCKING = [
      "Three figures drop from airship above onto the fortress hull, landing in sequence left to right",
      "Marella flips through the laser grid from left, Grim slices a gap from right sending sparks across the frame",
      "Four drones swarm in from above, Volt fires left, Grim cuts centre, Marella kicks right, speed lines fill the frame",
      "Volt punches the vault door off its hinges frame-left, Marella walks to the pedestal frame-right and lifts the Pearl, light floods the room",
      "Huge guard mech drops from ceiling centre, Grim vaults its arm left, Marella slides under it left-to-right, Volt catches the blow frame-right",
      "Fortress explodes behind, all three run left-to-right along the hull edge and leap off, Marella dives last holding the Pearl out ahead of her",
    ];
    const ENDS = [
      "All three stand on the cracked hull, Marella frame-right with crests glowing, searchlights sweeping behind them",
      "Marella has cleared the beams in a crouch, Grim stands frame-right holding the blade with sparks falling around the severed emitters",
      "Drone debris scattered on the floor, Volt standing left with cannon smoking, Grim landed centre, Marella in follow-through frame-right",
      "Marella holds the glowing Pearl at chest height, the entire vault washed in bright blue-white light, Volt silhouetted in the doorway",
      "Volt holds the mech's fist locked in both hands, sparks and screaming metal, Grim and Marella clear on either side",
      "Wide shot over dawn sea, fortress crumbling in fire behind, Marella mid-dive toward the water with the glowing Pearl, airship banking in above",
    ];
    const BEATS = [
      ["Volt drops from the airship and lands heavy on the hull, cracking the plating", "Grim drops and rolls out of the landing into a crouch", "Marella lands lightly, crests flaring bright"],
      ["Marella flips through the red laser beams in slow motion", "Grim swings the plasma blade and slices a gap in the grid, sparks flying"],
      ["Four guard drones swarm in from above", "Volt's shoulder cannon fires and a drone explodes into the lens", "Grim cuts a drone in two mid-air with the plasma blade", "Marella kicks a third drone into the wall"],
      ["Volt punches the vault door off its hinges", "The Abyss Pearl is revealed glowing blue on its pedestal", "Marella steps forward and lifts the Pearl from the pedestal", "The room floods with bright light from the Pearl"],
      ["A huge guard mech drops from the ceiling", "The mech swings its arm at the team", "Grim vaults over the mech's arm", "Marella slides under the mech"],
      ["The fortress explodes in a fireball behind the three", "Volt and Grim sprint along the hull and leap off toward the airship", "Marella dives off the hull edge toward the sea, Pearl glowing in her hand", "The airship swoops in over the golden water"],
    ];
    const OPENS = ["Storm sea at night, the sky-fortress hangs over black waves with searchlights sweeping, an airship hovers above, hull empty of figures", "Narrow corridor, red laser grid fills the frame, Marella stands at the far left edge poised to move, Grim stands frame-right with plasma blade drawn", "Wide corridor, emergency lights, Volt stands frame-left with shoulder cannon raised, Grim centre with blade ready, Marella frame-right in fighting stance", "Circular vault, heavy sealed door intact, Volt stands frame-left with fist drawn back, Marella behind Volt", "Large fortress bay, red alarm lights spinning, ceiling hatch closed, Grim stands frame-left, Marella centre, Volt frame-right, all looking up", "Hull exterior at dawn, golden sky over the sea, the fortress intact behind, Volt and Grim stand frame-left at the hull edge, Marella frame-right"];
    const PLACES = [{ name: "Fortress hull", setting: "the outer hull of a sky-fortress above a storm sea", lighting: "searchlights" }, { name: "Vault corridor", setting: "a narrow steel corridor inside the fortress", lighting: "red emergency light" }, { name: "The vault", setting: "a circular vault with one pedestal", lighting: "cool blue glow" }, { name: "Fortress bay", setting: "a large hangar bay inside the fortress", lighting: "spinning red alarm lights" }];
    const AT = ["Fortress hull", "Vault corridor", "Vault corridor", "The vault", "Fortress bay", "Fortress hull"];
    const reply = (prompt: string) => prompt.startsWith(REVIEW_OPENING) ? JSON.stringify({ edits: [] }) : JSON.stringify({ places: PLACES, shots: BEATS.map((beats, i) => ({ prompt: String(i + 1), durationSec: 6, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], motion: "Everything happens.", beats, openState: OPENS[i], blocking: BLOCKING[i], endState: ENDS[i], location: AT[i] })) });

    it("no line ends inside a word, each scene knows its place, and each spoken line keeps its speaker", async () => {
      const { shots, prompts } = await runPlan(HEIST, asThriller, reply);
      expect(shots).toHaveLength(6);
      // The planner is told the sizes this model leaves a script's fields, not the smallest ones, and to name each scene's place.
      const size = Number(/openState \(under (\d+) characters\)/.exec(prompts[0]!)?.[1] ?? Infinity);
      expect(size).toBeGreaterThan(120);
      expect(prompts[0]).toContain("- places: each distinct place the script is set in, once, even when it never moves");
      for (const [i, shot] of shots.entries()) {
        // The person's scene is kept word for word.
        expect(shot.prompt.startsWith(HEIST.split("\n")[i + 1]!.replace(/^\d\.\s/, ""))).toBe(true);
        // Every direction line is the planner's line, whole, or that line cut where a clause or a word ends.
        for (const [label, written] of [["Blocking", BLOCKING[i]!], ["Ends with", ENDS[i]!], ["Opens with", OPENS[i]!]] as const) {
          const kept = new RegExp(`${label}: ([^\\n]*?)\\.(?: (?:Motion|Blocking|Ends with):|\\n|$)`).exec(shot.prompt)![1]!;
          expect(written.startsWith(kept)).toBe(true);
          expect(written.slice(kept.length, kept.length + 1)).toMatch(/^$|[\s,;.]/);
        }
        // The beats in order are the motion, with room for all of them.
        expect(shot.prompt).toContain(`Motion: First, ${joined(BEATS[i]![0]!)}.`);
        expect(shot.prompt).toContain(`Finally, ${joined(BEATS[i]!.at(-1)!)}.`);
        expect(shot.prompt).not.toMatch(/holding the P\.|Pearl gl\.|, ai\.|, li\./);
        expect(shot.spec?.setting ?? "").toContain(PLACES.find((row) => row.name === AT[i])!.setting);
      }
      // Only shots of one place read as one place: the two corridor shots, and the hull at the start and the end.
      const where = shots.map((shot) => shot.spec?.setting);
      expect(where[1]).toBe(where[2]);
      expect(where[0]).toBe(where[5]);
      expect(new Set(where).size).toBe(4);
      expect(shots.flatMap((shot) => shot.spec?.sound?.dialogue ?? []).map((row) => row.who.toLowerCase())).toEqual(["marella", "grim", "volt", "marella"]);
    });

    it("an idea's own objects are asked for and keep one look, and nobody in the cast is one of them", async () => {
      const plan = JSON.stringify({
        story: "A keeper takes her light back.",
        characters: [{ name: "Elena", look: "woman, 50s, navy coat, rust-red scarf", voice: "low" }, { name: "Sky Whale", look: "creature, an immense floating whale, deep blue", voice: "" }],
        things: [{ name: "sail-wing", look: "a folding glider of rust-red canvas on black iron ribs, as wide as a room" }, { name: "lantern", look: "a brass storm lantern with a round glass" }, { name: "Sky Whale", look: "a whale" }, { name: "scarf", look: "a red scarf" }],
        shots: [
          { prompt: "Elena pulls the folded sail-wing from the rail.", durationSec: 4, cameraPreset: "static", cast: ["Elena"], openState: "Elena stands at the rail beside the sail-wing.", beats: ["Elena pulls the sail-wing free"], endState: "Elena holds the sail-wing open." },
          { prompt: "Elena snaps the lantern shut in front of the Sky Whale.", durationSec: 4, cameraPreset: "static", cast: ["Elena", "Sky Whale"], openState: "Elena holds the open lantern.", beats: ["Elena snaps the lantern shut"], endState: "The lantern glows." },
        ],
      });
      const { project, prompts } = await runPlan("A sky whale steals a lighthouse's light and the keeper goes after it.", undefined, plan);
      expect(prompts[0]).toContain('"things":[{"name":"","look":""}]');
      expect(prompts[0]).toContain("that is seen in more than one shot");
      expect((project.world.memory?.props ?? []).map((row) => [row.name, row.by])).toEqual([["sail-wing", "plan"], ["lantern", "plan"]]);
    });

    it("with the cast attached: who is in each first frame, two people kept off one spot, and the film's things keep one look", async () => {
      // Shot 5's opening as a planner wrote it: Grim and Marella both at frame-left.
      // Shot 1's opening as a planner wrote it: nobody listed for the first frame, three figures in its words.
      const opens = OPENS.map((row, i) => (i === 4 ? "Large fortress bay, red alarm lights spinning, ceiling hatch closed, Grim stands frame-left, Marella frame-left, Volt frame-right, all looking up" : i === 0 ? "Storm hull at night, black waves far below, searchlights sweeping from turrets. The sky-fortress hull stretches wide. The airship hovers above, three small figures visible at its open bay" : row));
      // As a planner listed them: two are things a cast member carries.
      const THINGS = [{ name: "sky-fortress", look: "a vast armoured fortress of dark steel held in the air by four engine pods, high above the sea" }, { name: "airship", look: "a long grey cargo airship with one gondola and no guns" }, { name: "mech", look: "a guard machine three times Volt's height, rust-red, four arms, one white eye" }, { name: "Volt", look: "a robot" }, { name: "Shoulder cannon", look: "Compact rotating barrel mounted on Volt's right shoulder" }, { name: "Plasma blade", look: "Short one-handed sword with a bright white-hot edge" }];
      // The review answers with an edit for every shot, and the planner lists only three of the four
      // places: the bay is named on its shot alone.
      const replyWithCast = (prompt: string) => prompt.startsWith(REVIEW_OPENING) ? JSON.stringify({ edits: BEATS.map((_row, i) => ({ shot: i + 1, purpose: `Why shot ${i + 1} is here` })) }) : JSON.stringify({ places: PLACES.slice(0, 3), things: THINGS, shots: BEATS.map((beats, i) => ({ prompt: String(i + 1), durationSec: 6, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], motion: "Everything happens.", beats: i === 0 ? [beats[0], "Grim rolls out of her landing into a crouch", beats[2]] : beats, openState: opens[i], ...(i === 0 ? { openPeople: [] } : {}), blocking: BLOCKING[i], endState: ENDS[i], location: AT[i] })) });
      const { shots, project, prompts } = await runPlan(HEIST, async (s) => {
        const names = ["Marella", "Grim", "Volt"];
        const use = (name: string) => ({ source: { type: "avatar", id: `avt_${name.toLowerCase()}` }, role: "identity", strength: 1, character: name }) as ReferenceUse;
        for (const name of names) await s.repository.saveAvatar({ id: `avt_${name.toLowerCase()}`, ownerId: "local", name, look: "Cel.", stylePackId: "cel", traits: {}, sourceAssetId: null, locked: true, views: [], createdAt: NOW, updatedAt: NOW } as never);
        // The project's cast card, as the Planner keeps it once avatars are attached.
        // The cast card's own words.
        const card: Record<string, { description: string; wardrobe: string }> = { Marella: { description: "Atlantean fishwoman: teal scaled skin, fin-crests at the forearms and a flowing dorsal crest, gills at the neck.", wardrobe: "A sleek form-fitting teal-and-silver armour suit" }, Grim: { description: "Anthropomorphic dog-man: lean, grey fur, a torn left ear.", wardrobe: "A long dark coat, flight goggles, a plasma blade on the forearm" }, Volt: { description: "Towering matte-black combat robot: one amber visor slit, a shoulder cannon, scuffed plating.", wardrobe: "Scuffed matte-black armour plating" } };
        const cast = names.map((name) => ({ id: `cast_avt_${name.toLowerCase()}`, name, kind: "person", sourceId: `avt_${name.toLowerCase()}`, references: [use(name)], sheetAssetId: null, viewAssetIds: [], ...card[name]!, pin: "named", identityAssets: [] }));
        const p = await s.repository.saveProject({ id: "prj_tidebreak", ownerId: "local", title: "Tidebreak", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: "short-story", shots: [], defaults: { references: names.map(use), stylePresetId: "cel" }, memory: { revision: 1, cast, look: { photoreal: false, stylePackId: "cel", lookPresetId: null, notes: "" }, rules: [], scene: null, sceneReferences: [], sceneNotes: {} } }, createdAt: NOW, updatedAt: NOW } as never);
        return { projectId: p.id, references: names.map(use), ...await asThriller() } as never;
      }, replyWithCast);
      expect(prompts[0]).toContain("- openPeople: the names of everyone in the shot.");
      expect(prompts[0]).toContain('"things":[{"name":"","look":""}]');
      const entering = shots.map((shot) => (shot.spec?.subjects ?? []).filter((row) => row.enters).map((row) => row.label).sort());
      const listed = shots.map((shot) => (shot.spec?.subjects ?? []).map((row) => row.label).sort());
      // Shot 1: the hull is empty, all three drop in. The rest open with everyone they list.
      expect(listed[0]).toEqual(["Grim", "Marella", "Volt"]);
      expect(entering).toEqual([["Grim", "Marella", "Volt"], [], [], [], [], []]);
      // Shot 2: Volt is only spoken to ("Volt. The door is yours."), so he is not in it, he does not walk into it, and his picture stays out.
      expect(listed[1]).toEqual(["Grim", "Marella"]);
      expect(shots[1]!.references.filter((use) => use.source.type === "avatar").map((use) => use.source.id).sort()).toEqual(["avt_grim", "avt_marella"]);
      // The clip is still sent everyone the shot lists: its picture is what holds only the first frame.
      expect(shots[0]!.references.filter((use) => use.source.type === "avatar")).toHaveLength(3);
      expect(shots[4]!.prompt).toContain("Volt frame-right, all looking up, Grim nearer to us and Marella further back, with clear space between them.");
      // An opening the plan lists nobody for shows nobody, in the picture's words and the clip's.
      expect(shots[0]!.prompt).toContain("Opens with: Storm hull at night, black waves far below, searchlights sweeping from turrets. The sky-fortress hull stretches wide. The airship hovers above. Motion:");
      expect(shots[0]!.prompt).not.toContain("three small figures");
      // "Grim rolls out of her landing" is the planner's slip.
      expect(shots[0]!.prompt).toContain("Then, Grim rolls out of his landing into a crouch.");
      for (const i of [0, 1, 2, 3]) expect(shots[i]!.prompt).not.toMatch(/side by side|nearer to us/);
      // The speakers are the cast's own names now.
      expect(shots.flatMap((shot) => shot.spec?.sound?.dialogue ?? []).map((row) => row.who)).toEqual(["Marella", "Grim", "Volt", "Marella"]);
      // The things the scenes share are kept once, with one look; a cast member is never one of them.
      expect((project.world.memory?.props ?? []).map((row) => [row.name, row.by])).toEqual([["sky-fortress", "plan"], ["airship", "plan"], ["mech", "plan"]]);
      // Every scene still knows its place after the review's edits; a place the planner named on a shot but did not list is kept by its name.
      const where = shots.map((shot) => shot.spec?.setting ?? "");
      expect(where.every(Boolean)).toBe(true);
      expect(where[1]).toBe(where[2]);
      expect(where[4]).toBe("Fortress bay");
      expect(shots.map((shot) => shot.spec?.purpose)).toEqual(BEATS.map((_row, i) => `Why shot ${i + 1} is here`));
      expect(prompts[0]).toContain("a short name, one phrase a camera can see, and its light");
    });
  });

  describe("tailor", () => {
    async function tailor(prompt: string, maxChars: number) {
      const dataDir = tmp();
      const s = openLocal({ dataDir, start: false });
      s.secrets.set("replicate", Buffer.from("fake-token"));
      const roles = picksForTier("medium");
      s.settings.set("modelRoles", roles);
      const pick = resolveRole(roles, "planner");
      const base = createFakeProvider({ kind: "replicate" });
      const asked: string[] = [];
      const client = { ...base, submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => { asked.push(JSON.stringify(body.input)); return base.submit(body, signal); } };
      const handler = createPlanHandler(() => ({
        sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository,
        usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, clientFor: () => ({ client, pick }),
      }));
      const { ensurePlannerProject, enqueueTailorJob } = await import("../../jobs/plan-api.js");
      const project = await ensurePlannerProject({ ownerId: "local", repository: s.repository });
      await enqueueTailorJob({ ownerId: "local", projectId: project.id, groupId: "group_TAILOR00000000000", prompt, tailor: { riffWords: "Replace only mapped subjects from their stills.", maxChars, castNames: ["Ada", "Bo"] }, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 });
      const claimed = await s.jobQueue.claim({ kinds: ["plan"] });
      const ctx = { queue: s.jobQueue, heartbeat: (u?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, u) };
      const result = (await handler(claimed!, ctx, new AbortController().signal)) as unknown as { tailor: { prompt: string; changed: boolean; line: string | null }; costMicroUsd: number };
      return { result, asked, shots: (await s.repository.listShots(project.id)).items };
    }
    const direction = "Ada becomes the driver and Bo the passenger. Replace only the two men [riff]. Everyone else stays as they are [riff]. Warm late light.";
    it("takes out what Riff already says and keeps the rest, within the room, in one call; writes no shots", async () => {
      const { result, asked, shots } = await tailor(direction, 100);
      expect(result.tailor).toEqual({ prompt: "Ada becomes the driver and Bo the passenger. Warm late light.", changed: true, line: null });
      expect(asked).toHaveLength(1);
      expect(asked[0]).toContain("Replace only mapped subjects from their stills.");
      expect(asked[0]).toContain("100 characters or fewer");
      expect(shots).toHaveLength(0);
    });
    it("asks once more, with the limit, when the first answer is too long", async () => {
      const { result, asked } = await tailor(`[tailor-long-once] ${direction}`, 100);
      expect(asked).toHaveLength(2);
      expect(asked[1]).toContain("The previous answer was too long: it must be 100 characters or fewer.");
      expect(result.tailor).toMatchObject({ changed: true, line: null });
      expect(result.tailor.prompt.length).toBeLessThanOrEqual(100);
    });
    it("keeps the direction and says so when even the second answer does not fit", async () => {
      const { result, asked } = await tailor(direction, 20);
      expect(asked).toHaveLength(2);
      expect(result.tailor).toEqual({ prompt: direction, changed: false, line: "Tailor could not shorten it enough. Your direction is unchanged." });
    });
  });

  describe("one name per person, and a pictured person's look, through every step of a plan", () => {
    // The setup: a presenter the user gave a picture and a product, with steps and the review on. The planner names the
    // presenter by the picture's place, lists that place as a new character, and every step dresses her.
    const kind = (p: string) => p.startsWith("Write the treatment") ? "treatment" : p.startsWith("Break this treatment") ? "beats" : p.startsWith(REVIEW_OPENING) ? "review" : "shots";
    const TREATMENT = JSON.stringify({ logline: "A late-night bottle pitch.", treatment: "The presenter confesses a secret, reveals the bottle and pitches it.", tone: "Breathless.", scenes: [{ name: "Kitchen", purpose: "The pitch" }], places: [{ name: "Kitchen", dressing: "dish rack, cutting board", time: "night" }], wardrobe: [{ name: "Presenter", clothes: "rumpled shirt" }], props: [] });
    const BEATS = JSON.stringify({ beats: [{ scene: "Kitchen", beat: "She confesses", feeling: "urgency" }, { scene: "Kitchen", beat: "She reveals the bottle", feeling: "awe" }] });
    const SHOTS = JSON.stringify({ story: "", characters: [{ name: "Image 1", look: "rumpled shirt" }], shots: [
      { prompt: "The presenter leans over the kitchen counter at night. They wear a rumpled shirt. Warm overhead light.", durationSec: 3, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Image 1"], shotType: "medium", dialogue: [{ who: "Image 1", line: "I've been hiding something from you." }] },
      { prompt: "Presenter lifts the glowing bottle into frame.", durationSec: 3, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["presenter"], shotType: "close", dialogue: [{ who: "Presenter", line: "It remembers how I feel." }] },
      { prompt: "Image 1 holds the bottle beside her face.", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Image 1"], shotType: "wide", dialogue: [{ who: "@image1", line: "Every sip knows." }] },
    ] });
    // The review writes the slot and the clothes back in.
    const REVIEW = JSON.stringify({ edits: [{ shot: 3, prompt: "Image 1, wearing a rumpled shirt, holds the bottle beside her face." }] });
    const answer = (prompt: string) => ({ treatment: TREATMENT, beats: BEATS, shots: SHOTS, review: REVIEW })[kind(prompt)];

    async function w1(brief: string) {
      return runPlan(brief, async (s) => {
        s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, planInPasses: true, planReview: true });
        const bytes = fakeStillBytes();
        for (const id of ["ast_PRESENTER", "ast_BOTTLE"]) {
          const key = `assets/local/${id.toLowerCase()}/original.png`;
          await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
          await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: NOW });
        }
        const presenterUse = { source: { type: "asset", id: "ast_PRESENTER" }, role: "identity", strength: 1, character: "The presenter" } as const;
        const productUse = { source: { type: "asset", id: "ast_BOTTLE" }, role: "object", strength: 1, character: "The product" } as const;
        const cast = [
          { id: "cast_product_ast_BOTTLE", name: "The product", kind: "product", sourceId: "ast_BOTTLE", references: [productUse], sheetAssetId: "ast_BOTTLE", viewAssetIds: [], description: "", pin: "named", identityAssets: [] },
          { id: "cast_ast_PRESENTER", name: "The presenter", kind: "person", sourceId: "ast_PRESENTER", references: [presenterUse], sheetAssetId: "ast_PRESENTER", viewAssetIds: [], description: "", pin: "named", identityAssets: [], voiceId: "voice_presenter" },
        ];
        const p = await s.repository.saveProject({ id: "prj_w1", ownerId: "local", title: "Untitled 2", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: "ugc-ad", shots: [], defaults: { references: [productUse, presenterUse], stylePresetId: null }, memory: { revision: 1, cast, look: { photoreal: true, stylePackId: null, lookPresetId: null, notes: "" }, rules: [], scene: null, sceneReferences: [], sceneNotes: {} } }, createdAt: NOW, updatedAt: NOW } as never);
        return { projectId: p.id, format: "ugc-ad" } as never;
      }, answer);
    }

    it("every line is said by The presenter and reaches her voice, whatever name each step used", async () => {
      const { shots, project, prompts } = await w1("A breathless late-night infomercial for a water bottle that \"remembers your feelings\".");
      expect(prompts.map(kind)).toContain("review");
      const lines = shots.flatMap((shot) => shot.spec?.sound?.dialogue ?? []);
      expect(lines.map((row) => row.who)).toEqual(["The presenter", "The presenter", "The presenter"]);
      const memory = project.world.memory!;
      expect(voiceLines(shots, memory, "").map((row) => row.voiceId)).toEqual(["voice_presenter", "voice_presenter", "voice_presenter"]);
      // The slot the planner listed as a character is the presenter, not a new person.
      expect(memory.cast.map((row) => row.name).sort()).toEqual(["The presenter", "the light blue smartphone"].sort());
      const presenter = memory.cast.find((row) => row.name === "The presenter")!;
      for (const shot of shots) {
        expect(shot.prompt).not.toMatch(/@?image[ _]?\d/i);
        expect(shot.spec?.subjects?.some((row) => row.castId === presenter.id)).toBe(true);
      }
      // The planner was told names only, and that a pictured person keeps their picture's look; so was the treatment.
      const shotsPrompt = prompts.find((p) => p.startsWith(PLANNER_OPENING))!;
      expect(shotsPrompt).not.toMatch(/Image \d:/);
      expect(shotsPrompt).toContain("A person from a picture looks exactly as in it");
      expect(prompts.find((p) => kind(p) === "treatment")).toContain("a person from a picture keeps the clothes in it");
    });

    it("nothing any step wrote dresses the presenter: not the treatment's wardrobe, the shots or the review", async () => {
      const { shots, project } = await w1("A breathless late-night infomercial for a water bottle that \"remembers your feelings\".");
      for (const shot of shots) expect(shot.prompt).not.toMatch(/rumpled|\bwear/i);
      expect(shots[2]!.prompt).toMatch(/^The presenter holds the bottle beside her face\./);
      expect(project.world.memory!.cast.find((row) => row.name === "The presenter")!.wardrobe).toBeUndefined();
    });

    it("a brief that asks for a look gets it, marked as the plan's", async () => {
      const { shots, project } = await w1("A breathless late-night infomercial for a water bottle, the presenter dressed in a rumpled shirt.");
      expect(shots[0]!.prompt).toContain("They wear a rumpled shirt.");
      expect(project.world.memory!.cast.find((row) => row.name === "The presenter")).toMatchObject({ wardrobe: "rumpled shirt", wardrobeBy: "plan" });
    });
  });

  describe("a fight whose scenes run straight on", () => {
    const FIGHT = ["EXT. RIVERBED - DAY (6s)\nIvo runs at Mara and swings.", "EXT. RIVERBED - CONTINUOUS (6s)\nMara throws Ivo. He turns to glass.", "EXT. RIVERBED - CONTINUOUS (6s)\nIvo lands and swings at Mara."].join("\n\n"), GLASS = "all of him clear green glass";
    const run = (scene: number, over: object = {}) => ({ from: { scene, parts: [1, 2] }, durationSec: 6, openState: "Ivo frame-left and Mara frame-right in mid-stride.", openPeople: ["Ivo", "Mara"], cast: ["Ivo", "Mara"], cut: "continue", angles: [{ sec: 3, size: "wide", camera: "low", action: "Ivo swings at Mara" }, { sec: 3, size: "medium", camera: "circling", action: "Mara throws Ivo over her hip" }], ...over });
    const reply = JSON.stringify({ characters: [{ name: "Ivo", look: "tall man, orange vest" }, { name: "Mara", look: "woman, grey coat" }], shots: [run(1, { cut: "hard" }), run(2, { turns: [{ name: "Ivo", look: GLASS }] }), run(3)] });
    const answer = (prompt: string) => (prompt.startsWith(REVIEW_OPENING) ? '{"edits":[]}' : reply);
    const ivo = (shot: { spec?: { subjects?: Array<{ label: string }> } | null | undefined }) => shot.spec!.subjects!.find((row) => row.label === "Ivo");
    const onKling = (s: ReturnType<typeof openLocal>) => s.settings.set("modelRoles", { ...s.settings.getModelRoles(), videoPreview: "replicate:kwaivgi/kling-v4.5-preview" });

    it("carries on, and keeps what somebody turned into in a shot that does not say it again", async () => {
      const { shots } = await runPlan(FIGHT, async (s) => { onKling(s); return { genre: "action" } as never; }, answer);
      expect(shots.map((shot) => shot.cut)).toEqual(["hard", "continue", "continue"]);
      expect(ivo(shots[1]!)).toMatchObject({ turns: GLASS }); expect(ivo(shots[1]!)).not.toHaveProperty("changed"); expect(ivo(shots[2]!)).toMatchObject({ changed: GLASS });
    });

    it("opens a scene planned again by itself on a cut, as the shot before it is an older one that ends some other way", async () => {
      const { shots } = await runPlan(FIGHT, async (s) => {
        onKling(s); const now = "2026-01-01T00:00:00.000Z", blocks = FIGHT.split("\n\n");
        await s.repository.saveProject({ id: "prj_again", ownerId: "local", title: "Fight", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: null, shots: [], script: { text: blocks.join("\n\n"), madeFrom: { old_0: 0, old_1: 1, old_2: 2 } } } as never, createdAt: now, updatedAt: now });
        for (const i of [0, 1, 2]) await s.repository.insertShot({ id: `old_${i}`, projectId: "prj_again", index: i, title: `Shot ${i + 1}`, prompt: `Old ${i}.`, durationSec: 6, cameraPresetId: null, stylePresetId: null, startFrom: "blank", startImageAssetId: null, mood: "", lighting: "", framing: "", cut: i ? "continue" : "hard", references: [], latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: now, updatedAt: now });
        return { projectId: "prj_again", genre: "action", replanIndices: [1, 2] } as never;
      }, answer);
      expect(shots.map((shot) => shot.id)).toEqual(["old_0", "old_1", "old_2"]); expect(shots[0]!.prompt).toBe("Old 0.");
      expect(shots.map((shot) => shot.cut)).toEqual(["hard", "hard", "continue"]);
    });
  });
});
