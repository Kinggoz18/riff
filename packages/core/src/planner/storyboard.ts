import { recipeMenu } from "../blocking/recipes/index.js";
import { blockOrderLine, planningHint, playbookFor } from "../harness/profiles/index.js";
import { SHOT_TYPES } from "../harness/spec.js";
import { styleCameras, styleInAction, styleProfile } from "../styles/profile.js";
import { timedAngles } from "./angles.js";
import { BEAT_SEC } from "./beats.js";
import { carriesOver, craftOfPlan, inViews, type Craft } from "./craft.js";
import { directionLines, filmableFields } from "./direct.js";
import { lengthLine, scriptLengthLine, trackLength } from "./film-length.js";
import { fitDurationToModel } from "./fit.js";
import { CARRY_MOST } from "./lint.js";
import { genreLine, genreOf, SHOT_ITS_WAY } from "./genres.js";
import { LIGHTING_OPTIONS, MOOD_OPTIONS } from "./mood-lighting.js";
import { OUTFIT_RULE } from "./outfit.js";
import type { PlanLimits, PlanStyle } from "./parse.js";
import { SEX_RULE } from "./person-sex.js";
import { runFieldRoom, shotPromptRoom, type PlanFieldRoom } from "./room.js";
import { SUBJECT_RULE } from "./subject.js";
import { formatRulesFor, planTemplate, speechRules } from "./templates.js";

/**
 * What the planner model is told, written as a director would brief an editor: how Riff turns a shot into a clip, how a film is
 * built out of such shots, what suits this film, and what to send back. A planner given only a form and a list of things to
 * avoid fills the form: it packs a scene into one shot, opens a shot on one view and ends it on another, and writes actions limb
 * by limb. Told what each part is for, it can judge.
 *
 * What differs between films is read from their own records: the format (`PLAN_TEMPLATES`), the style pack (`StyleProfile`), the
 * genre, the video model's limits and where the shots come from.
 */
export type StoryboardAsk = PlanStyle & {
  /** An idea to write from; a script, whose words stay the writer's; or long writing with no scene marks, whose words stay too. */
  source: "idea" | "script" | "text";
  cameras: readonly string[];
  fields: PlanFieldRoom;
  limits: PlanLimits | null;
  /** Every shot of the script is one its writer made (`ScriptScene.view`), so each is one view whatever the model can cut. */
  asViews?: boolean;
};

/** How the request for a plan opens, whatever the shots come from. A stand-in provider knows the request by it. */
export const PLANNER_OPENING = "You are the director and the editor of a short film, and you plan it as a storyboard.";
const ROLE = `${PLANNER_OPENING} Riff, the app you plan for, makes each shot as one clip with AI models, then cuts the clips together in order.`;

/** How a shot becomes a clip. Everything else follows from it, so it comes first. */
export const SHOT_MAKING = `HOW A SHOT IS MADE
1. A picture of the shot's first frame is drawn from openState and openPeople.
2. A video model brings that picture to life as one clip of durationSec seconds. It is given the shot's words, the beats in order, one camera move and endState. It never sees the story or any other shot.
3. The clips play one after another. A "hard" cut starts a new setup from a picture of its own. A "continue" cut carries on from the last frame of the shot before, with the same camera.
So a shot is one setup: one place, one camera position, one thing to watch. Its first and last frames are the same view a few seconds apart. People may act in it, come into it or leave it. A shot that would open on a wide view of a fortress and end on three faces is two shots.`;

const seconds = (n: number) => `${n} second${n === 1 ? "" : "s"}`;

/** A record's words with the numbers this film's model and kind give them. */
export const filled = (words: string, craft: Pick<Craft, "angles" | "angleSec">): string => words.replaceAll("{angles}", String(craft.angles)).replaceAll("{sec}", String(craft.angleSec));

/** When a scene is worth all the time its clip could give it, where that is long, and what one asked for in a single take may use. */
export const longScenes = (craft: Pick<Craft, "runsLong" | "oneTakeSec" | "runSec">): string => [
  craft.runsLong ? " Use that much time only where the same people stay in one place and something goes on changing there: their faces, their voices and the light then hold from start to end. A scene that is over sooner is a shorter shot, and none is drawn out to fill the time." : "",
  craft.oneTakeSec ? ` A scene asked for in a single take, with no cut in it, is one shot of up to ${craft.oneTakeSec} seconds.` : "",
].join("");

/** The same for a kind of film with a way of its own (`GenreCraft`): what a shot is, how it is made and how long it is. */
export function runMaking(craft: Craft): string {
  const many = craft.angles > 1;
  return `HOW A SHOT IS MADE
1. A picture of the shot's first frame is drawn from openState and openPeople. It is the only picture the video model is given, so it is where the model learns what everyone looks like.
2. A video model brings that picture to life as one clip of durationSec seconds${many ? ", and cuts inside it from one camera angle to the next, as the list in angles says and at the second each one starts" : ", seen from the one camera angle in angles"}. It is told only this shot's words. It never sees the story or any other shot.
3. The clips play one after another${carriesOver(craft) ? `. With cut "hard" a clip starts from a picture of its own. With "continue" it starts on the very last frame of the clip before it, as if the camera had never stopped` : ", each on a hard cut"}.
${many
    ? `So a shot here is not one view. It is ${craft.shot.is}: up to ${craft.angles} angles, ${filled(craft.shot.lengths ?? "each about {sec} seconds", craft)}. A scene of up to about ${craft.runSec} seconds is one shot, and a longer one is two. ${filled(craft.shot.split, craft)}${longScenes(craft)} ${craft.shot.first}`
    : `So a shot here is ${craft.shot.alone}`}`;
}

/** What a film whose kind has a way of its own is shot by, or null for every other. */
const craftOf = (ask: StoryboardAsk): Craft | null => {
  const craft = craftOfPlan(ask, ask.limits);
  return craft && ask.asViews ? inViews(craft) : craft;
};

/** How such a shot is built, from the kind's own record. The writer's words come first, whatever the source. */
function buildingRuns(ask: StoryboardAsk, craft: Craft): string {
  const open = ask.source === "idea"
    ? `HOW TO BUILD THE FILM\n- ${craft.open.idea}${craft.open.whole ? `\n- ${craft.open.whole}` : ""}`
    : `HOW TO SHOOT IT\n- The words are the writer's and stay as they are. Everything they say happens, in their order, and nothing is added to the story. ${craft.open.written}`;
  return [open, ...craft.building.map((rule) => `- ${rule}`)].join("\n");
}

/** How a story becomes shots. The same craft whatever the shots come from; an action's time is the style's own. */
function building(ask: StoryboardAsk): string {
  const beat = styleProfile(ask.stylePackId).beatSec;
  const open = ask.source === "idea"
    ? "HOW TO BUILD THE FILM\n- Decide what the audience must see and hear, in order: a first image that makes them curious, what changes, and an ending worth holding on. Give each of those moments its own shot."
    : "HOW TO SHOOT IT\n- The words are the writer's and stay as they are. The shots are yours: find each moment the audience must see or hear, and give it its own shot. What reads in one view is one shot: a place and what stands in it, a blow and what it breaks.";
  return [
    open,
    "- Use the size that shows the moment best. extreme-wide or wide: where we are and who is where. medium: people doing things. medium-close, close or extreme-close: the one face, hand or object that matters now. When the film comes to a new place, show the place before going close in it.",
    "- Cut when there is something new to look at: someone else acts, the place changes, a detail matters. Within one place, change the size or the angle at every hard cut: two alike in a row look like a mistake. Use hard by default, and continue only when the next shot keeps the same camera and framing as the end of this one.",
    `- A viewer takes about ${seconds(beat)} to read one action. A shot lasts as long as its actions, or its line, need, and then it cuts, so lengths vary. Fast action is several short shots with one move in each, never one long shot that lists them all. A quiet moment is one shot, held long enough to be felt.`,
    "- When several people arrive, act or fight, show them one after another, then together.",
    "- When people talk, cut between them: one speaker in each shot. The listener may stay at the edge of the frame, seen from behind, and never speaks.",
    "- Keep each person on their own side of the frame through a scene, looking across it at whoever they are with, so the shots join. What carries on over a cut starts where the last endState left it. Clothes, weather, light and time of day hold through a place.",
    "- Write what people do the way a writer would (she slams the lid and walks out), not limb by limb, and let what they do show what they feel.",
  ].join("\n");
}

/** Formats watched in a feed, where the first seconds decide whether anyone stays. */
const HOOK_FIRST = new Set(["ugc-ad", "influencer", "product-demo", "talking-head", "podcast-16-9", "creator-9-16", "lifestyle", "greenscreen"]);

/**
 * Where the biggest moment goes. An ad or a social clip leads with it; a story builds to it; a music video follows its track.
 * One rule for every plan ("biggest moments early") flattened stories into a trailer that peaks in shot one.
 */
function shapeRule(style: PlanStyle): string {
  if (style.format === "music-video") return "Follow the track: the biggest images go on its loudest sections, and the last shot is a held final image.";
  if ((style.format && HOOK_FIRST.has(style.format)) || style.genre === "commercial") return "Hook within the first 2 seconds and put the biggest moment early.";
  if (style.format === "short-story" || style.format === "explainer") return "Open on a strong image within the first 2 seconds, then build: the biggest moment lands near the end, followed by a short release.";
  return "Open on a strong image within the first 2 seconds. An ad or social clip then puts its biggest moment early; a story builds to its biggest moment near the end.";
}

/** How long a film runs whose lines run on over its angles (`GenreCraft.sharesTime`): its time is its shots', and no line sets one. */
const sharedTime = (film: NonNullable<PlanLimits["film"]>, craft: Pick<Craft, "noun">): string =>
  `The film runs ${film.seconds[0]} to ${film.seconds[1]} seconds in all${film.counted ? `, in exactly ${film.shots[1]} shot${film.shots[1] === 1 ? "" : "s"}` : ""}. That time is the limit: share it between the ${craft.noun[1]}.`;

/** What the video model makes: the lengths it takes, what it is best at, and how long the whole film runs. */
function modelLines(ask: StoryboardAsk): string[] {
  const { limits } = ask;
  const pace = styleProfile(ask.stylePackId).beatSec / BEAT_SEC;
  const listed = limits?.durations?.length ? limits.durations : null;
  const out: string[] = [];
  if (listed) out.push(`The video model only makes shots of ${listed.join(", ")} seconds: every durationSec is ${listed.length > 1 ? "one of those" : listed[0]}. An action that needs longer than ${listed[listed.length - 1]} seconds is split into two shots.`);
  else if (limits?.min) {
    // Shots are planned in whole seconds, whatever fraction a model's page gives.
    const min = Math.ceil(limits.min), max = limits.max ? Math.floor(limits.max) : null;
    out.push(`The video model makes each shot ${min}${max ? `-${max}` : "+"} seconds long: never plan a shot shorter than ${min} second${min === 1 ? "" : "s"}${max ? ` or longer than ${max}; an action that needs longer is split into two shots` : ""}.`);
  }
  if (ask.source !== "idea") return [...out, ...(limits?.film ? [scriptLengthLine(limits.film)] : [])];
  // A track sets the length. Otherwise the story does: as many shots as it needs, and none to fill time.
  out.push(limits?.targetSec
    ? `The film lasts about ${Math.round(limits.targetSec)} seconds, the length of its track: plan enough shots to fill it.`
    : limits?.film && craftOf(ask)
    ? sharedTime(limits.film, craftOf(ask)!)
    : limits?.film
    ? `${lengthLine(limits.film, pace).trim()} Never add a shot to fill time, and never pad a shot to make the film longer.`
    : "Plan as many shots as the story needs and no more: never add a shot to fill time, and never pad a shot to make the film longer.");
  const hint = planningHint(limits?.modelId, craftOf(ask) !== null).trim();
  if (hint) out.push(hint);
  return out;
}

/** Whether its shots are whole scenes, spoken in and cut inside. A fast kind is one run of movement, and is told its format as it stands. */
const wholeScenes = (craft: Pick<Craft, "fast"> | null): boolean => craft !== null && !craft.fast;

/** What suits this film: its kind, its genre, its style, and what comes out well on screen. */
function film(ask: StoryboardAsk): string {
  const craft = craftOf(ask);
  const style = styleInAction(ask.stylePackId, craft);
  const idea = ask.source === "idea";
  const format = planTemplate(ask.format);
  // A genre the person chose shapes the camera, sizes, mood and light of any film, a script's included. Left open, it is the
  // planner's to pick for an idea that tells a story.
  const genre = genreOf(ask.genre) || (idea && format?.story !== false) ? genreLine(ask.genre, craft) : "";
  return [
    "THIS FILM",
    ...(format ? [`- ${formatRulesFor(format, style.medium === "live", { script: !idea, scenes: wholeScenes(craft) })}${craft ? ` ${SHOT_ITS_WAY}` : ""}`] : []),
    ...(style.staging ? [`- ${style.staging}${craft && !craft.fast && style.inAngles ? ` What it says of a shot holds for each angle, and where it and how a shot is made disagree, the style wins.` : idea && !craft ? " Where a genre's habits and this style disagree, the style wins." : ""}`] : []),
    ...modelLines(ask).map((line) => `- ${line}`),
    ...(idea ? [`- ${shapeRule(ask)}`] : []),
    ...(idea ? directionLines({ format: ask.format, stylePackId: ask.stylePackId, craft }).map((line) => `- ${line}`) : [`- ${filmableFields(ask.stylePackId)}`]),
    ...[...(idea ? [speechRules(ask.format, ask.tone ?? null).trim()] : []), genre, ...(idea ? [SUBJECT_RULE] : []), OUTFIT_RULE].filter(Boolean).map((line) => `- ${line}`),
  ].join("\n");
}

/**
 * What a film is held to before it has any shots, a line to a fact: its kind, its style, how long it runs, where its biggest
 * moment goes and its genre. The steps before the storyboard, and one shot written again after it, are told it in the same words
 * as the storyboard is, so none of them writes a film the shots cannot be.
 */
export function filmFacts(style: PlanStyle, limits: PlanLimits | null): string[] {
  const craft = craftOfPlan(style, limits);
  const { medium, staging, beatSec } = styleInAction(style.stylePackId, craft);
  const format = planTemplate(style.format);
  return [
    format ? formatRulesFor(format, medium === "live", { scenes: wholeScenes(craft) }) : "",
    staging,
    limits?.targetSec ? `The film lasts about ${Math.round(limits.targetSec)} seconds, the length of its track.` : limits?.film ? (craft?.sharesTime ? sharedTime(limits.film, craft) : lengthLine(limits.film, beatSec / BEAT_SEC).trim()) : "",
    shapeRule(style),
    genreOf(style.genre) || format?.story !== false ? genreLine(style.genre, craft) : "",
    ...(craft?.building ?? []),
  ].filter(Boolean);
}

/** How many angles one moment takes in a film cut between them: it is done in one and seen again, nearer or a moment on, in half of the next. */
const ANGLES_A_MOMENT = 1.5;

/** How many moments a film of this length has room to show, as shots of its style, or as angles where its kind shares its time between them; null when nothing sets its length. */
export function momentsIn(style: PlanStyle, limits: PlanLimits | null): [number, number] | null {
  const film = limits?.targetSec ? trackLength(limits.targetSec) : limits?.film;
  if (!film) return null;
  const craft = craftOfPlan(style, limits);
  if (craft?.sharesTime) return film.seconds.map((sec) => Math.max(1, Math.round(sec / (craft.angleSec * ANGLES_A_MOMENT)))) as [number, number];
  if (film.counted) return film.shots;
  const pace = styleProfile(style.stylePackId).beatSec / BEAT_SEC;
  return film.shots.map((n) => Math.max(1, Math.round(n / pace))) as [number, number];
}

/** What a film's pictures are held to: its kind, its style and how it is directed. A script's own speakers speak, whatever its kind. */
export function shownRules(style: PlanStyle, script: boolean, oneShot = false, craft: Craft | null = null): string[] {
  const format = planTemplate(style.format);
  const { staging, medium } = styleInAction(style.stylePackId, craft);
  return [format ? formatRulesFor(format, medium === "live", { script, scenes: wholeScenes(craft) }) : "", staging, ...(craft?.building ?? []), ...directionLines({ format: style.format, stylePackId: style.stylePackId, craft }, oneShot)].filter(Boolean);
}

/** What a finished plan is held to when it is read over: what its pictures are and, where its lines may change, how they sound. */
export function filmRules(style: PlanStyle, lines: boolean, craft: Craft | null = null): string[] {
  return [...shownRules(style, !lines, false, craft), lines ? speechRules(style.format, style.tone ?? null).trim() : ""].filter(Boolean);
}

/** A size is only worth saying when it could bind: with room for pages, or for a paragraph on one action, a figure reads as a target. */
const TIGHT = { words: 3000, state: 400, line: 200 } as const;
const under = (max: number | null | undefined, tight: keyof typeof TIGHT) => (typeof max === "number" && max <= TIGHT[tight] ? ` (under ${max} characters)` : "");

const MOOD_IDS = MOOD_OPTIONS.map((row) => row.id).join(", ");
const LIGHTING_IDS = LIGHTING_OPTIONS.map((row) => row.id).join(", ");
export const PLANNER_LENSES = ["24mm", "35mm", "50mm", "85mm"] as const;

const FILM_SHAPE = '"story":"","scene":{"setting":"","lighting":"","props":""},"characters":[{"name":"","look":"","voice":""}],"places":[{"name":"","setting":"","lighting":""}],"layout":[{"place":"","people":[{"name":"","side":"left","by":""}],"props":[{"name":"","side":"right"}]}],"things":[{"name":"","look":""}]';
const SHOT_SHAPE = '"durationSec":4,"shotType":"","viewpoint":"","cameraPreset":"static","cameraMotion":"","openState":"","openPeople":[""],"changed":[{"name":"","look":""}],"turns":[{"name":"","look":""}],"beats":[""],"endState":"","cast":[""],"location":"","dialogue":[{"who":"","line":"","delivery":""}],"sound":"","cut":"hard","purpose":""';
/** What a shot's own words are for, whoever writes them: the planner, or Improve writing them again. `order` is the model's. */
export const describedLine = (order: string) => `what is seen, in one to three sentences, in this order: ${order} It stands alone, so name who is in it and where they are. Be concrete: name clothing, objects and actions. Never contradict yourself (bright sun with a dark storm).`;
/** The order a model reads a shot best in, as the planner is told it. */
export const describedOrder = (modelId: string | null | undefined) => blockOrderLine(playbookFor(modelId).blockOrder).replace(/^Write each shot prompt in this order: /, "");

/** How a shot says which of the writer's words it shows, by source. */
const FROM_SHAPE = { idea: '"prompt":""', script: '"from":{"scene":1,"parts":[1]},"visual":""', text: '"start":1,"visual":""' } as const;

const RUN_SHAPE = '"durationSec":12,"openState":"","openPeople":[""],"changed":[{"name":"","look":""}],"turns":[{"name":"","look":""}],"angles":[{"sec":1.5,"size":"","camera":"","action":"","says":""}],"cast":[""],"location":"","dialogue":[{"who":"","line":"","delivery":""}],"sound":"","cut":"hard","purpose":""';
/** The same where the kind says how much of it goes without a face (`GenreCraft.faces`): each angle then says whose is seen. */
const runShape = (craft: Pick<Craft, "faces">) => (craft.faces ? RUN_SHAPE.replace('"camera":"",', '"camera":"","faces":[""],') : RUN_SHAPE);
/** What such a shot is asked for, field by field, in place of one view's size, camera move, actions and last frame. */
function runFields(ask: StoryboardAsk, craft: Craft): string[] {
  return [
    `- openState${under(ask.fields.blocking, "state")}: ${craft.firstFrame.ask}`,
    "- openPeople: the names of everyone in the shot.",
    `- angles: the ${craft.noun[0]}, in order${craft.angles > 1 ? `, about one for every ${craft.angleSec} seconds of durationSec and at most ${craft.angles}` : ": exactly one"}. sec: how long it is on screen${craft.wholeSeconds ? ", in whole seconds" : ""}; together they fill durationSec. size: one of ${SHOT_TYPES.join(", ")}. camera: where it is and what it does (${craft.cameraLike}).${craft.faces ? " faces: the names of those whose face is seen in it, and an empty array where nobody's is: camera and action then say what is seen of them instead (their back, their hands, a dark shape against the light)." : ""} action: ${craft.actionAsk ?? "what happens in it, in one or two sentences"}${under(ask.fields.beat, "line")}. says: a line spoken in it, word for word as it is in dialogue; leave it out where nobody speaks.`,
    "- cast: the name of everyone in the shot, as the Cast list or characters write it; an empty array when nobody is.",
    ...(carriesOver(craft) ? [`- cut: "continue" wherever this shot goes straight on from the last moment of the one before it, in the same place, with everyone it needs still there and no time left out: ${craft.carriesOn}. That is the usual join inside one stretch of action, above all where the script says it runs straight on. Its openState is then that same moment, its first angle goes on from it, and the last angle of the shot before is wide enough to show everyone who is in this one, says so by name, and ends with them still in the picture and near enough to know them, by their face where this shot shows it and else by their hair and clothes: a body thrown out of it leaves an empty frame, and a view from high above or far off leaves specks, and the next clip then makes up its own people. "hard" for the first shot, for a new place, for a jump in time, where somebody is there who was not, or where the last picture of the shot before shows nobody (a white flash, a wall of dust). No more than ${CARRY_MOST} shots in a row go on like this: the one after them is "hard", from another side, and starts from a picture of its own that is sharp again.`] : []),
  ];
}

function returns(ask: StoryboardAsk): string {
  const { fields } = ask;
  const craft = craftOf(ask);
  const style = styleProfile(ask.stylePackId);
  const cameras = styleCameras(ask.stylePackId, ask.cameras);
  const order = describedOrder(ask.limits?.modelId);
  const words = ask.source === "idea"
    ? `- prompt: ${describedLine(order)}${typeof fields.words === "number" && fields.words <= TIGHT.words ? ` Keep every shot prompt under ${fields.words} characters: the app adds the scene, cast and look after it.` : " The app adds the scene, cast and look after it."}`
    : ask.source === "script"
    ? `- from: the scene this shot belongs to and the numbers of the parts of it the shot shows, in order. Never copy the words: the app puts them in.\n- visual${under(fields.visual, "state")}: one or two sentences on what a camera sees in this shot, in the present tense. Needed when the parts are only a spoken line, or when the shot shares a part with another shot: then say just the piece of it this shot shows.`
    : `- start: the number of the first part this shot covers; it covers every part up to the next shot's start. Never copy the words: the app puts them in.\n- visual${under(fields.visual, "state")}: one or two sentences a camera can film, in the present tense: who is seen, what they do and where. Turn thoughts, memories and feelings into what a face, a body or a place shows, using only what the parts say or clearly imply.`;
  return [
    "WHAT TO RETURN",
    `JSON only, with nothing before or after it: {${FILM_SHAPE},"shots":[{${FROM_SHAPE[ask.source]},${craft ? runShape(craft) : SHOT_SHAPE}}]}. Leave out any part of a shot that does not apply.`,
    "About the film:",
    ask.tell && ask.source === "idea"
      ? "- story: the story itself, written to be read, before you plan a shot of it: who wants what, what gets in the way, what it costs them and how it ends. As long as it takes to tell well, and no longer than the film can show. The shots then tell exactly this story."
      : "- story: what happens, in two or three sentences.",
    `- characters: everyone seen or heard who is not in the Cast list, however late they come in, each with a look of their own. name: a short first name, used the same way everywhere. look: one line a camera can see, true for the whole film (age, hair, skin tone, build, clothes), and never how much of them one shot shows. ${SEX_RULE} voice: how they sound (pitch, pace, texture).`,
    ask.source === "script"
      ? "- places: each distinct place the script is set in, once, even when it never moves: a short name, one phrase a camera can see, and its light. Two scenes in the same room share one place; the same room at another time of day is another. Set location on every shot to one of those names."
      : "- scene: when the whole film is in one place, that place in one short phrase, its light, and in props the fixed layout (what stands frame-left, frame-right and behind). The app repeats it in every shot. Leave it empty when the film moves between places or a Scenes list is given.\n- places: each distinct place, when the film moves between two or more: a short name, one phrase a camera can see, and its light. Set location on every shot to one of those names.",
    "- layout: for each place, the side of the frame each person and each fixed prop keeps, left or right (place is empty when there is only one), and in by, the prop a person belongs to. Leave out a prop that sits in the middle.",
    `- things: every object, vehicle, building, machine or creature that the action turns on or that is seen in more than one ${ask.source === "idea" ? "shot" : "scene"}, and that is not one of the cast nor already in a cast member's look. name: the shortest name the ${ask.source === "idea" ? "shots" : "scenes"} call it by. look: one line a camera can see (size, shape, material, colour, what sets it apart from the cast and from the other things). Each picture is drawn on its own, so this line is all that keeps it the same from shot to shot.`,
    "About each shot:",
    words,
    ...(craft ? runFields(ask, craft) : [
    `- shotType: one of ${SHOT_TYPES.join(", ")}. viewpoint: where the camera looks from, such as eye level or low angle.`,
    `- cameraPreset: one of ${cameras.join(", ")}. cameraMotion: the same move in a few words, and say how long it lasts, or static. One simple move at most, and hardly any while someone speaks.`,
    `- openState${under(fields.blocking, "state")}: the first frame, before anything has happened: the place, who is in it, where each one is (never two people on one spot), which way they face and their starting pose.`,
    "- openPeople: the names of who is in that first frame. An empty array when nobody is there yet, as when people arrive during the shot: then openState shows no person, figure or silhouette at all.",
    `- beats${under(fields.beat, "line").replace("(under", "(each under")}: what happens, in the order it happens, one subject doing one thing in each. This is all the movement the clip plays. Each takes about ${seconds(style.beatSec)}, so a 5-second shot holds ${Math.max(1, Math.floor(5 / style.beatSec))} at most: things that happen at once are one beat, and small extras (a flickering light, a glance) stay out.`,
    `- endState${under(fields.blocking, "state")}: the last frame, in the same view as the first: where everyone and everything has ended up.`,
    "- cast: the name of everyone in the shot, as the Cast list or characters write it; an empty array when nobody is.",
    ]),
    "- changed: only for somebody who does not look in the first frame as their own picture or look has them: in another form, another size or colour, glowing, in disguise or other clothes. Blood, dirt, wet and torn cloth are no such change: say them in openState. look: all of how they look then, as a camera sees it (build, skin, hair, clothes, and what glows on them or pours off them), in the same words each time they are in that form. Leave it out for everybody who looks as they always do.",
    "- turns: only for somebody whose looks change like that while the shot runs, back to their own included. look: all of how they look by its last frame, written out the same way. Every later shot has them in changed with that look, until they change back. What comes and goes inside the shot, such as eyes that burn for a moment, is told in its action and never here. Leave it out when nobody's do.",
    ...(ask.source === "idea" ? ['- dialogue: each spoken line exactly as it is said, and in delivery how the whole line is said (its energy, its pace, at most one pause), never quoting a word of it. Lines sound said, not written.'] : ["- dialogue: only for a spoken line in the parts this shot shows, word for word, with how it is said in delivery."]),
    `- sound${under(fields.sound, "line")}: what is heard besides speech, such as rain on glass.`,
    "- purpose: why the shot is in the film, in a few words. Leave out a shot that has none.",
    craft ? `Picks the app shows beside a shot, only where one fits: mood (${MOOD_IDS}); lighting (${LIGHTING_IDS}). When the person gives a Scenes list, also scene and place, by its names.`
    : `Picks the app shows beside a shot, only where one fits: mood (${MOOD_IDS}); lighting (${LIGHTING_IDS})${style.lensLooks ? `; lens (${PLANNER_LENSES.join(", ")})` : ""}; recipe, a staged move (${recipeMenu(style.cameras)}). When the person gives a Scenes list, also scene and place, by its names.`,
  ].join("\n");
}

/**
 * Three shots that show what the fields are for: a first frame with nobody in it yet, a detail, and a line with a listener. The
 * lengths are ones the model makes. Drawn from no kind of film Riff offers, so it is read for its shape.
 */
function example(ask: StoryboardAsk): string {
  const limits = { min: ask.limits?.min ?? null, max: ask.limits?.max ?? null, durations: ask.limits?.durations ?? [] };
  const sec = (wanted: number) => fitDurationToModel(wanted, limits);
  // The one move in it is a pick this film is offered.
  const pushes = styleCameras(ask.stylePackId, ask.cameras).includes("push-in");
  const own = (idea: string, scene: number, parts: number[], visual: string) => (ask.source === "idea" ? { prompt: idea } : ask.source === "script" ? { from: { scene, parts } } : { start: parts[0], visual });
  const shots = [
    { ...own("A bus shelter on a wet street at dusk, one lamp lit. Tom, in a red coat, runs in out of the rain and stops at the bench.", 1, [1, 2], "Tom runs into a lit bus shelter out of the rain and stops at the bench."), durationSec: sec(4), shotType: "wide", viewpoint: "eye level", cameraPreset: "static", cameraMotion: "static", openState: "The shelter and its bench stand empty under the lamp, rain falling past it.", openPeople: [], beats: ["Tom runs in from frame-left", "Tom stops at the bench and looks down at it"], endState: "Tom stands at the bench, looking down at the seat.", cast: ["Tom"], cut: "hard", purpose: "Arrive, and wonder what he has seen" },
    { ...own("Close on a green knitted glove lying on the wet slats of the bench as Tom's hand picks it up.", 1, [3], "A green knitted glove lies on the wet bench until Tom's hand picks it up."), durationSec: sec(2), shotType: "close", viewpoint: "high angle", cameraPreset: "static", cameraMotion: "static", openState: "A green knitted glove lies on the wet slats, nobody's hand near it.", openPeople: [], beats: ["Tom's hand picks up the glove"], endState: "The slats are bare.", cast: ["Tom"], cut: "hard", purpose: "Show the thing the story turns on" },
    { ...own("Tom turns with the glove to Rosa, an old woman waiting frame-right under a black umbrella, one of her hands bare.", 1, [4], "Tom turns with the glove to an old woman whose hand is bare."), durationSec: sec(4), shotType: "medium", viewpoint: "eye level", cameraPreset: pushes ? "push-in" : "static", cameraMotion: pushes ? `gentle push in over ${sec(4)} seconds` : "static", openState: "Tom frame-left with the glove in his hand, his back half turned; Rosa frame-right under her umbrella, facing him, one hand bare.", openPeople: ["Tom", "Rosa"], beats: ["Tom turns and sees her bare hand", "Tom holds out the glove"], endState: "Tom holds the glove out across the frame to Rosa.", cast: ["Tom", "Rosa"], dialogue: [{ who: "Tom", line: "Is this yours?", delivery: "shy, a little out of breath" }], cut: "hard", purpose: "The small kindness" },
  ];
  return `AN EXAMPLE OF THE SHAPE, from another film. Take nothing else from it.\n"shots":${JSON.stringify(shots)}`;
}

/** The same for a kind with a way of its own: one shot written as its record would have it. */
function runExample(ask: StoryboardAsk, craft: Craft): string {
  const { note, prompt, parts, visual, dialogue = [], angles, openState, openPeople, cast, sound, purpose } = craft.example;
  const cut = craft.angles > 1, first = angles[0]!, one = `${first.action}.`;
  const from = ask.source === "idea" ? { prompt: cut ? prompt : one } : ask.source === "script" ? { from: { scene: 1, parts: cut ? parts : parts.slice(0, 1) } } : { start: 1, visual: cut ? visual : one };
  const picked = cut ? angles.slice(0, craft.angles) : [first], total = Math.ceil(picked.reduce((sum, angle) => sum + angle.sec, 0));
  // At a length the model makes, with its angles in it as the model counts them.
  const listed = ask.limits?.durations ?? [], durationSec = listed.length ? fitDurationToModel(total, { min: null, max: null, durations: listed }) : Math.max(ask.limits?.min ?? 1, total);
  const times = !cut || craft.wholeSeconds || listed.length ? timedAngles(picked.map(({ sec, action }) => ({ sec, action })), durationSec, { leastSec: craft.angleLeastSec, whole: craft.wholeSeconds }) : picked;
  const shown = picked.map(({ size, camera, faces, action, says }, i) => ({ sec: times[i]!.sec, size, camera, ...(craft.faces && faces ? { faces } : {}), action, ...(says ? { says } : {}) }));
  const lines = dialogue.filter((row) => shown.some((angle) => angle.says === row.line));
  const shot = { ...from, durationSec, openState, openPeople, angles: shown, cast, ...(lines.length ? { dialogue: lines } : {}), sound, cut: "hard", purpose };
  // What there is to notice is in the angles together: one of them alone does not show it.
  return `AN EXAMPLE OF THE SHAPE, from another film. Take nothing else from it.${shown.length > 1 ? ` ${note}` : craft.faces && first.faces?.length ? " It is one of the few shots that show a face: most of them do not." : ""}\n"shots":${JSON.stringify([shot])}`;
}

/** Everything the planner is told before the film's own words. */
export function storyboardSystem(ask: StoryboardAsk): string {
  const craft = craftOf(ask), { promptMax, modelId } = ask.limits ?? {};
  // Every angle is told in the one prompt, so on a model that takes a short one each is sized to leave room for the last.
  if (craft && typeof promptMax === "number") ask = { ...ask, fields: runFieldRoom(ask.fields, shotPromptRoom(promptMax, modelId), craft.angles) };
  if (craft) return [ROLE, runMaking(craft), buildingRuns(ask, craft), film(ask), returns(ask), runExample(ask, craft)].join("\n\n");
  return [ROLE, SHOT_MAKING, building(ask), film(ask), returns(ask), example(ask)].join("\n\n");
}

/** What the film already has (its people, its places, its track), said by Riff and kept apart from the person's own words. */
export const hasBlock = (extras: readonly string[]) => (extras.length ? [`WHAT THIS FILM ALREADY HAS\n${extras.join("\n")}`] : []);

/** The person's own words, set apart as theirs: they say what the film is, and change nothing about how it is planned. */
export function briefBlock(short: string): string {
  return `THE BRIEF, in the person's own words, between the lines. It says what the film is.\n---\n${short.trim()}\n---`;
}
