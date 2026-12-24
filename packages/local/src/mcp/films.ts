import {
  ASPECT_RATIOS, briefTitle, CLIP_VOICE_PACE, defaultRoleForKind, formatBlocker, GENRES, isAspectRatio, isGenreId, notFound, parseSound, PLAN_TEMPLATES, planTemplate, QUALITY_TIERS, readScript, startPictures, statedLength, STYLE_PACKS,
  type FilmModels, type Job, type JobQueue, type ModelOverride, type PlanPayload, type Project, type ReferenceUse, type Shot,
} from "@riff/core";
import { readFilm, type FilmRead } from "../jobs/film-read.js";
import { FILM_STEPS, filmScenes, planFilmStep, quoteFilmStep, shotsSaid, startFilmStep, type FilmMakeEnv, type FilmStep } from "../jobs/film-steps.js";
import { readGenerateCaps } from "../jobs/generate-caps.js";
import { createEmptyPlannerProject, enqueuePlanJob, formatInputs, isPlaceholderTitle, listPlannerProjects, patchPlannerShot, resetPlannerShots, setPlannerSound, setProjectAspect } from "../jobs/plan-api.js";
import { addPlannerShot, checkShotPatch, removePlannerShot, renamePlannerProject, setPlannerDefaults } from "../jobs/shot-authoring.js";
import { linesInWords, linesOf, wordsWithLines, type SpokenLine } from "../jobs/shot-lines.js";
import { setFilmModels, useShotClip, useShotPicture } from "../jobs/shot-pictures.js";
import { resolveStylePresetId } from "../jobs/style-api.js";
import { withToolWork } from "../jobs/tool-work.js";
import { clientForRole } from "../provider/for-role.js";
import { modelsLine, ownPick, pickModel, standingModel } from "../settings/model-choices.js";
import { quoteJob } from "../usage/quote-job.js";
import { withoutLastPlan } from "../worker/handlers/plan.js";
import { filmOut, isFilmStep, shotOut, stepsOut } from "./film-view.js";
import { bad, confirmWords, hasFilms, limitName, limitProps, maySpend, offMessage, ownAsset, ownFilm, pageLimit, plain, qualityOf, quoteEnv, requestId, said, secondsSaid, soon, startGuarded, str, toolError, type Json, type McpDeps, type Tool } from "./tool.js";

/**
 * The Planner for AI apps: a script or an idea becomes a plan, the plan is read and changed, and its pictures, clips and cut
 * are made. Every step goes through the functions the Planner's screen calls (`packages/local/src/jobs/`), so a film made
 * from an app is a film like any other, open on both sides at once.
 */

type FilmDeps = McpDeps & Required<Pick<McpDeps, "spend" | "film" | "usage">>;
function filmDeps(deps: McpDeps): FilmDeps {
  if (!hasFilms(deps)) throw toolError("The Planner is not part of this version of Riff.");
  return deps as FilmDeps;
}
const makeEnv = (deps: FilmDeps): FilmMakeEnv => ({ ...quoteEnv(deps), usage: deps.usage, ledger: deps.spend.ledger, qa: deps.film.qa, voices: deps.film.voices, gates: deps.spend.gates, log: deps.spend.log, hash: deps.spend.hash });

async function openFilm(deps: FilmDeps, project: Project): Promise<FilmRead> {
  return readFilm(makeEnv(deps), project, await listPlannerProjects(deps.repository, deps.ownerId));
}

/* What the descriptions teach. Every figure comes from Riff's own records or from the model in use. */

/** A script as Riff reads one: what holds for the whole film first, then its scenes, each line under its speaker's name. */
export const SCRIPT_EXAMPLE = [
  "Mara, 60, a baker with flour to her elbows. Sol, 20, her nervous apprentice, in an apron two sizes too big. Warm, quick and dry. About 15 seconds.",
  "",
  "Scene 1. The bakery before dawn, one lamp lit. Sol pulls a tray of black loaves from the oven and freezes. Mara stops in the doorway behind him.",
  'MARA (quietly): "Tell me those are the test batch."',
  "",
  "Scene 2. Sol swings the tray behind his back. One loaf drops and rolls to her feet.",
  'SOL: "They are now."',
].join("\n");

/** How to write one, for the app that writes it. */
const SCRIPT_HOW = [
  "The script, or an idea in a few sentences. A script plans best like this.",
  "First, above any scene, what holds for the whole film: who each person is and what they look like, the feeling, and about how long it runs.",
  "Then numbered scenes, or screenplay headings such as INT. KITCHEN - NIGHT, two or more. Each says what is seen and done, in the order it happens: who does what to what, not what they feel. Riff makes one or more shots of each; head one Shot 1 and not Scene 1 to keep it a single shot.",
  'Each spoken line stands on a line of its own, as NAME: "the words", with the name in capitals and the same in every scene; how it is said goes in brackets after the name. Lines are kept word for word. NARRATOR is heard and not seen.',
  `A shot lasts at least as long as its lines, at about ${CLIP_VOICE_PACE} words a second, so short lines keep a film short. A scene may give its own length, such as (5s), where the timing matters; then the scenes set how long the film runs.`,
  "For a fight, write each blow, who lands it and what it does, one after another.",
  `Example:\n${SCRIPT_EXAMPLE}`,
].join(" ");

/** The kinds of film planned from words and pictures. Those cut from the person's own clips start in the Editor. */
const KINDS = PLAN_TEMPLATES.filter((row) => !row.media.clips);
const kindSaid = (row: (typeof KINDS)[number]): string => {
  const needs = [row.needs.includes("product") ? "needs a product in cast" : "", row.needs.includes("track") ? "needs track" : "", row.media.pictures === "start" ? "needs a picture in cast to open on" : ""].filter(Boolean);
  return `${row.id} (${[row.aspect, row.seconds ? `usually ${row.seconds[0]} to ${row.seconds[1]} s` : "", ...needs].filter(Boolean).join(", ")})`;
};

/** What plan_film's description says of the clip model in use now: how long a clip it makes, where it says. */
export async function clipLimitsLine(deps: McpDeps): Promise<string> {
  if (!deps.spend) return "";
  const caps = await soon(readGenerateCaps({ settings: deps.settings, secrets: deps.spend.secrets }));
  const output = caps?.outputs.video, duration = output?.status === "ready" ? output.duration : null;
  if (!duration || duration.kind === "model") return "";
  const name = standingModel({ settings: deps.settings, secrets: deps.spend.secrets }, "videoPreview") ?? "The clip model";
  const lengths = duration.kind === "choices" ? secondsSaid(duration.values) : secondsSaid([duration.min, duration.max], true);
  return `${name}, the clip model until another is chosen, makes clips of ${lengths}: a scene that needs longer becomes several shots.`;
}

const linesSchema = { type: "array", description: "What is said, in order, word for word. how is the manner, such as whispered.", items: { type: "object", properties: { who: { type: "string" }, line: { type: "string" }, how: { type: "string" } }, required: ["who", "line"] } } satisfies Json;

/** Quality and model for a whole film, as beside Let it rip in the Planner. */
function modelProps(deps: McpDeps): Record<string, Json> {
  const env = deps.spend ? { settings: deps.settings, secrets: deps.spend.secrets } : null;
  const clips = env ? modelsLine(env, "videoPreview") : "", pictures = env ? modelsLine(env, "image") : "";
  return {
    quality: { type: "string", enum: [...QUALITY_TIERS], description: "The level its clips and pictures are made at. It decides what they cost." },
    ...(clips ? { model: { type: "string", description: `The clip model, by name. ${clips}` } } : {}),
    ...(pictures ? { pictureModel: { type: "string", description: `The picture model, by name. ${pictures}` } } : {}),
  };
}

/** The models a film is asked to be made on, or undefined when nothing is said of them. A role left alone keeps what it had. */
function filmModels(deps: FilmDeps, args: Record<string, unknown>, now: FilmModels | undefined): FilmModels | null | undefined {
  const level = qualityOf(args), model = str(args.model), pictureModel = str(args.pictureModel);
  if (!level && !model && !pictureModel) return undefined;
  const env = { settings: deps.settings, secrets: deps.spend.secrets }, roles = deps.settings.getModelRoles();
  // A model named for one of the two may sit on another level than the one asked for the rest.
  const clips = pickModel(env, "videoPreview", model ? { model } : { quality: level }), pictures = pickModel(env, "image", pictureModel ? { model: pictureModel } : { quality: level });
  const next: FilmModels = { ...(level ? { tier: level } : now?.tier ? { tier: now.tier } : {}) };
  const keep = (asked: ModelOverride | null, was: ModelOverride | undefined, standing: string) => (asked ? ownPick(asked, standing) : was ?? null);
  const own = { clips: keep(clips, now?.clips, roles.videoPreview), pictures: keep(pictures, now?.pictures, roles.image) };
  if (own.clips) next.clips = own.clips;
  if (own.pictures) next.pictures = own.pictures;
  return Object.keys(next).length ? next : null;
}

/* plan_film */

type Cast = { uses: ReferenceUse[]; starts: ReferenceUse[]; product: boolean };
const AS = ["person", "product", "place", "start"] as const;

/** The people, things and places the film is made with, from the person's Library: a cast member, a saved set of pictures, or one picture. */
async function castFrom(deps: McpDeps, raw: unknown, kind: string | null): Promise<Cast> {
  if (!Array.isArray(raw)) throw bad("cast must be a list.");
  const out: Cast = { uses: [], starts: [], product: false };
  for (const [i, row] of raw.entries()) {
    const item = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
    const id = str(item.id), as = str(item.as);
    if (!id) throw bad(`cast[${i}].id is required: a cast member, a set of pictures or one picture, from list_assets.`);
    if (as && !(AS as readonly string[]).includes(as)) throw bad(`cast[${i}].as must be ${AS.join(", ")}.`);
    const mine = <T extends { ownerId: string }>(found: T | null): T | null => (found && found.ownerId === deps.ownerId ? found : null);
    const avatar = mine(await deps.repository.getAvatar(id)), set = avatar ? null : mine(await deps.repository.getReference(id)), picture = avatar || set ? null : mine(await deps.repository.getAsset(id));
    const found = avatar ?? set ?? (picture?.kind === "image" ? picture : null);
    if (!found) throw notFound(`Nobody and no picture in cast[${i}]`);
    const name = (str(item.name) ?? found.name ?? "").slice(0, 60).trim();
    const source: ReferenceUse["source"] = { type: avatar ? "avatar" : set ? "reference" : "asset", id };
    const start = as === "start" || (!as && planTemplate(kind)?.media.pictures === "start" && !avatar);
    if (start && avatar) throw bad(`cast[${i}] is a person. The picture a film opens on is one picture.`);
    const role = as === "product" ? "object" : as === "place" ? "scene" : as || !set ? "identity" : defaultRoleForKind(set.kind);
    if (role === "style") throw bad(`cast[${i}] is a style. Give its id as style.`);
    const use: ReferenceUse = { source, role: start ? "scene" : role, strength: 1, ...(name && !start && role !== "scene" ? { character: name } : {}) };
    if (role === "object") out.product = true;
    if (start) out.starts.push(use); else out.uses.push(use);
  }
  return out;
}

/**
 * The words the film is planned from, with a length asked for beside them said the way its writer would say it. What the words
 * say of the length already stands. Where the Planner would not hold the film to it, that is said and nothing starts: scenes
 * with lengths of their own add up to the film's, and a story in paragraphs runs as long as it takes to tell.
 */
export function briefOf(script: string, seconds: unknown): string {
  if (seconds === undefined || seconds === null) return script;
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 1) throw bad("seconds must be a number of at least 1.");
  const read = readScript(script), says = `About ${Math.round(seconds)} seconds.`;
  if (read.kind === "text") throw toolError("This is a story in paragraphs, which runs as long as it takes to tell. Leave seconds out, or write it as numbered scenes and say its length above them.");
  if (read.kind === "script" && read.scenes.some((scene) => scene.durationSec !== null)) throw toolError("Scenes in this script have lengths of their own, and those set how long the film runs. Leave seconds out, or take the lengths out of the scenes.");
  if (statedLength(read.kind === "script" ? read.note : script)?.seconds) return script;
  if (read.kind === "brief") return `${script}${/[.!?"”]$/.test(script) ? "" : "."} ${says}`;
  // Above the scenes, or, for a script of labelled parts, under them: wherever it is read as a note and not as something to film.
  const noted = [`${says}\n\n${script}`, `${script}\n${says}`].find((text) => { const next = readScript(text); return next.kind === "script" && JSON.stringify(next.scenes) === JSON.stringify(read.scenes); });
  if (!noted) throw toolError("Say how long the film runs in the script itself, above its first scene.");
  return noted;
}

/** What one request started: the film and every job it has led to so far. Null when nothing was started under it. */
async function runOf(deps: McpDeps, run: string): Promise<Job[]> {
  return (await deps.queue.list({ ownerId: deps.ownerId, groupId: run }, { limit: 200 })).items.reverse();
}
const jobsOut = (jobs: readonly Job[]): Json => jobs.map((job) => ({ id: job.id, kind: job.kind, status: job.status }));

/**
 * The queue for one request: each job it starts carries the request's own name and its place in it, so the same request sent
 * twice at the same moment, from two processes, finds the first one's jobs and starts none of its own.
 */
function queueFor(queue: JobQueue, run: string): JobQueue {
  let n = 0;
  return new Proxy(queue, {
    get(target, prop) {
      if (prop === "enqueue") return (input: Parameters<JobQueue["enqueue"]>[0]) => target.enqueue({ ...input, idempotencyKey: `${run}:${n++}`, freshIfDead: false });
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** Requests being answered in this process, so a second copy of one waits for the first one's answer instead of racing it. */
const answering = new Map<string, Promise<Json>>();
async function once(run: string, work: () => Promise<Json>): Promise<Json> {
  const going = answering.get(run);
  if (going) return going;
  const answer = work().finally(() => answering.delete(run));
  answering.set(run, answer);
  return answer;
}

/** What a request asks, without what only says how it may be answered: its limit, its key and its confirmation. */
function asked(args: Record<string, unknown>): string {
  const { maxUsd: _u, maxCredits: _c, idempotencyKey: _k, confirmToken: _t, ...rest } = args;
  return JSON.stringify(Object.fromEntries(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1))));
}

function planTool(deps: McpDeps): Tool {
  const limit = limitName(deps);
  return {
    name: "plan_film",
    description: [
      "Plan a whole film in Riff's Planner from a script you wrote, or from an idea. Riff keeps a script's words and splits its scenes into shots, each with its picture, camera, length and model; an idea it writes itself. script says how to write one.",
      "Nothing is filmed yet: read the plan with get_film, change it with edit_plan, then make it with make_film.",
      `Give ${limit}, the most planning may cost, and an idempotencyKey; the same request with the same key returns the same film. A price above ${limit} starts nothing and is returned.`,
      ...confirmWords(deps, "plan_film", "A plan"),
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        script: { type: "string", description: SCRIPT_HOW },
        title: { type: "string" },
        kind: { type: "string", enum: KINDS.map((row) => row.id), description: `The kind of film, which sets how it is shot and sounds: ${KINDS.map(kindSaid).join("; ")}. Left out, the words alone decide.` },
        style: { type: "string", description: `How it looks: ${STYLE_PACKS.map((row) => row.id).join(", ")}, or the id of one of the person's own style sets. Left out, it is filmed as live action.` },
        genre: { type: "string", enum: GENRES.map((row) => row.id), description: "Left out, Riff picks the one that fits. action plans a fight as quick runs of camera angles." },
        aspectRatio: { type: "string", enum: [...ASPECT_RATIOS], description: "Left out, the shape its kind is made in, else 16:9." },
        seconds: { type: "number", description: "About how long the film runs, where the script does not say." },
        ...modelProps(deps),
        cast: {
          type: "array", description: "Who and what the film is made with, from list_assets: cast members, sets of pictures or single pictures. name is what the script calls them. Someone with no picture here is given one later.",
          items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, as: { type: "string", enum: [...AS], description: "person when left out. start: the picture the film opens on, for photo-to-life." } }, required: ["id"] },
        },
        track: { type: "string", description: "A sound from the library to cut the film to or to lay under it." },
        filmId: { type: "string", description: "A film to plan again. What is not given here stays as it is." },
        replace: { type: "boolean", description: "With filmId: its shots give way to the new plan. Clips already made stay in the library." },
        ...limitProps(deps),
      },
      required: ["script", limit, "idempotencyKey"],
    },
    async run(args, given) {
      const deps = filmDeps(given), key = str(args.idempotencyKey) ?? "", run = requestId("plan_film", key, [asked(args)]);
      const answer = async (jobs: readonly Job[], more: { [key: string]: Json } = {}): Promise<Json> => {
        const film = await deps.repository.getProject((jobs[0]!.payload as PlanPayload).projectId);
        if (!film) throw notFound("The film this request planned");
        return { film: { id: film.id, title: film.title }, jobs: jobsOut(jobs), next: "Riff is writing the plan. Read it with get_film.", ...more };
      };
      return once(run, () => startGuarded("plan_film", args, deps, async () => {
        const words = str(args.script);
        if (!words) throw bad("script is required.");
        const script = briefOf(words, args.seconds);
        const film = str(args.filmId) ? await ownFilm(deps, args.filmId) : null;
        const kindId = str(args.kind) ?? film?.world.format ?? null;
        if (args.kind !== undefined && !KINDS.some((row) => row.id === args.kind)) throw bad(`kind must be one of ${KINDS.map((row) => row.id).join(", ")}.`);
        const genre = str(args.genre) ?? film?.world.genre ?? null;
        if (args.genre !== undefined && !isGenreId(args.genre)) throw bad(`genre must be one of ${GENRES.map((row) => row.id).join(", ")}.`);
        if (args.aspectRatio !== undefined && !isAspectRatio(args.aspectRatio)) throw bad(`aspectRatio must be one of ${ASPECT_RATIOS.join(", ")}.`);
        const styleAsked = str(args.style), style = styleAsked ? await resolveStylePresetId({ id: styleAsked, repository: deps.repository }) : null;
        const styleSet = style && !STYLE_PACKS.some((row) => row.id === style) ? await deps.repository.getReference(style) : null;
        if (styleAsked && (!style || (styleSet && styleSet.ownerId !== deps.ownerId))) throw bad(`style must be one of ${STYLE_PACKS.map((row) => row.id).join(", ")}, or the id of the person's own style set.`);
        const cast = args.cast === undefined ? null : await castFrom(deps, args.cast, kindId);
        const track = args.track === undefined ? null : await ownAsset(deps, args.track, "audio", "track");
        const models = filmModels(deps, args, film?.world.models);
        const template = planTemplate(kindId), had = film ? formatInputs(film.world) : { product: false, track: false };
        const blocked = formatBlocker(template, { product: cast ? cast.product : had.product, track: Boolean(track) || had.track });
        if (blocked) throw toolError(`${blocked} ${template!.label} films need it: give it in ${/product/i.test(blocked) ? "cast, as: product" : "track"}.`);
        if (template?.media.pictures === "start" && !cast?.starts.length) throw toolError(`${template.label} starts from a picture. Give it in cast, as: start.`);
        const shots = film ? (await deps.repository.listShots(film.id, { limit: 200 })).items : [];
        const made = shots.filter((shot) => shot.latestGenerationId).length;
        if (shots.length && args.replace !== true) throw toolError(`This film has a plan of ${shots.length} ${shots.length === 1 ? "shot" : "shots"}${made ? `, ${made} with a clip` : ""}. Send replace: true to plan it again, or leave filmId out to start a new film.`);
        // A missing key is said before anything of the film is touched.
        clientForRole({ roles: deps.settings.getFilmRoles(), role: "planner", getKey: (kind) => deps.spend.secrets.getText(kind) });
        const quote = await quoteJob(quoteEnv(deps), { kind: "plan", film: true, planReview: true, durationSec: 0, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false });
        const { repository, ownerId, settings } = deps;
        return {
          quote, large: true, binds: ["plan_film", run], claim: run, run: { pictures: 0 },
          async start() {
            const project = film ?? await createEmptyPlannerProject({ ownerId, repository });
            try {
              const job = await withToolWork(deps.queue, ownerId, "planner", async () => {
                if (film && shots.length) {
                  // A plan from other words is another plan: the people and the place the last one made up go with it.
                  const mine = withoutLastPlan(film, { short: script });
                  if (mine !== film) await repository.saveProject(mine);
                  await resetPlannerShots({ ownerId, projectId: film.id, repository, scriptOnly: true });
                }
                // A length said above the words is not what the film is about, so it never names it.
                const title = str(args.title) ?? (isPlaceholderTitle(project.title) ? briefTitle(words) : null);
                if (title && title !== project.title) await renamePlannerProject({ ownerId, projectId: project.id, title, repository });
                if (isAspectRatio(args.aspectRatio)) await setProjectAspect({ ownerId, projectId: project.id, aspectRatio: args.aspectRatio, repository });
                const world = (await repository.getProject(project.id))!.world;
                if (cast || styleAsked) await setPlannerDefaults({ ownerId, projectId: project.id, references: cast ? cast.uses : world.defaults?.references ?? [], stylePresetId: styleAsked ? style : world.memory?.look.stylePackId ?? null, repository });
                if (track) await setPlannerSound({ ownerId, projectId: project.id, sound: { ...(world.sound ?? {}), music: { assetId: track.id, volume: world.sound?.music?.volume } }, repository });
                if (models !== undefined) await setFilmModels({ ownerId, projectId: project.id, models, settings, repository });
                const starts = template ? startPictures(template.media, cast?.starts ?? []) : [];
                return enqueuePlanJob({
                  ownerId, projectId: project.id, queue: queueFor(deps.queue, run), settings, secrets: deps.spend.secrets, repository, hash: deps.spend.hash,
                  // The picture the film opens on goes into the plan as well as onto its first shot, so the plan is about what it shows.
                  body: { projectId: project.id, short: script, format: kindId, genre, ...(starts.length ? { starts, references: [...(cast?.uses ?? []), ...starts] } : {}), groupId: run },
                });
              }, project.id);
              // The same request was started a moment ago by another process: its film is the answer, not this empty one.
              if (!film && job.payload.projectId !== project.id) await repository.deleteProject(project.id);
              return (await answer([job])) as { [key: string]: Json };
            } catch (error) {
              if (!film) await repository.deleteProject(project.id).catch(() => undefined);
              throw error;
            }
          },
        };
      }, async () => { const jobs = await runOf(deps, run); return jobs.length ? answer(jobs, { repeated: true }) : null; }));
    },
  };
}

/* get_film */

/** The shot a number names, as get_film numbers them. */
function shotAt(shots: readonly Shot[], raw: unknown, arg: string): Shot {
  const shot = typeof raw === "number" ? shots.find((row) => row.index === raw - 1) : undefined;
  if (!shot) throw bad(`${arg} must be the number of a shot, 1 to ${shots.length}.`);
  return shot;
}

/** Part of a film: some of its shots, or one scene. */
const scopeProps = { shots: { type: "array", items: { type: "number" }, description: "Shots by their numbers." }, scene: { type: "number", description: "One scene by its number." } } satisfies Record<string, Json>;

/** The shots a request names, by number or as one scene; null for the whole film. */
function scopeOf(film: FilmRead, args: Record<string, unknown>): string[] | null {
  if (args.shots !== undefined && args.scene !== undefined) throw bad("Give shots or scene, not both.");
  if (args.shots !== undefined) {
    if (!Array.isArray(args.shots) || !args.shots.length) throw bad("shots must be a list of shot numbers.");
    const ids = new Set(args.shots.map((raw, i) => shotAt(film.shots, raw, `shots[${i}]`).id));
    return film.shots.filter((shot) => ids.has(shot.id)).map((shot) => shot.id);
  }
  if (args.scene === undefined) return null;
  const scenes = filmScenes(film.project, film.shots), own = scenes.filter((row) => row.scene === args.scene).flatMap((row) => row.shots.map((shot) => shot.id));
  if (!own.length) throw bad(`scene must be the number of a scene with shots: ${[...new Set(scenes.filter((row) => row.shots.length).map((row) => row.scene))].join(", ")}.`);
  return own;
}

function getTool(deps: McpDeps): Tool {
  return {
    name: "get_film",
    description: [
      "Read a film in the Planner: its scenes and shots with their words, spoken lines, seconds and model, how far each picture and clip is and why one failed, what Riff says about them, the joined cut, and each step that is left with its price.",
      "With progress: true, only how far it is, which is what to ask for while something is being made. With scene or shots, only those. With no filmId, the person's films, newest first.",
      "The words of a shot are what its clip is made from: what happens, then Riff's directions (Opens with, Motion, Ends with). A shot of a fight lists its camera angles there, each with its seconds in square brackets.",
      maySpend(deps) ? "" : "Changing and making films is for apps the person allowed to start jobs.",
    ].filter(Boolean).join(" "),
    inputSchema: { type: "object", properties: { filmId: { type: "string" }, progress: { type: "boolean" }, ...scopeProps, cursor: { type: "string" }, limit: { type: "number" } } },
    async run(args, given) {
      const deps = filmDeps(given);
      if (str(args.filmId)) {
        const film = await openFilm(deps, await ownFilm(deps, args.filmId)), only = scopeOf(film, args);
        return filmOut(deps, film, { words: args.progress !== true, only: only && new Set(only) });
      }
      const page = await deps.repository.listProjects(deps.ownerId, { limit: pageLimit(args.limit), ...(str(args.cursor) ? { cursor: str(args.cursor)! } : {}) });
      const films = await Promise.all(page.items.map(async (project) => {
        const shots = (await deps.repository.listShots(project.id, { limit: 200 })).items;
        // A project used only in Create or the Editor has no brief and no shots: it is no film.
        if (!shots.length && !project.world.logline.trim()) return null;
        return { id: project.id, title: project.title, kind: planTemplate(project.world.format)?.id, shots: shots.length, seconds: Math.round(shots.reduce((sum, shot) => sum + shot.durationSec, 0)), clips: shots.filter((shot) => shot.latestGenerationId).length, updatedAt: project.updatedAt };
      }));
      return plain({ films: films.filter(Boolean), nextCursor: page.nextCursor });
    },
  };
}

/* edit_plan */

function spokenLines(raw: unknown, arg: string): SpokenLine[] {
  if (!Array.isArray(raw)) throw bad(`${arg} must be a list of { who, line }.`);
  return raw.map((row, i) => {
    const item = row && typeof row === "object" ? (row as Record<string, unknown>) : {}, who = str(item.who), line = str(item.line);
    if (!who || !line) throw bad(`${arg}[${i}] needs who and line.`);
    return { who: who.slice(0, 60), line: line.replace(/\s+/g, " "), ...(str(item.how) ? { delivery: str(item.how)!.slice(0, 120) } : {}) };
  });
}

type Change = { shot: Shot; patch: Record<string, unknown>; picture?: string | null; take?: string; hardCut: boolean };

/** One shot's changes, checked whole before anything is saved. */
async function changeFor(deps: FilmDeps, film: FilmRead, shot: Shot, row: Record<string, unknown>, at: string): Promise<Change> {
  const patch: Record<string, unknown> = {}, spec = (shot.spec ?? {}) as Record<string, unknown>, was = linesOf(shot);
  const words = row.words === undefined ? null : str(row.words);
  if (row.words !== undefined && !words) throw bad(`${at}.words is empty.`);
  const lines = row.lines === undefined ? null : spokenLines(row.lines, `${at}.lines`);
  let next = spec;
  if (words) {
    patch.prompt = words;
    const said = linesInWords(words, was), stray = lines ? said.find((own) => !lines.some((line) => line.line === own.line)) : undefined;
    if (stray) throw bad(`${at}.words has ${stray.who} say a line that ${at}.lines leaves out. Give it in both, or in neither.`);
    if (lines ?? said.length) next = { ...next, sound: { ...(shot.spec?.sound ?? {}), dialogue: lines ?? said } };
  } else if (lines) {
    const told = wordsWithLines(shot.prompt, was, lines);
    if (told === null) throw toolError(`Shot ${shot.index + 1} says that line inside a sentence of its words. Give words as well, with the sentence rewritten.`);
    patch.prompt = told;
    next = { ...next, sound: { ...(shot.spec?.sound ?? {}), dialogue: lines } };
  }
  if (row.model !== undefined) {
    const name = str(row.model);
    if (!name) throw bad(`${at}.model must be the name of a clip model, or "film" to follow the film.`);
    const { model: _was, ...rest } = next, clips = film.project.world.models?.clips;
    const standing = clips ? `${clips.provider}:${clips.id}` : deps.settings.getModelRoles().videoPreview;
    const pick = name.toLowerCase() === "film" ? null : ownPick(pickModel({ settings: deps.settings, secrets: deps.spend.secrets }, "videoPreview", { model: name }), standing);
    next = pick ? { ...rest, model: { provider: pick.provider, id: pick.id } } : rest;
  }
  if (next !== spec) patch.spec = next;
  if (row.seconds !== undefined) patch.durationSec = row.seconds;
  if (row.cut !== undefined) {
    if (shot.index === 0) throw bad(`${at}.cut: the first shot has nothing before it to cut from.`);
    patch.cut = row.cut;
  }
  const out: Change = { shot, patch: checkShotPatch(patch), hardCut: row.cut === "hard" };
  if (row.picture !== undefined) {
    out.picture = row.picture === null ? null : (await ownAsset(deps, row.picture, "image", `${at}.picture`)).id;
    if (out.picture && shot.index > 0 && (row.cut ?? shot.cut) === "continue") throw toolError(`Shot ${shot.index + 1} carries on from the shot before it. Send cut: hard with its picture to start it from the picture instead.`);
  }
  if (row.take !== undefined) {
    const take = str(row.take);
    // An improved clip is listed with the shot's own, so both are found here.
    const version = film.jobs.find((job) => job.id === take && job.kind === "video" && job.status === "succeeded" && (job.payload as { shotId?: string }).shotId === shot.id);
    if (!version) throw bad(`${at}.take must be the jobId of a finished clip of that shot, as get_film lists them.`);
    out.take = version.id;
  }
  return out;
}

function editTool(deps: McpDeps): Tool {
  return {
    name: "edit_plan",
    description: [
      "Change a film's plan. It costs nothing and makes nothing: a shot's words, lines, seconds, model or cut, shots added or taken out, and the film's own quality, models, captions, end card and music. A clip already made stays as it was made until the shot is made again.",
      "Shots go by their numbers in get_film, as they are before this change. lines is everything said in the shot: a line left out is no longer said. Leave words alone to change only what is said.",
      "take and picture choose another version of a shot that get_film lists under others, or a picture from the library for it to start from.",
      "The answer is each changed shot as it is now, with what Riff says about its length and model, and the new prices.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        filmId: { type: "string" },
        shots: {
          type: "array",
          items: {
            type: "object",
            properties: {
              shot: { type: "number" }, words: { type: "string" }, lines: linesSchema, seconds: { type: "number" }, model: { type: "string", description: "A clip model by name for this shot alone, or film to follow the film's." },
              cut: { type: "string", enum: ["hard", "continue"], description: "continue starts it on the last frame of the shot before." }, take: { type: "string" }, picture: { type: "string" }, remove: { type: "boolean" },
            },
            required: ["shot"],
          },
        },
        add: { type: "array", items: { type: "object", properties: { after: { type: "number", description: "The number of the shot it follows; 0 puts it first." }, words: { type: "string" }, lines: linesSchema, seconds: { type: "number" }, cut: { type: "string", enum: ["hard", "continue"] } }, required: ["after", "words"] } },
        title: { type: "string" },
        ...modelProps(deps),
        captions: { type: "boolean", description: "Whether spoken lines show on the cut." },
        endCard: { type: "string", description: "The line the cut ends on; empty for none." },
        music: { type: "string", description: "A sound from the library to lay under the cut, make for a bed Riff makes (priced as its own step), or none." },
      },
      required: ["filmId"],
    },
    async run(args, given) {
      const deps = filmDeps(given);
      if (!maySpend(deps)) throw toolError(offMessage(deps));
      const { ownerId, repository, settings } = deps;
      const film = await openFilm(deps, await ownFilm(deps, args.filmId)), projectId = film.project.id;
      if (film.jobs.some((job) => job.kind === "plan" && !(job.payload as PlanPayload).mode && (job.status === "queued" || job.status === "running"))) throw toolError("This film is being planned. Read it with get_film when that is done, then change it.");
      // Everything is checked before anything is saved, so a mistake in one shot never leaves the plan half changed.
      const rows = args.shots === undefined ? [] : args.shots, extra = args.add === undefined ? [] : args.add;
      if (!Array.isArray(rows) || !Array.isArray(extra)) throw bad("shots and add must be lists.");
      const record = (row: unknown) => (row && typeof row === "object" ? (row as Record<string, unknown>) : {});
      const removed: Shot[] = [], changes: Change[] = [];
      for (const [i, raw] of rows.entries()) {
        const row = record(raw), shot = shotAt(film.shots, row.shot, `shots[${i}].shot`);
        if (removed.includes(shot) || changes.some((change) => change.shot.id === shot.id)) throw bad(`Shot ${shot.index + 1} is in shots twice. Give all its changes together.`);
        if (row.remove === true) removed.push(shot); else changes.push(await changeFor(deps, film, shot, row, `shots[${i}]`));
      }
      const added = extra.map((raw, i) => {
        const row = record(raw), words = str(row.words), after = row.after;
        if (!words) throw bad(`add[${i}].words is required.`);
        if (typeof after !== "number" || !Number.isInteger(after) || after < 0 || after > film.shots.length) throw bad(`add[${i}].after must be 0 to ${film.shots.length}.`);
        const said = linesInWords(words, []), lines = row.lines === undefined ? said : spokenLines(row.lines, `add[${i}].lines`);
        return { after, words, patch: checkShotPatch({ cut: row.cut ?? "hard", ...(row.seconds !== undefined ? { durationSec: row.seconds } : {}) }), lines };
      });
      const models = filmModels(deps, args, film.project.world.models);
      const music = args.music === undefined ? undefined : str(args.music)?.toLowerCase() === "make" ? "make" : ["none", undefined].includes(str(args.music)?.toLowerCase()) ? null : (await ownAsset(deps, args.music, "audio", "music")).id;
      if (args.captions !== undefined && typeof args.captions !== "boolean") throw bad("captions must be true or false.");
      if (args.endCard !== undefined && typeof args.endCard !== "string") throw bad("endCard must be the words of the card, or empty for none.");
      const soundAsked = music !== undefined || args.captions !== undefined || args.endCard !== undefined;
      const sound = {
        ...(film.project.world.sound ?? {}), ...(args.captions !== undefined ? { captions: args.captions } : {}), ...(args.endCard !== undefined ? { endCard: args.endCard } : {}),
        ...(music === undefined ? {} : music === "make" ? { music: null, makeMusic: true } : { music: music ? { assetId: music } : null, makeMusic: false }),
      };
      const card = typeof args.endCard === "string" ? args.endCard.replace(/\s+/g, " ").trim() : "", kept = parseSound(sound)?.endCard ?? "";
      if (card && kept !== card) throw bad(`endCard is too long. This much of it fits: ${kept}`);
      if (!changes.length && !removed.length && !added.length && models === undefined && !soundAsked && !str(args.title)) throw bad("Give shots, add, or a setting of the film to change.");

      const touched = new Set<string>(), stale: Shot[] = [];
      for (const { shot, patch, picture, take, hardCut } of changes) {
        if (Object.keys(patch).length) await patchPlannerShot({ ownerId, projectId, shotId: shot.id, patch, repository });
        if (picture !== undefined) await useShotPicture({ ownerId, shotId: shot.id, assetId: picture, confirmHardCut: hardCut, repository });
        if (take) await useShotClip({ ownerId, shotId: shot.id, jobId: take, queue: deps.queue, repository });
        touched.add(shot.id);
        const being = film.jobs.some((job) => job.kind === "video" && (job.payload as { shotId?: string }).shotId === shot.id && (job.status === "queued" || job.status === "running"));
        if ((shot.latestGenerationId || being) && !take && (Object.keys(patch).length || picture !== undefined)) stale.push(shot);
      }
      // A place in the film is where the plan had it when it was read; shots put in after the same one keep their order.
      const anchors = new Map(film.shots.map((shot) => [shot.index + 1, shot.id]));
      for (const shot of removed) await removePlannerShot({ ownerId, shotId: shot.id, repository });
      const last = new Map<number, string>();
      for (const row of added) {
        const order = (await repository.listShots(projectId, { limit: 200 })).items;
        let after = row.after, behind = last.get(after) ?? anchors.get(after);
        while (after > 0 && !order.some((shot) => shot.id === behind)) { after -= 1; behind = last.get(after) ?? anchors.get(after); }
        const at = after > 0 ? order.findIndex((shot) => shot.id === behind) + 1 : last.has(0) ? order.findIndex((shot) => shot.id === last.get(0)) + 1 : 0;
        const made = await addPlannerShot({ ownerId, projectId, atIndex: at, prompt: row.words, repository });
        await patchPlannerShot({ ownerId, projectId, shotId: made.id, patch: { ...row.patch, ...(at === 0 ? { cut: "hard" as const } : {}), ...(row.lines.length ? { spec: { ...(made.spec ?? {}), sound: { dialogue: row.lines } } } : {}) }, repository });
        last.set(row.after, made.id); touched.add(made.id);
      }
      if (str(args.title)) await renamePlannerProject({ ownerId, projectId, title: args.title, repository });
      if (models !== undefined) await setFilmModels({ ownerId, projectId, models, settings, repository });
      if (soundAsked) await setPlannerSound({ ownerId, projectId, sound, repository });

      const now = await openFilm(deps, await ownFilm(deps, projectId));
      const again = now.shots.filter((shot) => stale.some((row) => row.id === shot.id));
      return plain({
        film: { id: projectId, title: now.project.title, shots: now.shots.length, seconds: now.shots.reduce((sum, shot) => sum + shot.durationSec, 0) },
        changed: now.shots.filter((shot) => touched.has(shot.id)).map((shot) => shotOut(deps, now, shot, { words: true })),
        note: again.length ? `${shotsSaid(again)} ${again.length === 1 ? "has a clip" : "have clips"} from before this change. Make ${again.length === 1 ? "it" : "them"} again with make_film: step clips, shots [${again.map((shot) => shot.index + 1).join(", ")}] and again: true.` : undefined,
        steps: await stepsOut(deps, now),
      });
    },
  };
}

/* make_film */

const STEP_SAYS: Record<FilmStep, string> = {
  pictures: "pictures makes the picture each shot starts from, with one of everyone who has none first, so people and places stay the same",
  clips: "clips makes the draft clips",
  sounds: "sounds makes ambience and effects for clips with none of their own",
  music: "music makes the bed edit_plan asked for",
  cut: "cut joins the clips, with their voices, sound, captions and end card, and is free",
  hd: "hd makes the joined cut's clips again in HD and joins them",
};

function makeTool(deps: McpDeps): Tool {
  const limit = limitName(deps);
  return {
    name: "make_film",
    description: [
      `Make a planned film, one step at a time: ${FILM_STEPS.map((step) => STEP_SAYS[step]).join("; ")}.`,
      "Go in that order, and show the person what each step made before the next, above all the cut before hd: asking for hd says yes to that cut. get_film lists the steps that are left with their prices.",
      "It makes what is missing for the whole film, or only for shots (their numbers) or one scene. again: true makes them once more: a new clip takes the old one's place, and a new picture is listed beside the one in use.",
      "A shot that carries on from the one before waits for it by itself. Follow the step with get_film, progress: true.",
      `Give ${limit}, the most the whole step may cost with its checks, and an idempotencyKey; the same request with the same key returns the same work and is never made or paid for twice. A step that may cost more than ${limit}, or has no listed price, starts nothing and the price is returned. A picture its check finds a fault in is made once more, so pictures may cost up to twice their price.`,
      ...confirmWords(deps, "make_film", "A step"),
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { filmId: { type: "string" }, step: { type: "string", enum: [...FILM_STEPS] }, ...scopeProps, again: { type: "boolean" }, ...limitProps(deps) },
      required: ["filmId", "step", limit, "idempotencyKey"],
    },
    async run(args, given) {
      const deps = filmDeps(given), key = str(args.idempotencyKey) ?? "", run = requestId("make_film", key, [asked(args)]);
      const answer = (projectId: string, step: FilmStep, jobs: readonly Job[], more: { [key: string]: Json } = {}): { [key: string]: Json } => ({ film: { id: projectId }, step, jobs: jobsOut(jobs), ...more });
      return once(run, () => startGuarded("make_film", args, deps, async () => {
        const step = args.step;
        if (!isFilmStep(step)) throw bad(`step must be one of ${FILM_STEPS.join(", ")}.`);
        const film = await openFilm(deps, await ownFilm(deps, args.filmId)), shotIds = scopeOf(film, args);
        const plan = planFilmStep(film, { step, shotIds, again: args.again === true }, deps.settings.getQa());
        if (plan.waits) throw toolError(plan.waits);
        // Joining the same clips again gives back the cut there is: free, and right after a change to its captions or music.
        if (plan.done && step !== "cut") throw toolError(`${plan.note ?? "There is nothing left to make."}${step === "clips" || step === "pictures" ? " Send again: true to make new ones." : ""}`);
        const env = makeEnv(deps), quote = await quoteFilmStep(env, plan), projectId = film.project.id;
        // HD and the cut are known by the cut and the clips they are made from, so asked for twice they are the same work already.
        const queue = step === "cut" || step === "hd" ? deps.queue : queueFor(deps.queue, run);
        return {
          quote, large: true, times: plan.times, binds: ["make_film", run, ...plan.shots.map((shot) => shot.id)], claim: run, run: { pictures: step === "pictures" ? plan.shots.length : 0 },
          async start() {
            let started: readonly Job[] = [], note = plan.note;
            try { started = await withToolWork(deps.queue, deps.ownerId, "planner", () => startFilmStep({ ...env, queue }, film, plan, run), projectId); } catch (error) {
              // What was queued before something went wrong is being made, and is paid for: the app is told of it, and why the rest is not.
              if (!(await runOf(deps, run)).length) throw error;
              note = `Some of this started and the rest did not: ${said(error)}`;
            }
            const jobs = await runOf(deps, run);
            return answer(projectId, step, [...jobs, ...started.filter((job) => !jobs.some((row) => row.id === job.id))], plain({ shots: step === "cut" || !plan.shots.length ? undefined : plan.shots.map((shot) => shot.index + 1), note: note ?? undefined }) as { [key: string]: Json });
          },
        };
      }, async () => { const jobs = await runOf(deps, run); return jobs.length && isFilmStep(args.step) ? answer(str(args.filmId) ?? "", args.step, jobs, { repeated: true }) : null; }));
    },
  };
}

/** The film tool that only reads, and those that change a plan or make something. None where the build has no Planner. */
export const filmReadTools = (deps: McpDeps): Tool[] => (hasFilms(deps) ? [getTool(deps)] : []);
export const filmSpendTools = (deps: McpDeps): Tool[] => (hasFilms(deps) ? [planTool(deps), editTool(deps), makeTool(deps)] : []);
