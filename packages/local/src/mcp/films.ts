import { castTicked, LOOK_ROOM,
  ASPECT_RATIOS, briefTitle, CLIP_VOICE_PACE, defaultRoleForKind, formatBlocker, GENRES, isAspectRatio, isGenreId, notFound, overrideRoleValue, parseSound, PLAN_TEMPLATES, planLooks, planTemplate, QUALITY_TIERS, readScript, rosterAllows, startPictures, statedLength, STYLE_PACKS, validateShot,
  type CastItem, type FilmModels, type Job, type JobQueue, type ModelOverride, type ModelRole, type PlanPayload, type Project, type ReferenceUse, type Shot,
} from "@riff/core";
import { readFilm, type FilmRead } from "../jobs/film-read.js";
import { FILM_STEPS, filmBusy, filmScenes, planFilmStep, quoteFilmStep, shotsSaid, startFilmStep, type FilmMakeEnv, type FilmStep } from "../jobs/film-steps.js";
import { readGenerateCaps } from "../jobs/generate-caps.js";
import { createEmptyPlannerProject, enqueuePlanJob, formatInputs, isPlaceholderTitle, listPlannerProjects, patchPlannerShot, setPlannerSound, setProjectAspect } from "../jobs/plan-api.js";
import { projectShots } from "../jobs/sequence-api.js";
import { splitPlannerShots } from "../jobs/shot-route.js";
import { addPlannerShot, checkShotPatch, removePlannerShot, renamePlannerProject, setPlannerDefaults } from "../jobs/shot-authoring.js";
import { linesInWords, linesOf, specWithLines, withLinesMarked, wordsWithLines, type SpokenLine } from "../jobs/shot-lines.js";
import { setFilmModels, useShotClip, useShotPicture } from "../jobs/shot-pictures.js";
import { resolveStylePresetId } from "../jobs/style-api.js";
import { withToolWork } from "../jobs/tool-work.js";
import { clientForRole } from "../provider/for-role.js";
import { modelsLine, ownPick, pickModel, standingModel } from "../settings/model-choices.js";
import { quoteJob } from "../usage/quote-job.js";
import { newIdeaOf, onPaper, withoutLastPlan } from "../jobs/last-plan.js";
import { filmOut, isFilmStep, shotOut, stepsOut, wordsNote } from "./film-view.js";
import {
  bad, confirmWords, hasFilms, limitName, limitProps, maySpend, offMessage, ownAsset, ownFilm, pageLimit, plain, qualityOf, quoteEnv, runOf, said, secondsSaid, soon, startGuarded, str, toolError,
  type Json, type McpDeps, type Started, type Tool,
} from "./tool.js";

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
  "Scene 2. The same bakery. Sol swings the tray behind his back.",
  'SOL: "They are now."',
  "One loaf drops and rolls to her feet.",
].join("\n");

/** How to write one, for the app that writes it. */
const SCRIPT_HOW = [
  "The script, or an idea in a few sentences. A script plans best like this.",
  "First, above any scene, what holds for the whole film: who each person is and what they look like, how each sounds (Mara has a low, dry voice.), the feeling, and about how long it runs.",
  "Then its scenes, two or more of them numbered, or any number under screenplay headings such as INT. KITCHEN - NIGHT, each on a line of its own. A text with neither is read as an idea, and Riff may change its words. Each scene says where it is, also when that is the same place, and what is seen and done, in the order it happens: who does what to what, not what they feel. Riff makes one or more shots of a scene; head it Shot 2 and not Scene 2 to keep it a single shot.",
  'A line stands where it is said, on a line of its own, as NAME: "the words", with the name in capitals and the same in every scene; how it is said goes in brackets after the name. Lines are kept word for word, and none are added: a script with no lines is a film with no speech. NARRATOR is heard and not seen.',
  `A shot lasts at least as long as its lines, at about ${CLIP_VOICE_PACE} words a second, so short lines keep a film short. Where the timing matters, give every scene its length after its heading, as in Scene 2 (5s); then the scenes set how long the film runs.`,
  "For a fight, a chase, a match or anything else that moves fast, write each move and never its summary: whose fist, foot or blade, where it lands and what that body does, about one a second. Open and close every scene on a move, not on a line, put everybody who is in a scene into its first sentence, and start a new scene when somebody new arrives.",
  `Example:\n${SCRIPT_EXAMPLE}`,
].join(" ");

/** The kinds of film planned from words and pictures. Those cut from the person's own clips start in the Editor. */
const KINDS = PLAN_TEMPLATES.filter((row) => !row.media.clips);
/** What a kind cannot be planned without, beside its words. */
const kindNeeds = (row: (typeof KINDS)[number]): string[] => [
  row.needs.includes("product") ? "needs a product in cast" : "", row.needs.includes("track") ? "needs track" : "",
  row.media.pictures === "start" ? "needs a picture in cast to open on" : row.media.suits.none === undefined ? "needs pictures in cast" : "",
].filter(Boolean);
const kindSaid = (row: (typeof KINDS)[number]) => `${row.id} (${[row.aspect, row.seconds ? `usually ${row.seconds[0]} to ${row.seconds[1]} s` : "", ...kindNeeds(row)].filter(Boolean).join(", ")}): ${row.idea}`;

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

const linesSchema = { type: "array", description: "Everything said in the shot, in order, word for word. An empty list makes it silent.", items: { type: "object", properties: { who: { type: "string" }, line: { type: "string" }, how: { type: "string", description: "The manner, such as whispered. Left out, it stays as it was." } }, required: ["who", "line"] } } satisfies Json;

/** Quality and model for a whole film, as beside Let it rip in the Planner. `leftOut` says what holds when none is given. */
function modelProps(deps: McpDeps, leftOut: string): Record<string, Json> {
  const env = deps.spend ? { settings: deps.settings, secrets: deps.spend.secrets } : null;
  const clips = env ? modelsLine(env, "videoPreview") : "", pictures = env ? modelsLine(env, "image") : "";
  return {
    quality: { type: "string", enum: [...QUALITY_TIERS], description: "The level of the models its clips and pictures are made on, which decides what they cost. Clips are drafts at every level, and the hd step finishes them. " + leftOut },
    ...(clips ? { model: { type: "string", description: `The clip model by name, whatever the quality. ${clips}` } } : {}),
    ...(pictures ? { pictureModel: { type: "string", description: `The picture model by name, whatever the quality. ${pictures}` } } : {}),
  };
}

/** Whether a model the film was given before can still be made on. One taken off the list since is not, and its work then follows Settings. */
const stillOffered = (deps: McpDeps, role: ModelRole, pick: ModelOverride | undefined): boolean => !pick || rosterAllows(deps.settings.getOfferedRoster(), role, overrideRoleValue(pick));

/** The models a film is asked to be made on, or undefined when nothing is said of them. A role left alone keeps what it had. */
function filmModels(deps: FilmDeps, args: Record<string, unknown>, now: FilmModels | undefined): FilmModels | null | undefined {
  const level = qualityOf(args), model = str(args.model), pictureModel = str(args.pictureModel);
  if (!level && !model && !pictureModel) return undefined;
  const env = { settings: deps.settings, secrets: deps.spend.secrets }, roles = deps.settings.getModelRoles();
  // A model named for one of the two may sit on another level than the one asked for the rest.
  const clips = pickModel(env, "videoPreview", model ? { model } : { quality: level }), pictures = pickModel(env, "image", pictureModel ? { model: pictureModel } : { quality: level });
  const next: FilmModels = { ...(level ? { tier: level } : now?.tier ? { tier: now.tier } : {}) };
  const keep = (role: "videoPreview" | "image", asked: ModelOverride | null, was: ModelOverride | undefined) => (asked ? ownPick(asked, roles[role]) : was && stillOffered(deps, role, was) ? was : null);
  const own = { clips: keep("videoPreview", clips, now?.clips), pictures: keep("image", pictures, now?.pictures) };
  if (own.clips) next.clips = own.clips;
  if (own.pictures) next.pictures = own.pictures;
  return Object.keys(next).length ? next : null;
}

/* plan_film */

type Cast = { uses: ReferenceUse[]; starts: ReferenceUse[]; product: boolean; /** What the script calls each place, by its picture. */ placeNames: Record<string, string> };
const AS = ["person", "product", "place", "start"] as const;

/** The people, things and places the film is made with, from the person's Library: a cast member, a saved set of pictures, or one picture. `was` holds who is in the film already, by the names it knows them by. */
async function castFrom(deps: McpDeps, raw: unknown, kind: string | null, was: readonly CastItem[] = []): Promise<Cast> {
  if (!Array.isArray(raw)) throw bad("cast must be a list.");
  const out: Cast = { uses: [], starts: [], product: false, placeNames: {} };
  for (const [i, row] of raw.entries()) {
    const item = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
    const id = str(item.id), as = str(item.as);
    if (!id) throw bad(`cast[${i}].id is required: a cast member, a set of pictures or one picture, from list_assets.`);
    if (as && !(AS as readonly string[]).includes(as)) throw bad(`cast[${i}].as must be ${AS.join(", ")}.`);
    const mine = <T extends { ownerId: string }>(found: T | null): T | null => (found && found.ownerId === deps.ownerId ? found : null);
    const avatar = mine(await deps.repository.getAvatar(id)), set = avatar ? null : mine(await deps.repository.getReference(id)), picture = avatar || set ? null : mine(await deps.repository.getAsset(id));
    const found = avatar ?? set ?? (picture?.kind === "image" ? picture : null);
    if (!found) throw notFound(`Nobody and no picture in cast[${i}]`);
    const name = (str(item.name) ?? was.find((row) => row.references.some((use) => use.source.id === id))?.name ?? found.name ?? "").slice(0, 60).trim();
    const source: ReferenceUse["source"] = { type: avatar ? "avatar" : set ? "reference" : "asset", id };
    const start = as === "start" || (!as && planTemplate(kind)?.media.pictures === "start" && !avatar);
    if (start && avatar) throw bad(`cast[${i}] is a person. The picture a film opens on is one picture.`);
    const role = as === "product" ? "object" : as === "place" ? "scene" : as || !set ? "identity" : defaultRoleForKind(set.kind);
    if (role === "style") throw bad(`cast[${i}] is a style. Give its id as style.`);
    const use: ReferenceUse = { source, role: start ? "scene" : role, strength: 1, ...(name && !start && role !== "scene" ? { character: name } : {}) };
    if (role === "object") out.product = true;
    if (role === "scene" && name) out.placeNames[id] = name;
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

function planTool(deps: McpDeps): Tool {
  const limit = limitName(deps);
  return {
    name: "plan_film",
    description: [
      "Plan a whole film in Riff's Planner, from a script or from an idea. Write the script yourself where you can, as the script field says: Riff keeps its words, every line word for word, and splits its scenes into shots, each with its camera, length and model. An idea it writes out itself.",
      "Planning makes no picture and no clip. It answers at once: get_film reads the plan when it is ready, edit_plan changes it for nothing, and make_film makes the film.",
      `Give ${limit}, the most planning may cost (estimate with kind: plan gives its price), and an idempotencyKey; the same request with the same key returns the same film. Above ${limit} nothing starts, and the answer says which ${limit} it needs.`,
      ...confirmWords(deps, "plan_film", "A plan"),
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        script: { type: "string", description: SCRIPT_HOW },
        title: { type: "string" },
        kind: { type: "string", enum: KINDS.map((row) => row.id), description: `The kind of film, which sets how it is shot and sounds. The lengths are what each usually runs, not limits. Left out, the words alone decide. ${KINDS.map(kindSaid).join(" ")}` },
        style: { type: "string", description: `How it looks: ${STYLE_PACKS.map((row) => row.id).join(", ")}, or the id of one of the person's own style sets. Left out, it is filmed as live action.` },
        genre: { type: "string", enum: GENRES.map((row) => row.id), description: `Left out, Riff picks the one that fits. Films of ${GENRES.filter((row) => row.craft).map((row) => row.id).join(", ")} are cut between several camera angles inside each clip, on a model that can.` },
        aspectRatio: { type: "string", enum: [...ASPECT_RATIOS], description: "Left out, the shape its kind is made in, else 16:9." },
        seconds: { type: "number", description: "About how long the film runs, where the script does not say." },
        ...modelProps(deps, "Left out, as set in Settings."),
        cast: {
          type: "array", description: "Who and what the film is made with, from list_assets: people, products and places saved there, or any picture. name is what the script calls them. Their pictures decide how they look. Everyone else gets a picture in the pictures step.",
          items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, as: { type: "string", enum: [...AS], description: "person when left out. start: the picture the film opens on, for photo-to-life." } }, required: ["id"] },
        },
        track: { type: "string", description: "A sound from the library: the song a music-video is cut to, or music to lay under any other film." },
        filmId: { type: "string", description: "A film to plan again from this script. Its other choices stay as they are unless given here." },
        replace: { type: "boolean", description: "Needed when that film has shots: the new plan takes the place of them all. Until it is ready, and if it fails, the film stays as it was. Clips already made stay in the library." },
        ...limitProps(deps),
      },
      required: ["script", limit, "idempotencyKey"],
    },
    async run(args, given) {
      const deps = filmDeps(given), { repository, ownerId, settings } = deps;
      const answer = async (jobs: readonly Job[]): Promise<{ [key: string]: Json }> => {
        const { projectId, newIdea } = jobs[0]!.payload as PlanPayload, film = await repository.getProject(projectId);
        if (!film) throw notFound("The film this request planned");
        return { film: { id: film.id, title: newIdea?.title ?? film.title }, jobs: jobsOut(jobs), next: `Riff is writing the plan. Read it with get_film.${newIdea ? " Until it is ready, the film is as it was." : ""}` };
      };
      return startGuarded("plan_film", args, deps, { repeated: answer, prepare: async (run) => {
        const words = str(args.script);
        if (!words) throw bad("script is required.");
        const script = briefOf(words, args.seconds);
        const film = str(args.filmId) ? await ownFilm(deps, args.filmId) : null;
        const kindId = str(args.kind) ?? film?.world.format ?? null;
        if (args.kind !== undefined && !KINDS.some((row) => row.id === args.kind)) throw bad(`kind must be one of ${KINDS.map((row) => row.id).join(", ")}.`);
        const genre = str(args.genre) ?? film?.world.genre ?? null;
        if (args.genre !== undefined && !isGenreId(args.genre)) throw bad(`genre must be one of ${GENRES.map((row) => row.id).join(", ")}.`);
        if (args.aspectRatio !== undefined && !isAspectRatio(args.aspectRatio)) throw bad(`aspectRatio must be one of ${ASPECT_RATIOS.join(", ")}.`);
        const styleAsked = str(args.style), style = styleAsked ? await resolveStylePresetId({ id: styleAsked, repository }) : null;
        const styleSet = style && !STYLE_PACKS.some((row) => row.id === style) ? await repository.getReference(style) : null;
        if (styleAsked && (!style || (styleSet && styleSet.ownerId !== ownerId))) throw bad(`style must be one of ${STYLE_PACKS.map((row) => row.id).join(", ")}, or the id of the person's own style set.`);
        const cast = args.cast === undefined ? null : await castFrom(deps, args.cast, kindId, film?.world.memory?.cast);
        const track = args.track === undefined ? null : await ownAsset(deps, args.track, "audio", "track");
        const models = filmModels(deps, args, film?.world.models);
        const template = planTemplate(kindId), had = film ? formatInputs(film.world) : { product: false, track: false };
        const blocked = formatBlocker(template, { product: cast ? cast.product : had.product, track: Boolean(track) || had.track });
        if (blocked) throw toolError(`${blocked} ${template!.label} films need it: give it in ${/product/i.test(blocked) ? "cast, as: product" : "track"}.`);
        if (template?.media.pictures === "start" && !cast?.starts.length) throw toolError(`${template.label} starts from a picture. Give it in cast, as: start.`);
        const pictured = cast ? cast.uses.length : film?.world.defaults?.references?.length ?? 0;
        if (template && template.media.pictures !== "start" && template.media.suits.none === undefined && !pictured) throw toolError(`${template.label} is made from pictures. Give them in cast.`);
        const shots = film ? await projectShots(repository, film.id) : [];
        const made = shots.filter((shot) => shot.latestGenerationId).length;
        if (shots.length && args.replace !== true) throw toolError(`This film has a plan of ${shots.length} ${shots.length === 1 ? "shot" : "shots"}${made ? `, ${made} with a clip` : ""}. Send replace: true to plan it again, or leave filmId out to start a new film.`);
        // A missing key is said before anything of the film is touched.
        clientForRole({ roles: settings.getModelRoles(), role: "planner", getKey: (kind) => deps.spend.secrets.getText(kind) });
        const looks = planLooks([...(cast?.uses ?? film?.world.defaults?.references ?? []), ...(template ? startPictures(template.media, cast?.starts ?? []) : [])], film?.world.memory);
        const quote = await quoteJob(quoteEnv(deps), { kind: "plan", planReview: true, looks, durationSec: 0, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false });
        return {
          quote, large: true, run: { pictures: [] },
          async start(): Promise<Started> {
            const project = film ?? await createEmptyPlannerProject({ ownerId, repository });
            // A new film whose plan is not queued after all goes again. One that was there is never touched.
            let stray = !film;
            try {
              const job = await withToolWork(deps.queue, ownerId, "planner", async () => {
                // A film planned again is changed on paper: what is chosen here goes with its plan, and the film stays as it was until that is ready.
                const paper = film ? onPaper(repository, withoutLastPlan(film, { short: script })) : null, on = { ownerId, projectId: project.id, repository: paper?.repository ?? repository };
                // A length said above the words is not what the film is about, so it never names it.
                const title = str(args.title) ?? (isPlaceholderTitle(project.title) ? briefTitle(words) : null);
                if (title && title !== project.title) await renamePlannerProject({ ...on, title });
                if (isAspectRatio(args.aspectRatio)) await setProjectAspect({ ...on, aspectRatio: args.aspectRatio });
                const world = (await on.repository.getProject(project.id))!.world;
                if (cast || styleAsked) await setPlannerDefaults({ ...on, references: cast ? cast.uses : world.defaults?.references ?? [], stylePresetId: styleAsked ? style : world.memory?.look.stylePackId ?? null });
                if (track) await setPlannerSound({ ...on, sound: { ...(world.sound ?? {}), music: { assetId: track.id, volume: world.sound?.music?.volume } } });
                if (models !== undefined) await setFilmModels({ ...on, models, settings });
                const starts = template ? startPictures(template.media, cast?.starts ?? []) : [];
                return enqueuePlanJob({
                  ownerId, projectId: project.id, queue: queueFor(deps.queue, run), settings, secrets: deps.spend.secrets, repository, hash: deps.spend.hash,
                  // The picture the film opens on goes into the plan as well as onto its first shot, so the plan is about what it shows.
                  body: { projectId: project.id, short: script, format: kindId, genre, ...(cast && Object.keys(cast.placeNames).length ? { placeNames: cast.placeNames } : {}), ...(film && paper ? { newIdea: newIdeaOf(film, paper.film()) } : {}), ...(starts.length ? { starts, references: [...(cast?.uses ?? []), ...starts] } : {}), groupId: run },
                });
              }, project.id);
              stray = false;
              // The same request was started a moment ago by another process: its film is the answer, not this empty one.
              if (!film && job.payload.projectId !== project.id) await repository.deleteProject(project.id);
              return { jobs: [job], answer: await answer([job]) };
            } catch (error) {
              if (stray) await repository.deleteProject(project.id).catch(() => undefined);
              throw error;
            }
          },
        };
      } });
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
const scopeProps = { shots: { type: "array", items: { type: "number" }, description: "Shots by their numbers." }, scene: { type: "number", description: "One scene by its number, in place of shots." } } satisfies Record<string, Json>;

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
      "Read a film in the Planner: its scenes and shots with their words, spoken lines, seconds and model; how far each picture and clip is, its library id (get_asset opens it) and why one failed; what Riff says about them; captions, end card and music; the joined cut and how to open it; and each step that is left with its price.",
      "With progress: true, only how far it is: ask for that every 15 seconds or so while something is being made. With scene or shots, only those. With no filmId, the person's films, newest first.",
      "The words of a shot are what its clip is made from: what happens, then Riff's directions (Opens with, Motion, Ends with). A shot cut between camera angles lists them there, each with its seconds in square brackets.",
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

const sameLine = (a: SpokenLine, b: SpokenLine) => a.line === b.line && a.who.trim().toLowerCase() === b.who.trim().toLowerCase();
/** Everyone the film knows by name, whose lines are theirs without quotation marks too. */
const speakersOf = (film: FilmRead) => ["Narrator", ...(film.project.world.memory?.cast ?? []).map((item) => item.name)];

/** A new shot before anything is said of it, as `addPlannerShot` makes one. */
const BLANK_SHOT = { prompt: "", durationSec: 4, startFrom: "blank", startImageAssetId: null, cut: "continue", mood: "", lighting: "", framing: "", trimInMs: 0, trimOutMs: null, references: [] } as const;

type People = NonNullable<NonNullable<Shot["spec"]>["subjects"]>;
type Change = { shot: Shot; patch: Record<string, unknown>; picture?: string | null; take?: string; hardCut: boolean; /** Who of the film's cast is in it, in place of whoever was. */ cast?: ReadonlyArray<{ id: string; name: string }>; /** Sets how its people look, on the shot as it is when it is saved: a change to the shot before may have moved them since. */ looks?: (people: People) => People };

/** How people look in one shot, where that is not as usual. What is left out stays, and an empty one is taken back. */
function looksFor(raw: unknown, shot: Shot, carriesOn: boolean, at: string): (people: People) => People {
  if (!Array.isArray(raw)) throw bad(`${at}.looks must be a list of { who, start, end }.`);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const given = raw.map((row, i) => {
    const item = row && typeof row === "object" ? (row as Record<string, unknown>) : {}, who = str(item.who), here = shot.spec?.subjects ?? [];
    if (!who) throw bad(`${at}.looks[${i}] needs who.`);
    if (!here.some((person) => same(person.label, who))) throw bad(`${at}.looks[${i}]: ${who} is not in shot ${shot.index + 1}.${here.length ? ` In it: ${here.map((person) => person.label).join(", ")}.` : ""}`);
    for (const key of ["start", "end"] as const) if (item[key] !== undefined && typeof item[key] !== "string") throw bad(`${at}.looks[${i}].${key} must be words, or empty for their usual look.`);
    const [start, end] = [item.start, item.end].map((look) => (typeof look === "string" ? look.replace(/\s+/g, " ").trim() : undefined));
    for (const look of [start, end]) if (look && look.length > LOOK_ROOM) throw bad(`${at}.looks[${i}] is too long. Use up to ${LOOK_ROOM} characters.`);
    if (carriesOn && start !== undefined) throw toolError(`Shot ${shot.index + 1} carries on from shot ${shot.index}, so ${who} starts as that one leaves them. Set it as end in shot ${shot.index}, or send cut: hard.`);
    return { who, start, end };
  });
  return (people) => people.map((person) => {
    const set = given.find((row) => same(row.who, person.label));
    if (!set) return person;
    const { changed, turns, ...rest } = { ...person, ...(set.start !== undefined ? { changed: set.start } : {}), ...(set.end !== undefined ? { turns: set.end } : {}) };
    return { ...rest, ...(changed ? { changed } : {}), ...(turns ? { turns } : {}) };
  });
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** What is attached to a shot, less the pictures of the film's cast: they follow who is in it, as when a person ticks the Cast. */
function withoutCast(references: Shot["references"], film: FilmRead): Shot["references"] {
  const theirs = new Set((film.project.world.memory?.cast ?? []).flatMap((item) => item.references.map((use) => `${use.source.type}:${use.source.id}`)));
  return references.filter((use) => !theirs.has(`${use.source.type}:${use.source.id}`));
}
/** Who of the film's cast a shot shows, by name. Somebody always in the film stays in it. */
function peopleFor(raw: unknown, film: FilmRead, at: string): Array<{ id: string; name: string }> {
  if (!Array.isArray(raw) || raw.some((name) => !str(name))) throw bad(`${at}.people must be a list of names, or an empty list for nobody.`);
  const cast = film.project.world.memory?.cast ?? [], names = raw.map((name) => str(name)!), stranger = names.find((name) => !cast.some((item) => sameName(item.name, name)));
  if (stranger) throw bad(`${at}.people: ${stranger} is not in this film's cast.${cast.length ? ` In it: ${cast.map((item) => item.name).join(", ")}. Whoever is in one shot alone is said in its words.` : ""}`);
  return cast.filter((item) => item.pin === "always" || names.some((name) => sameName(item.name, name))).map(({ id, name }) => ({ id, name }));
}

/** The place a shot's words open on, as a script heads it: "Exterior, pond, night." */
const placeSaid = (words: string) => { const first = words.trim().split("\n")[0]!; return /^\s*(?:int|ext|interior|exterior)\b/i.test(first) ? first.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() : null; };
const lightSaid = (words: string) => /\b(?:Scene lighting|Lighting): ([^\n]*)/.exec(words)?.[1]?.trim() ?? null;
/**
 * Whether new words are somewhere else, or in another light, than the ones they take the place of. The mood and the light that were
 * set beside those go with them: a shot rewritten from a bridge by day to a pond at night was still sent "Mood: playful. Lighting: hard."
 */
const isElsewhere = (was: string, now: string) => (placeSaid(now) !== null && placeSaid(now) !== placeSaid(was)) || (lightSaid(now) !== null && lightSaid(now) !== lightSaid(was));

/** One shot's changes, checked whole before anything is saved. */
async function changeFor(deps: FilmDeps, film: FilmRead, shot: Shot, row: Record<string, unknown>, at: string): Promise<Change> {
  const patch: Record<string, unknown> = {}, spec = (shot.spec ?? {}) as Record<string, unknown>, was = linesOf(shot);
  const given = row.words === undefined ? null : str(row.words);
  if (row.words !== undefined && !given) throw bad(`${at}.words is empty.`);
  // A line keeps how it was said unless that is given: the line itself where it stands, else the one it takes the place of.
  const lines = row.lines === undefined ? null : spokenLines(row.lines, `${at}.lines`).map((line, i) => {
    const old = was.find((old) => old.line === line.line) ?? (was[i]?.who.toLowerCase() === line.who.toLowerCase() ? was[i] : undefined);
    return line.delivery || !old?.delivery ? line : { ...line, delivery: old.delivery };
  });
  let next = spec;
  const words = given && lines ? withLinesMarked(given, lines) : given;
  if (words) {
    patch.prompt = words;
    if (isElsewhere(shot.prompt, words)) Object.assign(patch, { mood: "", lighting: "", ...(shot.references.some((use) => use.role === "scene") ? { references: shot.references.filter((use) => use.role !== "scene") } : {}) });
    const said = linesInWords(words, was, speakersOf(film)), stray = lines ? said.find((own) => !lines.some((line) => sameLine(line, own))) : undefined;
    if (stray) throw bad(`${at}.words has ${stray.who} say a line that ${at}.lines leaves out. Give it in both, or in neither.`);
    // The lines in new words are all that is said. Words with none leave what is said as it was.
    const dialogue = lines ?? (said.length ? said : was);
    if (dialogue.length || was.length) next = specWithLines(shot.spec, was, dialogue) as Record<string, unknown>;
  } else if (lines) {
    const told = wordsWithLines(shot.prompt, was, lines);
    if (told === null) throw toolError(`Shot ${shot.index + 1} says that line inside a sentence of its words. Give words as well, with the sentence rewritten.`);
    patch.prompt = told;
    next = specWithLines(shot.spec, was, lines) as Record<string, unknown>;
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
  validateShot({ ...shot, ...out.patch } as Shot);
  if (row.people !== undefined) {
    out.cast = peopleFor(row.people, film, at);
    out.patch.references = withoutCast(shot.references, film);
  }
  if (row.looks !== undefined) out.looks = looksFor(row.looks, out.cast ? { ...shot, spec: { ...shot.spec, subjects: castTicked(shot.spec?.subjects, out.cast) } } as Shot : shot, shot.index > 0 && (row.cut ?? shot.cut) === "continue", at);
  if (row.endPicture !== undefined) out.patch.endImageAssetId = str(row.endPicture) ? (await ownAsset(deps, row.endPicture, "image", `${at}.endPicture`)).id : null;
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
      "Change a film's plan, for nothing: what a shot says and shows, its length, model or cut, shots added or taken out, and the film's own quality, models, captions, end card and music. Nothing is made: a clip that is there stays as it is until its shot is made again. All of the changes are saved, or none where one of them is wrong.",
      "Name shots by their numbers in get_film. After shots are added or taken out the rest are numbered again, so read the film again before the next change.",
      "Give lines alone to change what is said, and words alone to change what happens. words takes the place of all of the shot's words, Riff's directions in them included, so keep the parts that still hold; lines written in them are then all that is said, and with none what is said stays. Set a line as a script does, in quotation marks after the name (IVO: \"He did not!\"), above all where the action goes on after it. How somebody looks who has changed is in looks, and stays when the words change.",
      "While something of the film is being made its shots and models stay as they are; its title, captions, end card and music can change. The answer has each changed shot as it is now, with what Riff says about its length and model, and the new prices. Where a note says a shot has more words than fit on its model, send shorter ones, or Riff shortens them itself.",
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
              shot: { type: "number" }, words: { type: "string" }, lines: linesSchema, seconds: { type: "number", description: "Stays as it is when the lines change, unless given." },
              model: { type: "string", description: 'A clip model by name for this shot alone, or "film" to follow the film\'s.' }, cut: { type: "string", enum: ["hard", "continue"], description: "How it starts: continue, on the last frame of the shot before." },
              people: { type: "array", items: { type: "string" }, description: "Everybody of the film's cast who is seen in it, by name, in place of whoever get_film lists. An empty list is nobody. New words do not change it, so give it when they put somebody in or leave somebody out: whoever is listed has their picture sent and is drawn." },
              looks: { type: "array", description: "How somebody in it looks where that is not as usual: another form, a costume, a glow. Their face still comes from their own picture. start is in its first frame, end is what they turn into by its last. Say all of a look (build, skin, hair, clothes). Empty words take it back; what is left out stays.", items: { type: "object", properties: { who: { type: "string" }, start: { type: "string" }, end: { type: "string" } }, required: ["who"] } },
              take: { type: "string", description: "The jobId of another clip of this shot, listed under others in get_film, to use in place of the one it has." },
              picture: { type: "string", description: "The id of another picture of this shot, or of one from the library, for its clip to start from." }, endPicture: { type: "string", description: "The id of a picture for its clip to end on, where its model takes one. The next shot's own picture joins the two, and whoever's face it shows keeps it. Empty for none." }, remove: { type: "boolean" },
              split: { type: "boolean", description: "Part a shot that is too long for its model into shots it can make, where it cuts already. On its own, with no other change to that shot." },
            },
            required: ["shot"],
          },
        },
        add: { type: "array", items: { type: "object", properties: { after: { type: "number", description: "The number of the shot it follows; 0 puts it first." }, words: { type: "string" }, lines: linesSchema, seconds: { type: "number" }, cut: { type: "string", enum: ["hard", "continue"] } }, required: ["after", "words"] } },
        title: { type: "string" },
        ...modelProps(deps, "Left out, they stay as they are."),
        captions: { type: "boolean", description: "Whether spoken lines show on the cut." },
        endCard: { type: "string", description: "The line the cut ends on; empty for none." },
        music: { type: "string", description: 'A sound from the library to lay under the cut, "make" for a bed Riff makes to suit the film (priced as its own step), or "none".' },
      },
      required: ["filmId"],
    },
    async run(args, given) {
      const deps = filmDeps(given);
      if (!maySpend(deps)) throw toolError(offMessage(deps));
      const { ownerId, repository, settings } = deps;
      const film = await openFilm(deps, await ownFilm(deps, args.filmId)), projectId = film.project.id;
      if (film.jobs.some((job) => job.kind === "plan" && !(job.payload as PlanPayload).mode && (job.status === "queued" || job.status === "running"))) throw toolError("This film is being planned. Read it with get_film when that is done, then change it.");
      // What a step makes next starts by itself, from the shots and models as they are then: a shot put in now would be made unasked, at a price nobody was shown.
      if ([args.shots, args.add, args.quality, args.model, args.pictureModel].some((given) => given !== undefined) && filmBusy(film)) throw toolError("Riff is still making something for this film, from its shots and models as they are. Wait until it is done, or stop it with cancel_job, then change them. Title, captions, end card and music can change now.");
      // Everything is checked before anything is saved, so a mistake in one shot never leaves the plan half changed.
      const rows = args.shots === undefined ? [] : args.shots, extra = args.add === undefined ? [] : args.add;
      if (!Array.isArray(rows) || !Array.isArray(extra)) throw bad("shots and add must be lists.");
      const record = (row: unknown) => (row && typeof row === "object" ? (row as Record<string, unknown>) : {});
      const removed: Shot[] = [], changes: Change[] = [], parted: Shot[] = [];
      for (const [i, raw] of rows.entries()) {
        const row = record(raw), shot = shotAt(film.shots, row.shot, `shots[${i}].shot`);
        if (removed.includes(shot) || parted.includes(shot) || changes.some((change) => change.shot.id === shot.id)) throw bad(`Shot ${shot.index + 1} is in shots twice. Give all its changes together.`);
        if (row.split === true) {
          if (Object.keys(row).some((key) => key !== "shot" && key !== "split")) throw bad(`shots[${i}].split goes alone. Split the shot first, read the film again, then change its parts.`);
          if (!film.routing.problems.some((problem) => problem.shotId === shot.id && problem.parts)) throw toolError(`Shot ${shot.index + 1} cannot be split: only a shot that get_film says is too long for its model, and that cuts between angles, is parted this way.`);
          parted.push(shot);
        } else if (row.remove === true) removed.push(shot); else changes.push(await changeFor(deps, film, shot, row, `shots[${i}]`));
      }
      const added = extra.map((raw, i) => {
        const row = record(raw), given = str(row.words), after = row.after;
        if (!given) throw bad(`add[${i}].words is required.`);
        if (typeof after !== "number" || !Number.isInteger(after) || after < 0 || after > film.shots.length) throw bad(`add[${i}].after must be 0 to ${film.shots.length}.`);
        const own = row.lines === undefined ? null : spokenLines(row.lines, `add[${i}].lines`), words = own ? withLinesMarked(given, own) : given;
        const said = linesInWords(words, [], speakersOf(film)), lines = own ?? said;
        const stray = said.find((row) => !lines.some((line) => sameLine(line, row)));
        if (stray) throw bad(`add[${i}].words has ${stray.who} say a line that add[${i}].lines leaves out. Give it in both, or in neither.`);
        const patch = checkShotPatch({ cut: row.cut ?? "hard", ...(row.seconds !== undefined ? { durationSec: row.seconds } : {}) });
        validateShot({ ...BLANK_SHOT, prompt: words, ...patch } as Shot);
        return { after, words, patch, lines };
      });
      const models = filmModels(deps, args, film.project.world.models), before = film.project.world.models;
      const modelsGone = models === undefined ? [] : [...(stillOffered(deps, "videoPreview", before?.clips) || args.model !== undefined || args.quality !== undefined ? [] : ["clips"]), ...(stillOffered(deps, "image", before?.pictures) || args.pictureModel !== undefined || args.quality !== undefined ? [] : ["pictures"])];
      const music = args.music === undefined ? undefined : str(args.music)?.toLowerCase() === "make" ? "make" : ["none", undefined].includes(str(args.music)?.toLowerCase()) ? null : (await ownAsset(deps, args.music, "audio", "music")).id;
      if (args.captions !== undefined && typeof args.captions !== "boolean") throw bad("captions must be true or false.");
      if (args.endCard !== undefined && typeof args.endCard !== "string") throw bad("endCard must be the words of the card, or empty for none.");
      const soundAsked = music !== undefined || args.captions !== undefined || args.endCard !== undefined;
      // Music deleted from the library since would stop every other change to the film's sound. It is silent already, so it goes.
      const musicGone = film.sound.musicGone === true && soundAsked && music === undefined;
      const sound = {
        ...(film.project.world.sound ?? {}), ...(musicGone ? { music: null } : {}), ...(args.captions !== undefined ? { captions: args.captions } : {}), ...(args.endCard !== undefined ? { endCard: args.endCard } : {}),
        ...(music === undefined ? {} : music === "make" ? { music: null, makeMusic: true } : { music: music ? { assetId: music } : null, makeMusic: false }),
      };
      const card = typeof args.endCard === "string" ? args.endCard.replace(/\s+/g, " ").trim() : "", kept = parseSound(sound)?.endCard ?? "";
      if (card && kept !== card) throw bad(`endCard is too long. This much of it fits: ${kept}`);
      if (!changes.length && !removed.length && !parted.length && !added.length && models === undefined && !soundAsked && !str(args.title)) throw bad("Give shots, add, or a setting of the film to change.");

      const touched = new Set<string>(), stale: Shot[] = [];
      for (const { shot, patch, picture, take, hardCut, looks, cast } of changes) {
        if (looks || cast || patch.spec) {
          const now = (await repository.getShot(shot.id))?.spec, people = cast ? castTicked(now?.subjects, cast) : now?.subjects ?? [];
          patch.spec = { ...((patch.spec ?? now) as object), subjects: looks ? looks(people) : people };
        }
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
        await patchPlannerShot({ ownerId, projectId, shotId: made.id, patch: { ...row.patch, references: withoutCast(made.references, film), ...(at === 0 ? { cut: "hard" as const } : {}), ...(row.lines.length ? { spec: { ...(made.spec ?? {}), sound: { dialogue: row.lines } } } : {}) }, repository });
        last.set(row.after, made.id); touched.add(made.id);
      }
      if (parted.length) {
        const were = new Set((await repository.listShots(projectId, { limit: 200 })).items.map((shot) => shot.id)), env = makeEnv(deps);
        const { shots: whole } = await splitPlannerShots({ settings, secrets: env.secrets, repository, storage: env.getStorage(), dataDir: env.dataDir, ownerId, projectId, shotIds: parted.map((shot) => shot.id) });
        for (const shot of whole) if (!were.has(shot.id) || parted.some((row) => row.id === shot.id)) touched.add(shot.id);
      }
      if (str(args.title)) await renamePlannerProject({ ownerId, projectId, title: args.title, repository });
      if (models !== undefined) await setFilmModels({ ownerId, projectId, models, settings, repository });
      if (soundAsked) await setPlannerSound({ ownerId, projectId, sound, repository });

      const now = await openFilm(deps, await ownFilm(deps, projectId));
      const again = now.shots.filter((shot) => stale.some((row) => row.id === shot.id));
      // A shot that carries on starts on the last frame of the one before it, which is another shot now.
      const shotBefore = (list: readonly Shot[], id: string) => list[list.findIndex((shot) => shot.id === id) - 1]?.id;
      // The film's model reaches shots nobody named. They are not listed as changed, so what that does to their words is said here.
      const unnamed = now.shots.filter((shot) => !touched.has(shot.id) && now.routing.rooms[shot.id] !== film.routing.rooms[shot.id]);
      const loose = now.shots.filter((shot) => shot.index > 0 && shot.cut === "continue" && film.shots.some((row) => row.id === shot.id && row.cut === "continue") && shotBefore(film.shots, shot.id) !== shotBefore(now.shots, shot.id));
      return plain({
        film: { id: projectId, title: now.project.title, shots: now.shots.length, seconds: now.shots.reduce((sum, shot) => sum + shot.durationSec, 0) },
        changed: now.shots.filter((shot) => touched.has(shot.id)).map((shot) => shotOut(deps, now, shot, { words: true })),
        note: [
          musicGone ? "The music this film had is not in the library any more, so its cut has none now." : "",
          ...modelsGone.map((what) => `The model this film's ${what} were made on is not offered any more, so they follow Settings now.`),
          again.length ? `${shotsSaid(again)} ${again.length === 1 ? "has a clip" : "have clips"} from before this change. Make ${again.length === 1 ? "it" : "them"} again with make_film: step clips, shots [${again.map((shot) => shot.index + 1).join(", ")}] and again: true.` : "",
          ...unnamed.map((shot) => wordsNote(now, shot)),
          loose.length ? `${shotsSaid(loose)} carried on from a shot that is not before ${loose.length === 1 ? "it" : "them"} now. Send cut: hard to start ${loose.length === 1 ? "it" : "them"} afresh.` : "",
        ].filter(Boolean).join(" ") || undefined,
        steps: await stepsOut(deps, now),
      });
    },
  };
}

/* make_film */

const STEP_SAYS: Record<FilmStep, string> = {
  pictures: "pictures: the picture each shot starts from; people with none of their own get one first, so they look the same in every shot",
  clips: "clips: the draft clips, their lines spoken in them",
  sounds: "sounds: ambience and effects for clips with none of their own",
  music: "music: the bed edit_plan asked for",
  cut: "cut: joins the clips, with their sound, captions and end card; free",
  hd: "hd: makes each clip of that cut once more in HD, as a new take, and joins them; asked for later, only what changed",
};

function makeTool(deps: McpDeps): Tool {
  const limit = limitName(deps);
  return {
    name: "make_film",
    description: [
      `Make a planned film, one step at a time. ${FILM_STEPS.map((step) => STEP_SAYS[step]).join(". ")}.`,
      "Go in that order, and show the person what each step made before the next, above all the cut before hd: asking for hd says yes to that cut. A step makes what is missing for the whole film; pictures, clips and hd also take shots (their numbers) or one scene. again: true makes it once more: a new clip takes the old one's place, and a new picture waits beside the old one until edit_plan puts it in. A shot that carries on from the one before waits for it by itself. It answers at once: follow it with get_film, progress: true.",
      `Give ${limit}, the most the step may cost, and an idempotencyKey. get_film gives each step's price with its checks, and upTo where parts of it may have to be made or checked again: give upTo where there is one. Above ${limit}, or with no listed price, nothing starts and the answer says which ${limit} it needs. The same request sent again with the same key is the same work, never made or paid for twice.`,
      ...confirmWords(deps, "make_film", "A step"),
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { filmId: { type: "string" }, step: { type: "string", enum: [...FILM_STEPS] }, ...scopeProps, again: { type: "boolean", description: "For pictures and clips that are there already." }, ...limitProps(deps) },
      required: ["filmId", "step", limit, "idempotencyKey"],
    },
    async run(args, given) {
      const deps = filmDeps(given);
      const answer = (projectId: string, step: FilmStep, jobs: readonly Job[], more: { [key: string]: Json } = {}): { [key: string]: Json } => ({ film: { id: projectId }, step, jobs: jobsOut(jobs), ...more });
      return startGuarded("make_film", args, deps, { repeated: (jobs) => answer(str(args.filmId) ?? "", args.step as FilmStep, jobs), prepare: async (run) => {
        const step = args.step;
        if (!isFilmStep(step)) throw bad(`step must be one of ${FILM_STEPS.join(", ")}.`);
        const film = await openFilm(deps, await ownFilm(deps, args.filmId)), shotIds = scopeOf(film, args);
        if (shotIds && (step === "sounds" || step === "music" || step === "cut")) throw bad(`${step} is for the whole film: leave out shots and scene.`);
        const plan = planFilmStep(film, { step, shotIds, again: args.again === true }, deps.settings.getQa());
        if (plan.waits) throw toolError(plan.waits);
        // Joining the same clips again gives back the cut there is: free, and right after a change to its captions or music.
        if (plan.done && step !== "cut") throw toolError(`${plan.note ?? "There is nothing left to make."}${step === "clips" || step === "pictures" ? " Send again: true to make new ones." : ""}`);
        const env = makeEnv(deps), { quote, parts, most } = await quoteFilmStep(env, plan, true), projectId = film.project.id;
        // HD and the cut are known by the cut and the clips they are made from, so asked for twice they are the same work already.
        const queue = step === "cut" || step === "hd" ? deps.queue : queueFor(deps.queue, run);
        return {
          quote, most, large: true, binds: plan.shots.map((shot) => shot.id), run: { pictures: step === "pictures" ? plan.quotes.map((query, i) => ({ count: query.count, quote: parts[i]! })) : [] },
          async start(): Promise<Started> {
            let started: readonly Job[] = [], note = plan.note;
            try { started = await withToolWork(deps.queue, deps.ownerId, "planner", () => startFilmStep({ ...env, queue }, film, plan, run), projectId); } catch (error) {
              // What was queued before something went wrong is being made, and is paid for: the app is told of it, and why the rest is not.
              if (!(await runOf(deps, run)).length) throw error;
              note = `Some of this started and the rest did not: ${said(error)}`;
            }
            const own = await runOf(deps, run), jobs = [...own, ...started.filter((job) => !own.some((row) => row.id === job.id))];
            return { jobs, answer: answer(projectId, step, jobs, plain({ shots: step === "cut" || !plan.shots.length ? undefined : plan.shots.map((shot) => shot.index + 1), note: note ?? undefined }) as { [key: string]: Json }) };
          },
        };
      } });
    },
  };
}

/** The film tool that only reads, and those that change a plan or make something. None where the build has no Planner. */
export const filmReadTools = (deps: McpDeps): Tool[] => (hasFilms(deps) ? [getTool(deps)] : []);
export const filmSpendTools = (deps: McpDeps): Tool[] => (hasFilms(deps) ? [planTool(deps), editTool(deps), makeTool(deps)] : []);
