import { looksShown, filmLength, filmLengthLine, inPicture, isLocalFix, JOIN_JUMP_LIMIT, lengthProblem, modelLabel, parseRolePick, planTemplate, readScript, STYLE_PACKS, type EditPayload, type ImagePayload, type Job, type PlanJobResult, type PlanPayload, type ReferenceUse, type Shot, type StitchPayload, type VideoPayload } from "@riff/core";
import type { FilmRead } from "../jobs/film-read.js";
import { cutNow, FILM_STEPS, filmBusy, filmScenes, planFilmStep, quoteFilmStep, shotsSaid, type FilmStep } from "../jobs/film-steps.js";
import { linesOf } from "../jobs/shot-lines.js";
import { needsShotPicture, takesPicture } from "../jobs/shot-pictures.js";
import { deploymentOf, mediaOut, mostOf, notCounted, onceThrough, plain, priceOut, quoteEnv, said, type Json, type McpDeps } from "./tool.js";

/**
 * A film as an AI app reads it: its scenes and shots with their words, lines, seconds and model, how far each picture and clip
 * is, what Riff has to say about them, and what each step that is left costs. Everything comes from the film as the Planner's
 * screen reads it (`readFilm`); this only says it in few words, and names no job kind, stage or provider.
 */

type FilmJob = FilmRead["jobs"][number];
const isWorking = (job: { status: string }) => job.status === "queued" || job.status === "running";
const payloadOf = <T>(job: Pick<Job, "payload">) => (job.payload ?? {}) as Partial<T>;
const resultOf = (job: Pick<Job, "result">) => (job.result ?? {}) as { assetId?: string; assetIds?: string[]; generationId?: string };
const whyOf = (job: Pick<Job, "error">) => (job.error ? [job.error.message, job.error.hint].filter(Boolean).join(" ") : "It did not finish.");
const isPlan = (job: FilmJob) => job.kind === "plan" && !payloadOf<PlanPayload>(job).mode;

/** A model by the name the screens give it, from its role value. */
export function modelSaid(deps: McpDeps, value: string | null | undefined): string | null {
  const pick = value ? parseRolePick(value) : null;
  return pick ? modelLabel(deploymentOf(deps), pick) : null;
}

/** How a job stands, as an app is told: waiting its turn, being made, or how it ended. */
const stateOf = (job: { status: string }) => ({ queued: "queued", running: "making", succeeded: "ready", failed: "failed", cancelled: "stopped" })[job.status] ?? job.status;

/** The shots a run will come to by itself: those that carry on from a clip being made, and the rest of an HD run. */
function comingShots(film: FilmRead): { draft: Set<string>; hd: Set<string> } {
  const draft = new Set<string>(), hd = new Set<string>();
  for (const job of film.jobs.filter((row) => row.kind === "video" && isWorking(row))) {
    const p = payloadOf<VideoPayload>(job);
    if (p.quality === "final") {
      const order = (p.hdRun?.shots ?? []).filter((row) => !row.kept && !row.within && !row.left).map((row) => row.shotId);
      for (const id of order.slice(order.indexOf(p.shotId ?? "") + 1)) hd.add(id);
    } else if (p.thenShotId) {
      for (let at = film.shots.findIndex((shot) => shot.id === p.thenShotId); at > 0 && film.shots[at]?.cut === "continue"; at += 1) draft.add(film.shots[at]!.id);
    }
  }
  return { draft, hd };
}

/** A shot's own picture. Nothing for a shot that opens where the one before it ends. */
function pictureOut(film: FilmRead, shot: Shot): Json | undefined {
  if (!takesPicture(shot)) return undefined;
  const made = film.jobs.filter((job) => job.kind === "image" && payloadOf<ImagePayload>(job).shotId === shot.id && payloadOf<ImagePayload>(job).shotPicture !== "end" && payloadOf<ImagePayload>(job).shotPicture !== "preview");
  const live = made.find(isWorking), last = made[0], own = shot.startImageAssetId;
  const others = [...new Set(made.filter((job) => job.status === "succeeded").flatMap((job) => resultOf(job).assetIds?.slice(0, 1) ?? []))].filter((id) => id !== own);
  const note = shot.spec?.pictureNote?.assetId === own ? shot.spec?.pictureNote?.note : undefined;
  const failed = !live && last?.status === "failed" ? { why: whyOf(last) } : {};
  if (own) return plain({ state: "ready", assetId: own, note, ...(live ? { newTake: { state: stateOf(live) } } : last?.status === "failed" ? { newTake: { state: "failed", ...failed } } : {}), others: others.length ? others : undefined });
  return plain({ state: live ? stateOf(live) : last ? stateOf(last) === "ready" ? "none" : stateOf(last) : "none", ...failed, needed: needsShotPicture(shot) || undefined, others: others.length ? others : undefined });
}

/** What a take's check said, where it did not simply pass. */
function checkOut(job: FilmJob | undefined): Json | undefined {
  const qa = job?.qa;
  if (!qa || qa.status === "pass" || qa.status === "approved") return undefined;
  return plain({ result: qa.status === "running" ? "checking" : qa.status, why: qa.reason, found: qa.measures && "lines" in qa.measures && qa.measures.lines.length ? qa.measures.lines : undefined });
}

function clipOut(film: FilmRead, shot: Shot, coming: ReturnType<typeof comingShots>): Json {
  const takes = film.jobs.filter((job) => job.kind === "video" && payloadOf<VideoPayload>(job).shotId === shot.id);
  const used = shot.latestGenerationId ? takes.find((job) => resultOf(job).generationId === shot.latestGenerationId) : undefined;
  const live = takes.find(isWorking), last = takes[0];
  const hd = (job: FilmJob | undefined) => (job && payloadOf<VideoPayload>(job).quality === "final" ? true : undefined);
  const next = live ? { state: stateOf(live), hd: hd(live), progress: live.progress?.fraction } : coming.hd.has(shot.id) ? { state: "waiting", hd: true } : coming.draft.has(shot.id) ? { state: "waiting" } : null;
  if (!shot.latestGenerationId) {
    const ended = !next && last && last.status !== "succeeded" ? { state: stateOf(last), why: last.status === "failed" ? whyOf(last) : undefined, jobId: last.id } : { state: "none" };
    return plain(next ?? ended);
  }
  const failed = !next && last && last !== used && last.status === "failed" ? { state: "failed", hd: hd(last), why: whyOf(last), jobId: last.id } : null;
  const others = takes.filter((job) => job !== used && job.status === "succeeded" && resultOf(job).assetId).map((job) => ({ jobId: job.id, assetId: resultOf(job).assetId, hd: hd(job), change: (job.payload as { improvedFrom?: { change?: string } }).improvedFrom?.change || undefined }));
  return plain({ state: "ready", jobId: used?.id, assetId: used ? resultOf(used).assetId : undefined, hd: hd(used), check: checkOut(used), newTake: next ?? failed ?? undefined, others: others.length ? others : undefined });
}

/** What is said of a shot with more words than its model is sent, by the number the Planner gives beside its Prompt box. Empty for one sent whole. */
export function wordsNote(film: FilmRead, shot: Shot): string {
  const room = film.routing.rooms[shot.id], count = shot.prompt.length, figure = (n: number) => n.toLocaleString("en-US");
  return room === undefined || count <= room ? "" : `Shot ${shot.index + 1}: about ${figure(room)} characters fit on its model and its words are ${figure(count)}, so Riff will shorten them. Take out about ${figure(count - room)} to keep every word.`;
}

/** What Riff says about one shot: how it was fitted to its model or its script, what stops it, and whether its words are sent whole. */
function shotNote(film: FilmRead, shot: Shot): string | undefined {
  const problem = film.routing.problems.find((row) => row.shotId === shot.id);
  return [film.project.world.script?.notes[shot.id], problem ? `${problem.message} ${problem.fix}` : shot.spec?.route?.note, wordsNote(film, shot)].filter(Boolean).join(" ") || undefined;
}

/** Who does not look as usual in a shot: how in its first frame, and what they are by its last where they change while it runs. */
function looksOut(film: FilmRead, shot: Shot): Json | undefined {
  const other = looksShown(film.shots, shot.index).filter((row) => row.changed || row.turns);
  return other.length ? plain(other.map((row) => ({ who: row.label, start: row.changed, end: row.turns === true ? "Changes as the words say." : row.turns }))) : undefined;
}

/** Who is in a shot. One that was added by hand lists nobody: it is made with whoever of the cast its words show, so they are who is said. */
function peopleOf(film: FilmRead, shot: Shot): string[] {
  if (shot.spec?.subjects?.length) return shot.spec.subjects.map((row) => row.label);
  const cast = film.project.world.memory?.cast ?? [], everyone = cast.map((item) => item.name);
  return cast.filter((item) => (item.kind === "person" || item.kind === "creature") && inPicture(shot.prompt, item.name, false, everyone) === "full").map((item) => item.name);
}

/** One shot. Without `words`, only how far it is. */
export function shotOut(deps: McpDeps, film: FilmRead, shot: Shot, opts: { words: boolean; coming?: ReturnType<typeof comingShots> }): Json {
  const progress = { picture: pictureOut(film, shot), endPicture: shot.endImageAssetId ?? undefined, clip: clipOut(film, shot, opts.coming ?? comingShots(film)) };
  if (!opts.words) return plain({ shot: shot.index + 1, ...progress });
  return plain({
    shot: shot.index + 1, seconds: shot.durationSec, starts: shot.index === 0 ? undefined : shot.cut === "continue" ? `carries on from shot ${shot.index}` : "hard cut",
    words: shot.prompt, lines: linesOf(shot).map((row) => ({ who: row.who, line: row.line, how: row.delivery })), people: peopleOf(film, shot), looks: looksOut(film, shot), mood: shot.mood || undefined, light: shot.lighting || undefined,
    model: modelSaid(deps, shot.spec?.route?.model) ?? undefined, note: shotNote(film, shot), ...progress,
  });
}

/** The people and things of the film, with whether each has a picture that every shot can be made from. */
function castOut(film: FilmRead): Json {
  const sheets = film.jobs.filter((job) => job.kind === "image" && payloadOf<ImagePayload>(job).castSheet);
  const pictureId = (use: ReferenceUse | undefined) => use?.source.id;
  return plain((film.project.world.memory?.cast ?? []).map((item) => {
    const sheet = sheets.find((job) => payloadOf<ImagePayload>(job).castSheet?.castId === item.id);
    const making = sheet && (isWorking(sheet) || sheet.status === "failed") && !item.references.length ? { state: stateOf(sheet), ...(sheet.status === "failed" ? { why: whyOf(sheet) } : {}) } : null;
    return { name: item.name, is: item.kind, looks: item.description || undefined, wears: item.wardrobe, picture: item.missing ? { state: "missing" } : item.references.length ? { state: "ready", id: pictureId(item.references[0]) } : making ?? { state: "none" } };
  }));
}

/**
 * Each step that is left, in order: the shots it is for, what it costs, and what it waits for. Sounds and music are known to be
 * needed, or not, only once the clips are there, so until then they are not listed.
 */
export async function stepsOut(deps: McpDeps, film: FilmRead): Promise<Json> {
  const checks = deps.settings.getQa(), env = quoteEnv(deps);
  const left = FILM_STEPS.map((step) => planFilmStep(film, { step }, checks)).filter((plan) => !plan.done && !(plan.waits && (plan.step === "sounds" || plan.step === "music")));
  return plain(await Promise.all(left.map(async (plan) => {
    // A step whose price cannot be worked out says why, as asking for it would: a length or a picture its model does not take.
    let stuck: string | null = null;
    const priced = plan.quotes.length || plan.step === "cut" ? await quoteFilmStep(env, plan).catch((error) => { stuck = said(error); return null; }) : null;
    // Its price is with its checks and without its later steps; the most is what it may come to where part of it is made again.
    const asked = (row: typeof priced) => {
      const price = row && onceThrough(row.quote), most = row && mostOf(row);
      return price === null || most === null ? null : { price: priceOut(deps, price), ...(most > price ? { upTo: priceOut(deps, most) } : {}) };
    };
    const price = asked(priced), waits = plan.waits ?? priced?.quote.reviewError ?? stuck;
    // Clips are priced from their pictures, as the film is made in order. One with no picture yet can go to another model when it is
    // made now, from its words and cast, so what that comes to is said beside it: it is what make_film would ask.
    const bare = plan.step === "clips" && price && !waits && plan.shots.some(needsShotPicture) ? await quoteFilmStep(env, plan, true).then((row) => asked(row) ?? { price: "No listed price." }, () => null) : null;
    const withoutPictures = bare && JSON.stringify(bare) !== JSON.stringify(price) ? bare : null;
    return {
      step: plan.step, shots: plan.shots.length && plan.step !== "cut" ? plan.shots.map((shot) => shot.index + 1) : undefined, ready: !waits, waitsFor: waits ?? undefined, note: withoutPictures ? `${plan.note} The price is for clips made from their pictures; made now they cost withoutPictures.` : plan.note ?? undefined,
      ...(plan.step === "cut" ? { price: "free" } : priced && price ? { ...price, ...(withoutPictures ? { withoutPictures } : {}), ...notCounted(priced.quote) } : waits ? {} : { price: "No listed price." }),
    };
  })));
}

/** What is being made now, in a few words each. */
function workingOut(film: FilmRead): Json {
  const shotOf = (id: string | null | undefined) => { const shot = film.shots.find((row) => row.id === id); return shot ? ` of shot ${shot.index + 1}` : ""; };
  const what = (job: FilmJob): string => {
    if (job.kind === "plan") return isPlan(job) ? "the plan" : "a shot's words or layout";
    if (job.kind === "stitch") return payloadOf<StitchPayload>(job).quality === "final" ? "the HD cut" : "the cut";
    if (job.kind === "image") { const p = payloadOf<ImagePayload>(job); return p.castSheet ? "a picture of someone in the cast" : `the ${p.shotPicture === "end" ? "end picture" : "picture"}${shotOf(p.shotId)}`; }
    if (job.kind === "video") return `the ${payloadOf<VideoPayload>(job).quality === "final" ? "HD clip" : "clip"}${shotOf(payloadOf<VideoPayload>(job).shotId)}`;
    const p = payloadOf<EditPayload>(job);
    return p.planner?.use === "music" ? "the music" : p.planner?.use === "effects" ? `the sound${shotOf(p.planner.shotId)}` : p.planner?.use === "voice" ? `a voice line${shotOf(p.planner.shotId)}` : p.planner?.use === "lipsync" ? `the lip sync${shotOf(p.planner.shotId)}` : isLocalFix(p as EditPayload) ? "a cut of a clip" : `a change${shotOf(p.take?.shotId)}`;
  };
  return plain(film.jobs.filter((job) => isWorking(job)).map((job) => ({ jobId: job.id, what: what(job), state: stateOf(job), progress: job.progress?.fraction, etaSec: job.progress?.etaSec ?? undefined })));
}

/** The joined film: the cut of the clips the shots use now, or, once one changed, the last one with what changed since. */
async function cutOut(deps: McpDeps, film: FilmRead): Promise<Json | undefined> {
  const stitches = film.jobs.filter((job) => job.kind === "stitch" && (payloadOf<StitchPayload>(job).shotIds?.length ?? 0) === film.shots.length);
  const now = cutNow(film), shown = now.current ?? stitches.find((job) => job.status === "succeeded"), last = stitches[0];
  const asset = shown ? await deps.repository.getAsset(resultOf(shown).assetId ?? "") : null;
  const attempt = last && last !== shown && (isWorking(last) || last.status === "failed") ? { newCut: { state: stateOf(last), hd: payloadOf<StitchPayload>(last).quality === "final" || undefined, why: last.status === "failed" ? whyOf(last) : undefined } } : {};
  if (!shown || !asset || asset.ownerId !== deps.ownerId) return Object.keys(attempt).length ? plain({ state: "none", ...attempt }) : undefined;
  const changed = film.shots.filter((shot) => now.changed.includes(shot.id));
  const result = (shown.result ?? {}) as { joins?: Array<{ shotId: string; jump: number }>; sound?: { problems?: Array<{ problem: string }> } };
  const jumps = film.shots.filter((shot) => (result.joins ?? []).some((row) => row.shotId === shot.id && row.jump > JOIN_JUMP_LIMIT));
  const notes = [changed.length ? `${shotsSaid(changed)} ${changed.length === 1 ? "has" : "have"} a new clip since this was joined.` : !now.current ? "The shots changed since this was joined." : now.lacks ? `${now.lacks} Join it again: it is free.` : "", jumps.length ? `The picture jumps where ${shotsSaid(jumps).toLowerCase()} ${jumps.length === 1 ? "carries" : "carry"} on from the shot before.` : "", ...(result.sound?.problems ?? []).map((row) => row.problem)].filter(Boolean);
  return plain({ state: now.current && !now.lacks ? "ready" : "old", assetId: asset.id, seconds: asset.durationSec, hd: now.finished || undefined, ...(await mediaOut(deps, asset)), notes: notes.length ? notes : undefined, ...attempt });
}

/** What Riff says about the whole film. */
function filmNotes(film: FilmRead): string[] {
  const { project, shots, sound } = film, plan = film.jobs.find((job) => isPlan(job) && job.status === "succeeded");
  const held = readScript(project.world.logline).kind === "brief" && shots.length ? filmLength(project.world.format, project.world.logline) : null;
  const long = held ? lengthProblem(shots, held) : null;
  const passNote = (plan?.result as PlanJobResult | null | undefined)?.passNote;
  return [
    passNote ?? "", long && long !== passNote ? long : "", ...film.routing.lines,
    sound.talking === "voice" && sound.voicesMissing > 0 ? `This film's clip model does not speak, so its ${sound.voicesMissing} spoken ${sound.voicesMissing === 1 ? "line is" : "lines are"} said by voices made apart. The person makes those in Riff's Planner, since it asks for their own word that the voices may be used. Without them the cut is silent where someone speaks. A clip model that speaks needs none.` : "",
    sound.talking === "voice" && sound.lipSyncMissing > 0 && !sound.voicesMissing ? `${sound.lipSyncMissing} talking ${sound.lipSyncMissing === 1 ? "shot is" : "shots are"} not lip synced. The person does that in Riff's Planner, with their own word that the voice may be used.` : "",
  ].filter(Boolean);
}

/** A film in full, or only how far it is (`words` false); of its shots, all or only those named. */
export async function filmOut(deps: McpDeps, film: FilmRead, opts: { words: boolean; only?: ReadonlySet<string> | null }): Promise<Json> {
  const { project, shots } = film, world = project.world;
  const planJob = film.jobs.find(isPlan), planning = planJob && isWorking(planJob) ? planJob : null;
  // Planned again, a film keeps its last plan until the new one is ready, and for good where that one never is. The app that
  // asked for the new one has to be told which it is reading, until something else is made of the film.
  const again = Boolean(planJob && payloadOf<PlanPayload>(planJob).newIdea && shots.length);
  const lost = Boolean(planJob) && (again
    ? (planJob!.status === "failed" || planJob!.status === "cancelled") && !film.jobs.some((job) => job.createdAt > planJob!.createdAt)
    : !shots.length && planJob!.status === "failed");
  const lastPlan = !again ? [] : planning ? ["Riff is writing a new plan for this film. Until that is ready the film is as it was, with the shots of its last plan."]
    : lost ? ["The new plan was not made, so the film is as it was: what is read here is its last plan. Ask for the new one again with plan_film, or go on with this one."] : [];
  const coming = comingShots(film);
  const style = world.memory?.look.stylePackId ?? null;
  const head = {
    id: project.id, title: project.title, shots: shots.length, length: shots.length ? filmLengthLine(shots) : undefined,
    ...(opts.words ? {
      kind: planTemplate(world.format)?.id, genre: world.genre, style: style ? STYLE_PACKS.find((row) => row.id === style)?.id ?? style : undefined, aspectRatio: project.aspectRatio,
      model: modelSaid(deps, world.models?.clips ? `${world.models.clips.provider}:${world.models.clips.id}` : film.modelRoles.videoPreview) ?? undefined,
      pictureModel: modelSaid(deps, world.models?.pictures ? `${world.models.pictures.provider}:${world.models.pictures.id}` : film.modelRoles.image) ?? undefined,
      captions: film.sound.captions ?? planTemplate(world.format)?.captions ?? false, endCard: film.sound.endCard || undefined, music: film.sound.music ? { assetId: film.sound.music.assetId, deleted: film.sound.musicGone } : film.sound.makeMusic ? "make" : undefined,
    } : {}),
    spent: priceOut(deps, film.spent.microUsd),
  };
  const busy = filmBusy(film);
  const state = planning ? "planning" : lost ? "plan failed" : shots.length ? busy ? "working" : "ready" : "empty";
  const asked = filmScenes(project, shots).map((scene) => ({ ...scene, shots: scene.shots.filter((shot) => !opts.only || opts.only.has(shot.id)) })).filter((scene) => !opts.only || scene.shots.length > 0);
  const scenes = asked.map((scene) => ({ scene: scene.scene, ...(opts.words && scene.words ? { script: scene.words } : {}), shots: scene.shots.map((shot) => shotOut(deps, film, shot, { words: opts.words, coming })) }));
  return plain({
    film: head, state, why: lost ? planJob!.status === "cancelled" ? "It was stopped." : whyOf(planJob!) : undefined,
    notes: opts.words && !(again && planning) ? [...lastPlan, ...filmNotes(film)] : lastPlan.length ? lastPlan : undefined, cast: opts.words ? castOut(film) : undefined,
    scenes: planning ? undefined : scenes, working: busy ? workingOut(film) : undefined, cut: await cutOut(deps, film),
    steps: planning || !shots.length ? undefined : opts.words || !busy ? await stepsOut(deps, film) : undefined,
  });
}

export const isFilmStep = (value: unknown): value is FilmStep => (FILM_STEPS as readonly unknown[]).includes(value);
