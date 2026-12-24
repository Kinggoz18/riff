import { clipsQuote, combineEstimates, END_CARD_ID, filmCut, invalidInput, isBlockedShot, LOCAL_FIX, musicQuote, picturesQuote, planHd, planTemplate, scriptPieces, scriptRows, soundsQuote, type EditPayload, type Estimate, type HashFactory, type ImagePayload, type ImageResult, type Job, type Project, type Shot, type StitchPayload, type VideoPayload } from "@riff/core";
import type { AgentLog } from "../ledger/agent-log.js";
import type { GateStore } from "../ledger/gates.js";
import type { Ledger } from "../ledger/reservations.js";
import { useTake } from "../qa/keep.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { quoteJob, type JobQuoteQuery, type QuoteEnv } from "../usage/quote-job.js";
import type { VoiceStore } from "../voice/voice-store.js";
import { castWithoutPictures } from "./cast-sheets.js";
import { keepApprovedVoices } from "./cast-voice.js";
import { draftModelOf, type FilmEnv, type FilmRead } from "./film-read.js";
import { enqueueRenderScope } from "./plan-api.js";
import { enqueuePlannerEffects, enqueuePlannerMusic } from "./planner-sound.js";
import { draftTakesLastFrame, enqueueMissingPictures, enqueueShotPicture, isProductHero, needsShotPicture, placeOf, takesPicture } from "./shot-pictures.js";
import { enqueuePlannerHd, enqueueStitchJob } from "./stitch-api.js";

/**
 * The steps that take a planned film to its finished cut, in the order the Planner's screen takes them. An app that makes a
 * film by asking for one step at a time reads here what each would make, what it waits for and what its price is asked with,
 * and starts it here: through the same functions as the screen, so there is one way a film is made.
 */
export const FILM_STEPS = ["pictures", "clips", "sounds", "music", "cut", "hd"] as const;
export type FilmStep = (typeof FILM_STEPS)[number];

/** One step, for the whole film or for some of its shots. `again` makes once more what is there already. */
export type FilmStepAsk = { step: FilmStep; shotIds?: readonly string[] | null; again?: boolean };

export type FilmStepPlan = FilmStepAsk & {
  /** The shots it makes something for, in the film's order. Sounds and music are for the cut, and name none. */
  shots: Shot[];
  /** Nothing is left for it to make. */
  done: boolean;
  /** Why it cannot start now, in plain words. Null when it can. */
  waits: string | null;
  /** What to know before starting it. */
  note: string | null;
  quotes: JobQuoteQuery[];
  /**
   * The most times over its price it may come to. A picture its check finds a fault in is made once more, and a draft that fails
   * its check is made again as often as Settings allow: neither is known before it happens.
   */
  times: number;
};

/** The most times a draft clip may be made: once, and again as often as Settings allow for one that fails its check. */
export const clipTakes = (checks: Pick<ReturnType<SettingsStore["getQa"]>, "autoReshoot" | "maxReshoots">): number => (checks.autoReshoot ? 1 + checks.maxReshoots : 1);

const ASK = { durationSec: 4, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false } as const;

/** "Shot 2", "Shots 1, 3 and 4". */
export function shotsSaid(shots: ReadonlyArray<{ index: number }>): string {
  const n = shots.map((shot) => shot.index + 1);
  return n.length === 1 ? `Shot ${n[0]}` : `Shots ${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;
}

const isWorking = (job: { status: string }) => job.status === "queued" || job.status === "running";
/**
 * How long after a picture, a clip or a sound ends its film still counts as being made. A step's next job is queued by the one
 * that ended, a moment later: an app that asks in that moment would be told the film is ready, and ask for work already on its
 * way. A job that is known to start another has longer, since what it made is read from storage first, which can be far away.
 */
const HANDS_ON_MS = 3_000, LEADS_ON_MS = 30_000;
const HANDS_ON: ReadonlySet<string> = new Set(["image", "video", "edit"]);
type FilmJob = FilmRead["jobs"][number];
/**
 * Whether another job starts by itself once this one is done: the shot that carries on from it, the shots' pictures after the
 * cast's, a picture made again for its fault, an HD run's next clip or its cut, or the cut of mouths newly synced.
 */
function leadsOn(job: FilmJob): boolean {
  if (job.status !== "succeeded") return false;
  if (job.kind === "video") {
    const { thenShotId, hdRun, shotId } = job.payload as Partial<VideoPayload>;
    return hdRun ? hdRun.shots.slice(hdRun.shots.findIndex((row) => row.shotId === shotId) + 1).some((row) => !row.kept && !row.within && !row.left) || !hdRun.shots.some((row) => row.left) : Boolean(thenShotId);
  }
  if (job.kind === "image") {
    const p = job.payload as Partial<ImagePayload>, made = job.result as ImageResult | null;
    return Boolean(p.castSheet?.then || p.placeLead || (!p.replaces && (made?.check?.faults?.length || made?.split)));
  }
  return job.kind === "edit" && (job.payload as Partial<EditPayload>).planner?.use === "lipsync";
}
/** Whether anything of the film is being made or checked now, or is about to be. */
export function filmBusy(film: Pick<FilmRead, "jobs">, now = Date.now()): boolean {
  const since = (at: string) => film.jobs.some((job) => job.createdAt >= at);
  return film.jobs.some((job) => {
    if (isWorking(job) || job.qa?.status === "running") return true;
    if (!HANDS_ON.has(job.kind) || job.status === "cancelled" || !job.finishedAt) return false;
    const ago = now - Date.parse(job.finishedAt);
    return ago < HANDS_ON_MS || (ago < LEADS_ON_MS && leadsOn(job) && !since(job.finishedAt));
  });
}

/** The clips speak and sound by themselves, or stay silent and get their sound afterwards. */
const speaks = (film: FilmRead) => film.sound.talking === "native";

/** Shots one person on screen speaks in, in a film whose voices are made apart: those are lip synced. */
function talkingAlone(shot: Shot): boolean {
  const who = (shot.spec?.sound?.dialogue ?? []).map((row) => row.who.trim().toLowerCase());
  return new Set(who).size === 1 && who[0] !== "narrator";
}

/**
 * Why clips of these shots cannot be started as they are asked for, where shots carry on from one to the next; null when they
 * can. A shot starts on the last frame of the one before it, so that one comes first, and a run that is made goes on through
 * every shot after it that carries on: one of them left out would be made again unasked.
 */
function brokenRun(make: readonly Shot[], shots: readonly Shot[]): string | null {
  const ids = new Set(make.map((shot) => shot.id)), goesOn = (shot: Shot | undefined) => Boolean(shot) && shot!.index > 0 && shot!.cut === "continue";
  for (const shot of make) {
    const before = shots[shot.index - 1], n = shot.index + 1;
    if (goesOn(shot) && ids.has(before!.id)) continue;
    if (goesOn(shot) && !shot.startImageAssetId && !before!.latestGenerationId) return `Shot ${n} carries on from shot ${n - 1}, which has no clip yet. Make shot ${n - 1} first, or both together.`;
    let next = shot.index + 1;
    while (goesOn(shots[next]) && ids.has(shots[next]!.id)) next += 1;
    if (next === shot.index + 1 || !goesOn(shots[next])) continue;
    let last = next;
    while (goesOn(shots[last + 1])) last += 1;
    return `Shot ${next + 1} carries on from shot ${next}, so it is made again with it. Ask for shots ${n} to ${last + 1} together with again: true, or give shot ${next + 1} cut: hard.`;
  }
  return null;
}

/**
 * Whether the captions, the end card or the music chosen for the film are other than the ones on this cut, which holds them as
 * they were when it was joined. Sound made for the film since is known by when it was made.
 */
function chosenSince(film: FilmRead, cut: Pick<Job, "payload">): boolean {
  const { clips = [], mix, music: tracks = [] } = (cut.payload ?? {}) as Partial<StitchPayload>, { sound, project } = film;
  const texts = clips.flatMap((clip) => clip.texts ?? []), spoken = mix?.spoken ?? [];
  const captioned = texts.some((row) => row.id !== END_CARD_ID) || spoken.some((row) => row.caption !== false);
  // With captions on, a cut has some only where something is said that they can be placed on.
  const captions = sound.captions ?? planTemplate(project.world.format)?.captions ?? false;
  if (captions ? !captioned && (spoken.length > 0 || tracks.some((row) => row.role === "voice")) : captioned) return true;
  if ((texts.find((row) => row.id === END_CARD_ID)?.text ?? "") !== (sound.endCard ?? "").trim()) return true;
  return !sound.makeMusic && !sound.musicGone && (tracks.find((row) => row.id.startsWith("music"))?.assetId ?? null) !== (sound.music?.assetId ?? null);
}

/** What a cut is without that the film has now: sound made since it was joined, or what was chosen for it since. Null when it has it all. */
function cutLacks(film: FilmRead, cut: FilmJob): string | null {
  const since = cut.createdAt;
  if (film.jobs.some((job) => job.kind === "edit" && job.status === "succeeded" && Boolean((job.payload as { planner?: unknown }).planner) && (job.finishedAt ?? job.createdAt) > since)) return "New sound was made since the last cut.";
  return chosenSince(film, cut) ? "The captions, end card or music changed since the last cut." : null;
}

/**
 * The joined cut of the clips the shots use now, and what it lacks. Of several joined from the same clips it is the newest that
 * lacks nothing: a caption turned off again is the cut joined before it was turned on, which joining again gives back.
 */
export function cutNow(film: FilmRead): ReturnType<typeof filmCut<FilmJob>> & { lacks: string | null } {
  const newest = filmCut(film.shots, film.jobs);
  let jobs = film.jobs;
  for (let cut = newest; cut.current; cut = filmCut(film.shots, jobs)) {
    const tried = cut.current;
    if (!cutLacks(film, tried)) return { ...cut, lacks: null };
    jobs = jobs.filter((job) => job !== tried);
  }
  return { ...newest, lacks: newest.current && cutLacks(film, newest.current) };
}

/** What a step would make of the film as it is now. */
export function planFilmStep(film: FilmRead, ask: FilmStepAsk, checks: Pick<ReturnType<SettingsStore["getQa"]>, "autoReshoot" | "maxReshoots">): FilmStepPlan {
  const { shots, project } = film;
  const only = ask.shotIds?.length ? new Set(ask.shotIds) : null;
  const scope = shots.filter((shot) => !only || only.has(shot.id));
  const plan = (row: Partial<FilmStepPlan>): FilmStepPlan => {
    const out: FilmStepPlan = { ...ask, shots: [], done: false, waits: null, note: null, quotes: [], times: 1, ...row };
    const held = out.done || out.waits ? null
      : filmBusy(film) ? "Riff is still making something for this film. Wait until it is done, or stop it."
      : film.film.gate && !film.film.approved && (ask.step === "pictures" || ask.step === "clips") ? "The person asked to approve this film before anything is made. They watch it in Riff's Planner, in Watch, then choose Approve the film."
      : null;
    return held ? { ...out, waits: held } : out;
  };
  if (!shots.length) return plan({ waits: "This film has no shots yet. Plan it first." });
  const clipless = shots.filter((shot) => !shot.latestGenerationId);
  const needsClips = clipless.length ? `${shotsSaid(clipless)} ${clipless.length === 1 ? "has" : "have"} no clip yet. Make the clips first.` : null;
  switch (ask.step) {
    case "pictures": {
      const memory = project.world.memory;
      const model = project.world.models?.pictures ?? null;
      const hasReferences = Boolean(memory?.cast.some((item) => item.references.length) || memory?.sceneReferences.length);
      // A picture is drawn afresh, or edited from one there is, on another model: a product from its own photo, the end of a shot
      // from its start, and a blocked shot's empty place from its drawn picture, which makes that shot two.
      const asks = (drawn: number, edited: number) => [
        ...(drawn ? [{ ...ASK, ...picturesQuote({ count: drawn, hasReferences }, model) }] : []),
        ...(edited ? [{ ...ASK, ...picturesQuote({ count: edited, hasReferences: true }, film.pictureEditModel), imageTask: "edit" }] : []),
      ];
      const priced = (own: readonly Shot[], people = 0) => {
        const blocked = own.filter(isBlockedShot).length, products = own.filter((shot) => !isBlockedShot(shot) && isProductHero(shot, memory?.cast ?? [])).length;
        return asks(own.length - products + people, products + blocked);
      };
      if (ask.again) {
        const own = scope.filter((shot) => takesPicture(shot) && shot.prompt.trim());
        return own.length ? plan({ shots: own, quotes: priced(own), times: 2, note: "A shot keeps the picture it has. The new one is listed with it, to choose instead." })
          : plan({ waits: `${shotsSaid(scope)} ${scope.length === 1 ? "carries" : "carry"} on from the shot before, so ${scope.length === 1 ? "it has" : "they have"} no picture of ${scope.length === 1 ? "its" : "their"} own.` });
      }
      const missing = scope.filter(needsShotPicture);
      if (missing.length) {
        // People with no picture get one first, so every shot shows the same face and clothes.
        const people = castWithoutPictures(memory?.cast ?? []).filter((item) => missing.some((shot) => shot.spec?.subjects?.some((row) => row.castId === item.id)));
        return plan({ shots: missing, quotes: priced(missing, people.length), times: 2, note: people.length ? `Pictures of ${people.map((item) => item.name).join(", ")} are made first, then the shots'.` : null });
      }
      const ends = scope.filter((shot) => film.sound.endPicturesDue.includes(shot.id));
      return ends.length ? plan({ shots: ends, quotes: asks(0, ends.length), note: "Every start picture is made. These are the pictures the shots end on, which are optional." })
        : plan({ done: true, note: "Every shot has its picture." });
    }
    case "clips": {
      const make = ask.again ? scope : scope.filter((shot) => !shot.latestGenerationId);
      if (!make.length) return plan({ done: true, note: only ? `${shotsSaid(scope)} ${scope.length === 1 ? "has a clip" : "have clips"} already.` : "Every shot has a clip." });
      const empty = make.filter((shot) => !shot.prompt.trim());
      const stuck = film.routing.problems.find((row) => make.some((shot) => shot.id === row.shotId));
      const undrawn = make.filter((shot) => shot.spec?.blocking && !shot.spec.scene);
      const bare = make.filter(needsShotPicture), broken = make.length < shots.length ? brokenRun(make, shots) : null;
      return plan({
        shots: make, times: clipTakes(checks),
        quotes: [{ ...ASK, ...clipsQuote(make, shots, { hasAudio: speaks(film) }) }],
        waits: empty.length ? `${shotsSaid(empty)} ${empty.length === 1 ? "has" : "have"} no words yet.`
          : stuck ? `Shot ${stuck.shot} cannot be made: ${stuck.message} ${stuck.fix}`
          : broken ? broken
          : undrawn.length ? `${shotsSaid(undrawn)} ${undrawn.length === 1 ? "waits" : "wait"} for a layout. Draft it in Riff's Planner, or turn blocking off there.` : null,
        note: bare.length ? `${shotsSaid(bare)} ${bare.length === 1 ? "has" : "have"} no picture to start from, so ${bare.length === 1 ? "its clip is" : "their clips are"} made from words alone. Make the pictures first to keep people and places the same.` : null,
      });
    }
    case "sounds": {
      const count = film.sound.effectsMissing;
      if (needsClips) return plan({ waits: needsClips });
      if (!film.sound.effects) return plan({ done: true, note: "Ambience and effects are off for this film." });
      return count ? plan({ quotes: [{ ...ASK, ...soundsQuote(count, film.sound.effectsSeconds) }], note: `${count} ${count === 1 ? "clip has" : "clips have"} no sound of ${count === 1 ? "its" : "their"} own.` })
        : plan({ done: true, note: "Every clip has its sound." });
    }
    case "music":
      if (needsClips) return plan({ waits: needsClips });
      return film.sound.musicDue ? plan({ quotes: [{ ...ASK, ...musicQuote(film.sound.musicSeconds) }] })
        : plan({ done: true, note: film.sound.music ? "The film has its music." : "No music is asked for." });
    case "cut": {
      if (needsClips) return plan({ waits: needsClips });
      const now = cutNow(film), changed = shots.filter((shot) => now.changed.includes(shot.id));
      return plan({ shots: [...shots], done: Boolean(now.current) && !now.lacks, note: changed.length ? `${shotsSaid(changed)} ${changed.length === 1 ? "has a new clip" : "have new clips"} since the last cut.` : now.lacks });
    }
    case "hd": {
      const hd = planHd(shots, film.jobs, only ?? undefined);
      if (hd.problem) {
        const cut = filmCut(shots, film.jobs);
        if (cut.finished) return plan({ done: true, note: "The whole film is in HD." });
        // Before there is a cut, its price is what every shot comes to, so what the whole film will cost is known from its plan.
        return plan({ waits: `${hd.problem.message} ${hd.problem.hint}`.trim(), quotes: cut.current ? [] : [{ ...ASK, ...clipsQuote(scope, shots, { kind: "hd", hasAudio: speaks(film) }) }] });
      }
      const make = shots.filter((shot) => hd.make.includes(shot.id));
      // Mouths the person had synced to their voices are synced again once the whole film is in HD: on the clips made now, and on
      // any that were made HD before without it.
      const chose = film.jobs.some((job) => job.kind === "edit" && job.status === "succeeded" && (job.payload as { planner?: { use?: string } }).planner?.use === "lipsync");
      const talk = speaks(film) || !chose || hd.run.some((row) => row.left) ? [] : shots.filter((shot) => talkingAlone(shot) && (make.includes(shot) || film.sound.lipSyncMissing > 0));
      const synced = Math.min(talk.length, make.filter(talkingAlone).length + film.sound.lipSyncMissing), seconds = talk.reduce((sum, shot) => sum + shot.durationSec, 0);
      return plan({
        shots: make,
        quotes: [{ ...ASK, ...clipsQuote(make, shots, { kind: "hd", hasAudio: speaks(film) }) }, ...(synced ? [{ ...ASK, kind: "edit", op: "lipsync", count: synced, durationSec: Math.max(1, Math.ceil(seconds / talk.length)) }] : [])],
        note: "Each shot of the joined cut is made again in HD, one after another, and joined when the last is done.",
      });
    }
  }
}

/** Work done on this computer or server with no model: it costs nothing. */
export const FREE: Estimate = { oneTake: 0, upTo: 0, lines: [{ label: "Join", model: LOCAL_FIX.modelId, microUsd: 0 }] };

/** What a step costs, line by line. Joining the cut is free. */
export async function quoteFilmStep(env: QuoteEnv, plan: FilmStepPlan): Promise<Estimate> {
  if (!plan.quotes.length) return FREE;
  const quotes = await Promise.all(plan.quotes.map((query) => quoteJob(env, query)));
  if (quotes.length === 1) return quotes[0]!;
  const problem = quotes.find((row) => row.reviewError)?.reviewError;
  return { ...combineEstimates(quotes), ...(problem ? { reviewError: problem } : {}) };
}

export type FilmMakeEnv = FilmEnv & { hash: HashFactory; gates: GateStore; log: AgentLog; voices: VoiceStore; ledger: Ledger };

/** Starts a planned step, and returns the jobs it queued now. More may follow from them by themselves, until the step is done. */
export async function startFilmStep(env: FilmMakeEnv, film: FilmRead, plan: FilmStepPlan, groupId: string): Promise<Job[]> {
  const { ownerId, queue, settings, secrets, repository, hash } = env;
  const projectId = film.project.id, shotIds = plan.shots.map((shot) => shot.id);
  const common = { ownerId, projectId, groupId, queue, settings, secrets, repository, hash };
  const sent = { ...common, storage: env.getStorage(), dataDir: env.dataDir, gates: env.gates };
  const scoped = Boolean(plan.shotIds?.length);
  if (plan.waits) throw invalidInput(plan.waits, "");
  switch (plan.step) {
    case "pictures": {
      if (!plan.again) return enqueueMissingPictures({ ...common, ...(scoped ? { shotIds: plan.shotIds! } : {}), endsTakeLastFrame: await draftTakesLastFrame({ settings, secrets, model: draftModelOf(film.shots) }) });
      const jobs: Job[] = [];
      for (const shotId of shotIds) jobs.push(await enqueueShotPicture({ ...common, shotId }));
      return jobs;
    }
    case "clips": {
      const whole = shotIds.length === film.shots.length;
      // The person's own way through the Planner: the drafts wait to be joined, so sound can be made for them first.
      return [await enqueueRenderScope({ ...sent, log: env.log, ledger: env.ledger, voices: env.voices, scope: whole ? { kind: "all" } : { kind: "shots", shotIds }, confirmRerender: plan.again === true, generateAudio: speaks(film), joinAfter: false })];
    }
    case "sounds": return enqueuePlannerEffects({ ...common, project: film.project, consent: true });
    case "music": return [await enqueuePlannerMusic({ ...common, project: film.project, consent: true })];
    case "cut":
      // Joining the cut accepts its takes: each one-speaker shot in it gives that person their voice, if they have none.
      await keepApprovedVoices({ ownerId, repository, storage: env.getStorage(), voices: env.voices, project: film.project, shots: film.shots, queue }).catch(() => undefined);
      return [await enqueueStitchJob({ ownerId, projectId, groupId, queue, repository, hash })];
    case "hd": {
      const hd = planHd(film.shots, film.jobs, scoped ? new Set(plan.shotIds!) : undefined);
      if (hd.problem) throw invalidInput(hd.problem.message, hd.problem.hint);
      // HD is made from a cut someone said yes to. Asking for the HD of this cut is that yes, as Use this take is on the screen.
      if (!film.jobs.find((job) => job.id === hd.cut.id)?.approved) await useTake({ ownerId, jobId: hd.cut.id, queue, qa: env.qa, log: env.log });
      return [await enqueuePlannerHd({ ...sent, ...(scoped ? { shotIds: plan.shotIds! } : {}), generateAudio: speaks(film) })];
    }
  }
}

/** A scene of a film: its number, what the script says of it where there is one, and its shots. */
export type FilmScene = { scene: number; words: string | null; shots: Shot[] };

/**
 * A film's shots by scene. A script's scenes are its writer's, with the shots made from each. A film planned from an idea has
 * no written scenes: the shots that follow one another in the same place are one.
 */
export function filmScenes(project: Pick<Project, "world">, shots: readonly Shot[]): FilmScene[] {
  const script = project.world.script, pieces = script?.text ? scriptPieces(script.text) : [];
  if (pieces.length) {
    const rows = scriptRows(pieces, shots.map((shot) => shot.id), script!.madeFrom);
    const out: FilmScene[] = [];
    for (const row of rows) {
      const own = row.shots.map((at) => shots[at]!);
      const number = row.piece ? row.piece.index + 1 : (script!.madeFrom?.[own[0]?.id ?? ""] ?? (out.at(-1)?.scene ?? 1) - 1) + 1;
      out.push({ scene: number, words: row.piece?.text ?? null, shots: own });
    }
    return out;
  }
  const out: FilmScene[] = [];
  for (const shot of shots) {
    const last = out.at(-1);
    if (last && placeOf(last.shots[0]!) === placeOf(shot)) last.shots.push(shot);
    else out.push({ scene: out.length + 1, words: null, shots: [shot] });
  }
  return out;
}
