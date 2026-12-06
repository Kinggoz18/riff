import { samePerson } from "./people.js";
import { clipText } from "./clip.js";
import { lookWithoutDevice, LOOK_DEVICE_RULE } from "./filmed-by.js";
import { FRAMING_TO_TYPE, SHOT_TYPES } from "../harness/spec.js";
import type { PlannedShot } from "./parse.js";
import { parseLayout, type PlannedLayout } from "./spatial.js";
import { parseLookBible, parsePlaces, parseProps, type LookBible, type PlaceBible, type ProjectMemory, type PropItem } from "../harness/memory.js";

/**
 * Planning in passes. An idea goes treatment, then beats, then shots with coverage for each scene, then one review. A pasted
 * script or long text keeps its words and gets the review only. Each pass is one model call; the handler checkpoints each
 * pass's answer so a restart never pays for it twice, and falls back to one call when the call cap is too low for all of them.
 *
 * Every pass may write short notes before its JSON: the readers below take the first JSON object in the reply.
 */

export type PlanPass = "treatment" | "beats" | "shots" | "review" | "lines";

/** The calls an idea needs in passes, and a script or long text (the review alone, after its own planning call). */
export const IDEA_PASSES: readonly PlanPass[] = ["treatment", "beats", "shots", "review"];
export const SCRIPT_PASSES: readonly PlanPass[] = ["shots", "review"];

const NOTES_FIRST = "You may write a few short notes first to think it through; then give the JSON object, and nothing after it.";

/** The look and the world, written once by the treatment and carried into every picture and clip. */
export type TreatmentWorld = { look?: LookBible; places: PlaceBible[]; wardrobe: Array<{ name: string; clothes: string }>; props: PropItem[] };
export type Treatment = { logline: string; treatment: string; tone: string; scenes: Array<{ name: string; purpose: string }>; world: TreatmentWorld };
export type Beat = { scene: string; beat: string; feeling: string };

/** The first JSON object in a reply that may have notes before it. */
function firstObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (ch === "\\") i += 1;
      else if (ch === "\"") inString = false;
      continue;
    }
    if (ch === "\"") inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        try { const v = JSON.parse(text.slice(start, i + 1)) as unknown; return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null; } catch { return null; }
      }
    }
  }
  return null;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

export function treatmentPrompt(brief: string): string {
  return `Write the treatment for a short film from this brief: what it is about, how it should feel, and the scenes it needs, each with its purpose. Keep it to what a short of the brief's length can hold. ${NOTES_FIRST}
Also write the look once for the whole short (short phrases a camera can see). ${LOOK_DEVICE_RULE} Write each place's dressing, time of day, weather and what is heard there, what each person without a picture wears (a person from a picture keeps the clothes in it: leave them out of wardrobe unless the brief asks for a change), and any prop that must look the same wherever it appears.
JSON: {"logline":"","treatment":"","tone":"","scenes":[{"name":"","purpose":""}],"look":{"palette":"","lens":"","light":"","texture":"","grade":""},"places":[{"name":"","dressing":"","time":"","weather":"","sound":""}],"wardrobe":[{"name":"","clothes":""}],"props":[{"name":"","look":""}]}
Example, for "a courier races a storm to deliver a wedding ring": {"logline":"A bike courier races a breaking storm to get a ring to a wedding.","treatment":"Open on the ring in its box at the depot, then the courier sets off as the sky darkens. The ride gets harder as the rain comes in; she arrives soaked just as the vows begin and hands it over.","tone":"Urgent, then warm.","scenes":[{"name":"Depot","purpose":"Set up the ring and the deadline"},{"name":"The ride","purpose":"Build the race against the storm"},{"name":"The church","purpose":"Pay off with the handover"}],"look":{"palette":"slate greys with one warm brass accent","lens":"35mm on the street, 85mm for faces","light":"storm light outside, warm tungsten inside","texture":"wet surfaces, fine grain","grade":"cool and contrasty, warming at the end"},"places":[{"name":"Depot","dressing":"stacked parcels, a wall clock","time":"late afternoon","weather":"dry, sky darkening","sound":"distant traffic, a ticking clock"}],"wardrobe":[{"name":"Courier","clothes":"yellow rain jacket, black cycling tights"}],"props":[{"name":"Ring box","look":"small navy velvet box with a gold clasp"}]}

Brief:
${brief}`;
}

export function parseTreatment(text: string): Treatment | null {
  const o = firstObject(text);
  if (!o) return null;
  const scenes = Array.isArray(o.scenes) ? o.scenes.flatMap((s) => { const r = s as Record<string, unknown>; const name = str(r?.name, 60); return name ? [{ name, purpose: str(r.purpose, 200) }] : []; }).slice(0, 12) : [];
  const treatment = str(o.treatment, 2000);
  const look = parseLookBible(o.look);
  const wardrobe = Array.isArray(o.wardrobe) ? o.wardrobe.flatMap((w) => { const r = w as Record<string, unknown>; const name = str(r?.name, 60); const clothes = str(r?.clothes, 160); return name && clothes ? [{ name, clothes }] : []; }).slice(0, 12) : [];
  const world: TreatmentWorld = { ...(look ? { look } : {}), places: parsePlaces(o.places), wardrobe, props: parseProps(o.props) };
  return treatment ? { logline: str(o.logline, 300), treatment, tone: str(o.tone, 200), scenes, world } : null;
}

export function beatsPrompt(brief: string, t: Treatment): string {
  return `Break this treatment into beats: the moments, in order, that the audience must see or feel. Each beat belongs to one scene. ${NOTES_FIRST}
JSON: {"beats":[{"scene":"","beat":"","feeling":""}]}
Example: {"beats":[{"scene":"Depot","beat":"The ring box is handed over with a time scrawled on it","feeling":"pressure"},{"scene":"The ride","beat":"First drops hit her visor as she swerves through traffic","feeling":"urgency"}]}

Brief:
${brief}

Treatment: ${t.treatment}
Tone: ${t.tone}
Scenes: ${t.scenes.map((s) => `${s.name} (${s.purpose})`).join("; ")}`;
}

export function parseBeats(text: string): Beat[] | null {
  const o = firstObject(text);
  if (!o || !Array.isArray(o.beats)) return null;
  const beats = o.beats.flatMap((b) => { const r = b as Record<string, unknown>; const beat = str(r?.beat, 200); return beat ? [{ scene: str(r.scene, 60), beat, feeling: str(r.feeling, 60) }] : []; }).slice(0, 40);
  return beats.length ? beats : null;
}

/** What the shots pass is told on top of the planner's own rules: the treatment, the beats, and how to cover each scene. */
export function shotsContext(t: Treatment, beats: readonly Beat[]): string {
  return [
    `Treatment: ${t.treatment}`,
    t.tone ? `Tone: ${t.tone}` : "",
    `Beats, in order (the feeling in brackets is for the audience: show it by what happens, never name it in a shot):\n${beats.map((b, i) => `${i + 1}. [${b.scene}] ${b.beat}${b.feeling ? ` (${b.feeling})` : ""}`).join("\n")}`,
    "Cover each scene: show the place wide when the short arrives there, then go closer on who acts, and use a reaction shot where a moment lands on someone. Turn every beat into at least one shot, in order. Example, one scene: a wide of the rainy street as she turns in; a medium as she stands on the pedals; a wide as she drops the bike and runs up the church steps.",
  ].filter(Boolean).join("\n");
}

/** `shot` starts at 1; 0 is a note about the whole plan. `kind` is set by the direction checks. */
/** Words that open a shot prompt and are not names. */
const SIZE_WORD = /^(?:wide|medium|close|extreme|establishing|full|long|tight|over|low|high|two|shot|camera|the|a|an|both)$/;

export type PlanLint = { shot: number; problem: string; kind?: string };

const CLOSE = new Set(["close", "extreme-close", "medium-close"]);
const WIDE = new Set(["wide", "extreme-wide"]);
const STILL_CAMERA = /^(?:static|still|locked[- ]off|none)$/i;

/**
 * Free checks on a plan, against Riff's own editing rules. Shot numbers start at 1. A check that cannot be told from the
 * plan's fields says nothing.
 */
export function planLints(shots: readonly PlannedShot[]): PlanLint[] {
  const out: PlanLint[] = [];
  const shownWide = new Set<string>();
  const side = new Map<string, string>();
  // A word before "frame-left" is a person only when the plan lists them; a shot size that opens a prompt never is.
  const listed = new Set(shots.flatMap((shot) => shot.cast ?? []).map((name) => name.trim().toLowerCase()));
  shots.forEach((shot, i) => {
    const n = i + 1;
    const place = (shot.location ?? shot.scene ?? shot.place ?? "").toLowerCase();
    const prev = shots[i - 1];
    if (prev && shot.cut === "hard" && shot.shotType && shot.shotType === prev.shotType && (shot.viewpoint ?? "") === (prev.viewpoint ?? "") && (prev.location ?? prev.scene ?? prev.place ?? "").toLowerCase() === place) {
      out.push({ shot: n, problem: `Same size and angle as shot ${i} in the same place, so the cut reads as a jump.` });
    }
    if (shot.shotType && WIDE.has(shot.shotType)) shownWide.add(place);
    else if (shot.shotType && CLOSE.has(shot.shotType) && !shownWide.has(place) && (i === 0 || (prev && (prev.location ?? prev.scene ?? prev.place ?? "").toLowerCase() !== place))) {
      out.push({ shot: n, problem: "Goes close before the place has been shown." });
    }
    const speakers = new Set((shot.dialogue ?? []).map((d) => d.who.trim().toLowerCase()).filter((w) => w && !/^(?:narrator|voice ?over|vo)$/.test(w)));
    if (speakers.size > 1) out.push({ shot: n, problem: "Two people speak in one shot; cut between them instead." });
    for (const m of `${shot.prompt} ${shot.blocking ?? ""}`.matchAll(/\b([A-Z][a-z]+)\b[^.]{0,40}?\bframe[- ](left|right)\b/g)) {
      const who = m[1]!.toLowerCase();
      if (listed.size ? !listed.has(who) : SIZE_WORD.test(who)) continue;
      const was = side.get(`${place}:${who}`);
      if (was && was !== m[2]) out.push({ shot: n, problem: `${m[1]} switches from frame-${was} to frame-${m[2]}, which flips the screen direction.` });
      side.set(`${place}:${who}`, m[2]!);
    }
    const moves = Boolean(shot.motion?.trim()) || Boolean(shot.beats?.length) || Boolean(shot.dialogue?.length) || (Boolean(shot.cameraMotion) && !STILL_CAMERA.test(shot.cameraMotion!.trim()));
    if (!moves) out.push({ shot: n, problem: "Nothing happens: no motion, beat, line or camera move." });
  });
  return out;
}

/** The fields a review may change, by shot number. */
export type PlanEdit = { shot: number; prompt?: string; shotType?: string; cameraMotion?: string; viewpoint?: string; motion?: string; blocking?: string; endState?: string; /** Riff's own fields, set for a script too. */ beats?: string[]; openState?: string; durationSec?: number; /** Every spoken line of the shot, in order, with a rewrite of one that sounded written. */ lines?: Array<{ who: string; line: string; delivery?: string }>; purpose?: string };

/** What the review is asked to hold a plan to, on top of the editing rules. A script's words and timing are not its to change. */
export type ReviewOpts = { /** The direction rules the plan was written to. */ rules?: string; keepWords?: boolean; /** The plan has no shared place yet: the review may write one. */ needScene?: boolean; /** The person's brief, so the review can hold the plan to its tone. */ brief?: string; /** People in the shots whom nobody listed: the review may give each a look. */ newPeople?: readonly string[]; /** Where everyone stands, as Riff read it, for the review to hold the shots to or correct. */ layout?: string };

export function reviewPrompt(shots: readonly PlannedShot[], lints: readonly PlanLint[], room: { words: number | null; motion: number; blocking?: number }, opts: ReviewOpts = {}): string {
  const list = shots.map((s, i) => `${i + 1}. ${JSON.stringify({ prompt: s.prompt, shotType: s.shotType, durationSec: s.durationSec, cast: s.cast, cameraMotion: s.cameraMotion, viewpoint: s.viewpoint, motion: s.motion, beats: s.beats, openState: s.openState, blocking: s.blocking, endState: s.endState, lines: s.dialogue?.map((d) => `${d.who}: ${d.line}`), location: s.location, cut: s.cut, purpose: s.purpose })}`).join("\n");
  const found = lints.length ? `Problems already found:\n${lints.map((l) => `${l.shot ? `Shot ${l.shot}` : "The plan"}: ${l.problem}`).join("\n")}` : "No problems were found by the free checks.";
  const own = opts.keepWords ? "" : `prompt${room.words ? ` (under ${room.words} characters)` : ""}, durationSec (whole seconds), `;
  const fields = `${own}shotType (one of: ${SHOT_TYPES.join(", ")}), cameraMotion, viewpoint, motion (under ${room.motion} characters), blocking and endState (under ${room.blocking ?? 120} characters each), beats (every separate action in the order it happens, one subject doing one thing per beat, up to four), openState (the first frame before any action: the place, who is where, each one's starting pose), purpose (under 80 characters: why the shot is in the film)`;
  const kept = opts.keepWords ? " The prompts and lengths are the writer's own: never change prompt or durationSec." : "";
  const people = opts.newPeople?.length ? ` ${opts.newPeople.join(" and ")} ${opts.newPeople.length > 1 ? "are" : "is"} in the shots but not among the characters: also return "characters":[{"name":"","look":""}] with one look line each a camera can see (woman or man, age, hair, skin tone, build, clothes), different from everyone else's.` : "";
  const space = opts.layout ? ` Where everyone stands: ${opts.layout}. Hold every shot to it; if it is wrong, also return "layout":[{"place":"","people":[{"name":"","side":"left","by":""}],"props":[{"name":"","side":"right"}]}] with the right sides.` : "";
  const scene = opts.needScene ? ' The plan has no shared place: also return "scene":{"setting":"","lighting":"","props":""} with the one place it is set in, its light, and in props the fixed layout (what stands frame-left, frame-right and behind).' : "";
  return `Review this shot list as an editor and a director. Fix the problems listed, and anything else that breaks continuity, repeats a size and angle across a cut, shows a close shot before its place, puts two speakers in one shot, flips screen direction, or leaves a shot with nothing happening. For every shot where two or more things happen, return beats and openState: a picture is drawn of the opening and the clip plays the beats in order, so a shot without them shows all its action at once.${opts.rules ? ` Hold every shot to these rules:${opts.rules}` : ""}${opts.brief ? " Keep the tone the brief asks for in every shot." : ""} When a shot names a feeling or asks for small face acting, rewrite it as one clear action with the body, a prop or the place; when too many shots are one person alone or a face close-up, restage some so people act in the place or share the frame. ${opts.keepWords ? "Never change a spoken line." : 'Read the spoken lines aloud first: for a line that sounds written, sums up what the picture shows or says what another line said, quote it in notes and return a rewrite of about the same length in lines ([{"who":"","line":"","delivery":""}], every line of that shot in order); change no other line.'} Give every shot a purpose. Change as little else as you can. Return edits by shot number, only for shots that need one. Allowed fields: ${fields}.${kept}${scene}${people}${space} ${NOTES_FIRST}
JSON: {"edits":[{"shot":1,"shotType":"wide"}]}
Example: {"edits":[{"shot":3,"shotType":"wide","prompt":"A wide of the flooded square as Mia wades in from frame-left.","purpose":"Show how deep the water is"}]}
${opts.brief ? `\nBrief: ${opts.brief}\n` : ""}
${found}

Shots:
${list}`;
}

export function parseReview(text: string, count: number): PlanEdit[] | null {
  const o = firstObject(text);
  if (!o || !Array.isArray(o.edits)) return null;
  const out: PlanEdit[] = [];
  for (const raw of o.edits) {
    const r = raw as Record<string, unknown>;
    const shot = typeof r?.shot === "number" && Number.isInteger(r.shot) && r.shot >= 1 && r.shot <= count ? r.shot : null;
    if (!shot) continue;
    const edit: PlanEdit = { shot };
    if (typeof r.prompt === "string" && r.prompt.trim()) edit.prompt = r.prompt.trim();
    const type = typeof r.shotType === "string" ? r.shotType.trim().toLowerCase().replace(/[\s_]+/g, "-") : "";
    if ((SHOT_TYPES as readonly string[]).includes(type)) edit.shotType = type;
    if (typeof r.cameraMotion === "string" && r.cameraMotion.trim()) edit.cameraMotion = clipText(r.cameraMotion, 80);
    if (typeof r.viewpoint === "string" && r.viewpoint.trim()) edit.viewpoint = clipText(r.viewpoint, 60);
    if (typeof r.motion === "string" && r.motion.trim()) edit.motion = r.motion.trim();
    if (typeof r.blocking === "string" && r.blocking.trim()) edit.blocking = r.blocking.trim();
    if (typeof r.endState === "string" && r.endState.trim()) edit.endState = r.endState.trim();
    if (typeof r.openState === "string" && r.openState.trim()) edit.openState = clipText(r.openState, 300);
    if (Array.isArray(r.beats)) { const beats = r.beats.filter((b): b is string => typeof b === "string" && !!b.trim()).map((b) => clipText(b, 160)).slice(0, 4); if (beats.length) edit.beats = beats; }
    if (typeof r.purpose === "string" && r.purpose.trim()) edit.purpose = clipText(r.purpose.replace(/\s+/g, " "), 120);
    if (typeof r.durationSec === "number" && Number.isFinite(r.durationSec) && Math.round(r.durationSec) >= 1) edit.durationSec = Math.round(r.durationSec);
    if (Array.isArray(r.lines)) {
      const lines = r.lines.flatMap((row) => { const d = row as Record<string, unknown> | null; const who = str(d?.who, 60), line = str(d?.line, 300), delivery = str(d?.delivery, 120); return who && line ? [{ who, line, ...(delivery ? { delivery } : {}) }] : []; });
      if (lines.length) edit.lines = lines;
    }
    if (Object.keys(edit).length > 1) out.push(edit);
  }
  return out;
}

/** Looks a review wrote for people the plan used but never listed. */
export function parseReviewCharacters(text: string): Array<{ name: string; look: string }> {
  const raw = firstObject(text)?.characters;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((row) => { const r = row as Record<string, unknown> | null; const name = str(r?.name, 40); const look = str(r?.look, 200); return name && look ? [{ name, look }] : []; }).slice(0, 8);
}

/** A layout the review wrote: where everyone stands. */
export function parseReviewLayout(text: string): PlannedLayout[] {
  return parseLayout(firstObject(text)?.layout);
}

/** The shared place a review wrote for a plan that had none, or null. */
export function parseReviewScene(text: string): { setting: string; lighting: string; props: string; colours: string; camera: string } | null {
  const raw = firstObject(text)?.scene;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const setting = str(r.setting, 160);
  return setting ? { setting, lighting: str(r.lighting, 160), props: str(r.props, 160), colours: "", camera: "" } : null;
}

/**
 * The review's edits, put on the shots. Prompts and motion are fitted to the sizes the shots were planned with; a script's own
 * words and timing are never rewritten (`keepWords`), only its size, angle, camera and purpose. A new shot size clears a
 * framing of a different size, so the two never disagree.
 */
export function applyPlanEdits<T extends PlannedShot>(shots: readonly T[], edits: readonly PlanEdit[], opts: { words: number | null; motion: number; blocking?: number; keepWords?: boolean; fit: (text: string, max: number) => string; /** Makes a length one the video model takes. */ fitLength?: (seconds: number) => number; /** The person's brief: a line quoted in it is theirs and stays. */ brief?: string }): T[] {
  const next = shots.map((s) => ({ ...s }));
  for (const e of edits) {
    const s = next[e.shot - 1];
    if (!s) continue;
    if (e.prompt && !opts.keepWords) s.prompt = opts.words ? opts.fit(e.prompt, opts.words) : e.prompt;
    if (e.shotType) { if (s.framing && FRAMING_TO_TYPE[s.framing] && FRAMING_TO_TYPE[s.framing] !== e.shotType) delete s.framing; s.shotType = e.shotType; }
    if (e.cameraMotion) s.cameraMotion = e.cameraMotion;
    if (e.viewpoint) s.viewpoint = e.viewpoint;
    if (e.motion && !opts.keepWords) s.motion = opts.fit(e.motion, opts.motion);
    if (e.blocking && !opts.keepWords) s.blocking = opts.fit(e.blocking, opts.blocking ?? 120);
    if (e.endState && !opts.keepWords) s.endState = opts.fit(e.endState, opts.blocking ?? 120);
    // Beats and the opening are Riff's reading of the shot, never the writer's words: a script gets them too, where it has none.
    if (e.beats?.length && (!opts.keepWords || !s.beats?.length)) s.beats = e.beats;
    if (e.openState && (!opts.keepWords || !s.openState)) s.openState = e.openState;
    if (e.durationSec && !opts.keepWords) s.durationSec = opts.fitLength ? opts.fitLength(e.durationSec) : e.durationSec;
    if (e.purpose) s.purpose = e.purpose;
    // A rewritten line replaces one the planner wrote, speaker for speaker and at about its length. A line the person
    // wrote (a script's, or one quoted in the brief) is never changed.
    if (e.lines && !opts.keepWords && s.dialogue?.length === e.lines.length) {
      const said = (opts.brief ?? "").toLowerCase();
      s.dialogue = s.dialogue.map((old, i) => {
        const fresh = e.lines![i]!;
        const kept = old.who.trim().toLowerCase() !== fresh.who.trim().toLowerCase() || said.includes(old.line.trim().toLowerCase()) || fresh.line.length > old.line.length * 1.3 + 8 || fresh.line.length < old.line.length * 0.6;
        return kept ? { ...old, ...(old.delivery || !fresh.delivery ? {} : { delivery: fresh.delivery }) } : { ...old, line: fresh.line, ...(fresh.delivery ? { delivery: fresh.delivery } : {}) };
      });
    }
  }
  return next;
}

/**
 * The treatment's look and world, put into the project memory only where nothing is written yet: a look, a place, a prop or a
 * person's clothes the person already wrote is never replaced. Returns the same memory when nothing was added.
 */
export function withTreatmentWorld(memory: ProjectMemory, world: TreatmentWorld, opts: { lookAsked?: boolean } = {}): ProjectMemory {
  let changed = false;
  // What a plan writes is marked as the plan's, so a plan from another brief does not inherit it and the person's own stays.
  // The plan's look never names what films it; a look the plan saved earlier is cleaned the same way.
  const saved = memory.look.bible && memory.look.bibleBy === "plan" ? lookWithoutDevice(memory.look.bible) : memory.look.bible;
  const cleaned = saved && JSON.stringify(saved) !== JSON.stringify(memory.look.bible) ? (changed = true, { ...memory.look, bible: saved }) : memory.look;
  const look = !memory.look.bible && world.look ? (changed = true, { ...memory.look, bible: lookWithoutDevice(world.look), bibleBy: "plan" as const }) : cleaned;
  const known = new Set((memory.places ?? []).map((p) => p.name.toLowerCase()));
  const newPlaces = world.places.filter((p) => !known.has(p.name.toLowerCase()));
  const knownProps = new Set((memory.props ?? []).map((p) => p.name.toLowerCase()));
  const newProps = world.props.filter((p) => !knownProps.has(p.name.toLowerCase()));
  const cast = memory.cast.map((c) => {
    if (c.wardrobe) return c;
    // A person the user gave a picture wears what the picture shows, unless their own brief asks for a change.
    if (c.kind !== "product" && c.references.length > 0 && !opts.lookAsked) return c;
    // Matched by the one rule for names, so "Presenter" in the wardrobe is "The presenter" in the cast.
    const wear = world.wardrobe.find((w) => samePerson(w.name, c.name) || c.references.some((ref) => ref.character && samePerson(w.name, ref.character)));
    if (!wear) return c;
    changed = true;
    return { ...c, wardrobe: wear.clothes, wardrobeBy: "plan" as const };
  });
  if (newPlaces.length || newProps.length) changed = true;
  if (!changed) return memory;
  return {
    ...memory, look, cast,
    ...(newPlaces.length ? { places: [...(memory.places ?? []), ...newPlaces.map((place) => ({ ...place, by: "plan" as const }))] } : {}),
    ...(newProps.length ? { props: [...(memory.props ?? []), ...newProps.map((prop) => ({ ...prop, by: "plan" as const }))] } : {}),
  };
}
