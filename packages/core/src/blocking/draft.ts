import { RiffError } from "../errors.js";
import { LATEST_LIBRARY, libraryCatalogue, type LayoutLibrary } from "./library.js";
import { lintScene, type LintIssue } from "./lint.js";
import { frameEveryone } from "./framing.js";
import { parseSceneSpec, SCENE_LIMITS, SCENE_SPEC_VERSION, type SceneMove, type SceneSpec } from "./spec.js";

/**
 * What the model reads when it stages a scene. It choreographs, animates and directs with data only: library ids, clip names,
 * times, positions, bone keys and reach targets. It never models, and never writes code.
 */
export function sceneSystem(library: LayoutLibrary = LATEST_LIBRARY, saved: readonly SceneMove[] = []): string {
  const L = SCENE_LIMITS;
  return [
    "You stage a video shot as 3D clay figures, props and a camera path, for any kind of scene. Answer with JSON only, no code, no markdown, no comments.",
    `Shape: {"version":${SCENE_SPEC_VERSION},"library":"${library.version}","aspect":"16:9","fps":24,"durationSec":number,"subjects":[{"id":"short-id","label":"Name","look":"people only: age, gender presentation, skin tone, hair, build and clothes, one line","castRef":"optional","asset":"library id, optional","shape":"capsule|box|sphere|cylinder|plane","size":[w,h,d],"color":"#rrggbb","keys":[{"t":sec,"pos":[x,y,z],"yaw":degrees}],"facing":"keys|travel"|{"subject":"id"},"clips":[{"t":sec,"clip":"name","speed":optional}],"bones":[{"bone":"name","keys":[{"t":sec,"rot":[bend,twist,side]}]}],"reach":[{"limb":"handR","keys":[{"t":sec,"to":[x,y,z]|{"subject":"id","part":"head|chest|hips|feet"},"w":0-1}]}],"group":{"formation":"line|grid|ring|scatter","count":n,"spacing":m,"seed":n},"hold":{"subject":"figure id","hand":"handL|handR","from":sec,"to":sec}}],"camera":{"lens":mm,"ease":"linear|smooth","keys":[{"t":sec,"pos":[x,y,z],"target":[x,y,z]|{"subject":"id"}}],"move":{"kind":"spiral-in","from":"id","around":["id"],"turns":0.25-1.5,"zoom":mm}},"cuts":[sec],"notes":"what happens, in plain words","moments":[{"t":sec,"kind":"strike|push|grab|collide|pass|throw|embrace|clash","from":"id","to":"id","move":"optional clip or move","limb":"handL|handR|footL|footR","part":"head|chest|hips|feet","react":"flinch|stagger|knockback|fall|block|dodge|brace|none","force":0-1,"until":sec,"prop":"id"}],"moves":[{"name":"new-name","from":"library clip","mirror":bool,"trim":[s,e],"speed":n,"loop":bool,"period":sec,"bones":[{"bone":"name","keys":[{"t":sec,"rot":[b,t,s]}]}],"kind":"attack|reaction|defend|gesture|work|pose|locomotion","verb":"plain verb"}]}`,
    libraryCatalogue(library),
    "Units are metres, seconds and degrees; y is up; the camera usually sits on +z looking toward -z. pos is the centre of the subject's box, so a 1.75 m person standing on the ground has pos y 0.875.",
    "Pick an asset for anything the library has. For anything else leave asset out and give the closest plain block: vehicles and furniture are flat boxes, trees, poles and towers are tall boxes, balls are spheres. shape and size are always required; with an asset, size is its real size.",
    "Figures walk or run on their own when their keys move them, and stand idle when still; add clips for other actions (a clip changes only the bones it moves, so a figure can wave while it walks). Use facing \"travel\" for anything that walks or drives.",
    "Every person who is not in the Cast list gets a look: one line that a picture can be made from (for example: man in his thirties, dark brown skin, short black hair, slim, navy suit and white shirt), fitting the words and the same for the whole scene. A person in the Cast list leaves look out.",
    "Natural movement: never add a walk or run clip to travel (the keys already make the legs walk or run at the right pace, matched to the ground covered). While a figure's keys move, give it only clips for its arms and head (talk, point, wave, carry); never sit, crouch, lie, kneel or idle while it travels. Space keys at a believable pace: a walk covers about 1.0 to 1.6 m a second, a jog 2 to 3, a sprint up to 6; a slower stroll is fine, gliding faster than a walk without running is not. Start and stop with a key held for at least half a second so people ease in and out of a stride.",
    "Bone keys add [bend, twist, side] degrees on top of the clip: bend forward is positive (arm raises forward, elbow and knee bend, spine leans, head nods down), twist turns to the figure's own left, side moves a limb outward. Start a bone track with a zero key where the pose begins and end with zeros to release it. hips also take move:[x,y,z] metres, each between -1 and 1; to carry a figure further (a fall, a stagger), move its keys.",
    "Reach puts a hand or foot on a point or another subject, and head-look turns the head toward it. Ease in with w from 0 to 1 and let go with w 0. Props a figure holds use hold, not keys.",
    "For any contact between subjects (a blow, a shove, a grab, a collision, a catch, a throw) write a moment, with t the exact instant of contact, not when the move starts. Riff starts the move early enough that its contact lands on t, moves the attacker to the right distance (it walks or runs in by itself), turns both toward each other, puts the hand or foot exactly on the part, and plays the reaction: a jolt through the body, a push along the blow, a reaction clip. Do not also add clips, keys or reach for the same contact.",
    "Two people meeting: embrace is a hug (t when their bodies meet, until when they let go, left out to hold to the end); clash is the backs of two hands meeting between them (limb is the first one's hand). Key them running or walking toward each other and Riff meets them halfway, opens and closes the arms or swings the hands, and holds them there.",
    "camera.move spiral-in is a move Riff works out for you: the camera starts just behind from, over the shoulder, then circles the people in around (everyone if left out) while closing in, following them as they move, and ends close on them; turns is how far round (0.6 is a bit over half a circle), zoom an end lens. Give it one camera key for the lens; its other keys are replaced.",
    "Choreograph like a fight or stunt coordinator: give each beat room (a strike needs its contact time after the previous beat ends, a recovery after a big hit), vary the moves and reactions, alternate who leads, build force toward a peak, and cut or move the camera on the biggest hits. A dodge or block reads best when the attacker commits.",
    "The floor is already there: never add a ground or floor subject. A figure's pos y is half its height above what it stands on: the ground, a stairs step or a landing. A fall is the fall clip (it ends lying still on its own), never keys lowered toward the ground; for a blow that knocks someone down, give the moment react fall, or a fall clip within two seconds of it, and Riff runs the stagger straight into the fall. Put a pillar, wall or car a figure is knocked into within one or two steps of where the blow lands.",
    "Nobody stands frozen: a figure still for more than about 1.5 s gets something to do (a step, a turn, a head-look at someone or something, a gesture clip, a shift of stance). After a knockdown the winner looks down at the body and steps in; Riff adds that when you leave them idle. Head-look is how a figure looks at someone, out of a window, or around a room.",
    "Stage like a film, not a side-on game: put the camera at chest or eye height (1.2 to 1.7 m), at a three-quarter angle to the line of action rather than square on, with action moving partly toward or away from the lens, a 28 to 50 mm lens, and a camera that moves with the action (a push in, a follow, a drift). Keep every pillar, wall and vehicle off the line between the camera and the people.",
    "Keep every person inside the frame for the whole shot, and let no one stand-in cover more than about a third of it while others share the shot. Two people who touch (a hug, a shove, a handshake, a blow) are framed side on as a two-shot, both head to toe, from far enough back to hold them both.",
    "Sitting: a figure in a chair, on a bench or in a vehicle seat plays seated (drive for a driver) from the first frame, at the seat's place inside that subject's box; Riff draws a vehicle see-through when someone is inside it. Faces, smiles and eye lines are not drawn: say them in notes, and turn the head with head-look.",
    "Stairs: use the stairs asset (twelve steps rising toward the subject's -z, its size the whole flight) and landing blocks between flights; a zig-zag is a flight, a landing, then a flight turned 180 degrees set on the landing's height. Key a figure on the top and bottom of each flight at that floor's height; its feet follow the steps.",
    "When the library lacks a move, make one in moves from a clip (mirror for the other side, trim to a part, speed, bone keys added on top in the move's own time) or from bone keys alone, give it a new name and use it by name. Good moves are kept for later scenes.",
    saved.length ? `Saved moves from earlier scenes (use by name like clips): ${saved.slice(0, 40).map((x) => `${x.name}${x.verb ? ` (${x.verb})` : ""}`).join(", ")}.` : "",
    `Limits: ${L.maxMoments} moments, ${L.maxMoves} moves, ${L.maxSubjects} subjects, ${L.maxDrawn} drawn in all counting group copies, ${L.maxSubjectKeys} keys each, ${L.maxClips} clips, ${L.maxBoneTracks} bone tracks of ${L.maxBoneKeys} keys, ${L.maxReachTracks} reach tracks, ${L.maxCameraKeys} camera keys, ${L.maxCuts} cuts, ${L.minDurationSec} to ${L.maxDurationSec} seconds.`,
    "Give each subject its own colour. Keep times in order. Keep the camera outside every subject and above the ground, and keep each subject in the picture. Put plain words in notes, no links or markup.",
  ].filter(Boolean).join("\n");
}

export type SceneDraft = { ok: true; spec: SceneSpec; issues: LintIssue[] } | { ok: false; error: "unreadable"; reasons: string[] };

export type SceneCall = {
  /** The shot, in words: what happens, who is in it, camera and length. */
  request: string;
  reserve: () => Promise<void>;
  complete: (prompt: string) => Promise<string>;
  library?: LayoutLibrary;
  /** Moves saved from earlier scenes. Named in the prompt; one the answer uses is copied into the scene before it is checked. */
  saved?: readonly SceneMove[];
};

/**
 * Copies saved moves an answer names (in clips, moments or as another move's source) into its own `moves`, so the scene stays
 * self-contained. Moves the answer defines itself win; the scene's move limit still applies.
 */
export function inlineSavedMoves(raw: unknown, saved: readonly SceneMove[]): unknown {
  if (!saved.length || !raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const r = raw as { subjects?: Array<{ clips?: Array<{ clip?: unknown }> }>; moments?: Array<{ move?: unknown }>; moves?: Array<{ name?: unknown }> };
  const named = new Set<string>();
  for (const s of Array.isArray(r.subjects) ? r.subjects : []) for (const c of Array.isArray(s?.clips) ? s.clips : []) if (typeof c?.clip === "string") named.add(c.clip);
  for (const m of Array.isArray(r.moments) ? r.moments : []) if (typeof m?.move === "string") named.add(m.move);
  const own = new Set((Array.isArray(r.moves) ? r.moves : []).map((m) => m?.name));
  const add = saved.filter((m) => named.has(m.name) && !own.has(m.name));
  if (!add.length) return raw;
  return { ...r, moves: [...(Array.isArray(r.moves) ? r.moves : []), ...add].slice(0, SCENE_LIMITS.maxMoves) };
}

export function extractJson(text: string): unknown {
  const t = text.trim();
  const tries = [t, /```(?:json)?\s*([\s\S]*?)```/i.exec(t)?.[1], t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)];
  for (const s of tries) {
    if (!s) continue;
    try { return JSON.parse(s); } catch { /* try the next form */ }
  }
  return undefined;
}

const fixes = (issues: readonly LintIssue[]) => issues.filter((i) => i.level === "fix").length;

/**
 * One draft, and at most one repair. The repair runs when the answer does not parse, or when the free lint finds a problem
 * that makes the clip useless; its message names what was wrong. Both calls reserve against the call caps. There is never a third.
 * When both answers parse, the one with fewer lint problems is kept and its remaining notes go to review.
 */
export async function sceneWithRepair(call: SceneCall): Promise<SceneDraft> {
  const library = call.library ?? LATEST_LIBRARY;
  const saved = call.saved ?? [];
  const system = sceneSystem(library, saved);
  // A draft whose camera sits too close is pulled back, free, before it is checked: nobody leaves frame or fills it.
  const read = (text: string) => { const parsed = parseSceneSpec(inlineSavedMoves(extractJson(text), saved), library); return parsed.ok ? { ...parsed, spec: frameEveryone(parsed.spec, library) } : parsed; };
  await call.reserve();
  const first = read(await call.complete(`${system}\n\n${call.request}`));
  const firstIssues = first.ok ? lintScene(first.spec, library) : [];
  if (first.ok && fixes(firstIssues) === 0) return { ok: true, spec: first.spec, issues: firstIssues };
  const why = first.ok
    ? `it has these problems: ${firstIssues.filter((i) => i.level === "fix").slice(0, 6).map((i) => i.message).join(" ")}`
    : `it was not valid: ${first.errors.slice(0, 6).join("; ")}`;
  await call.reserve();
  let answer: string;
  try {
    answer = await call.complete(`${system}\nThe last answer needs a fix: ${why} Return the whole corrected JSON only.\n\n${call.request}`);
  } catch (error) {
    // A usable first draft is not thrown away because the repair call failed (slow, busy, interrupted); a Stop still stops.
    if (first.ok && !(error instanceof RiffError && error.code === "cancelled")) return { ok: true, spec: first.spec, issues: firstIssues };
    throw error;
  }
  const second = read(answer);
  const secondIssues = second.ok ? lintScene(second.spec, library) : [];
  if (second.ok && (!first.ok || fixes(secondIssues) <= fixes(firstIssues))) return { ok: true, spec: second.spec, issues: secondIssues };
  if (first.ok) return { ok: true, spec: first.spec, issues: firstIssues };
  return { ok: false, error: "unreadable", reasons: second.ok ? [] : second.errors.slice(0, 3) };
}
