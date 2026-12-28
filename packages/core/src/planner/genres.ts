import { ACTION_CRAFT, CHASE_CRAFT, SPORT_CRAFT } from "./moving-crafts.js";
import { AD_CRAFT } from "./selling-crafts.js";
import { COMEDY_CRAFT, DOCUMENTARY_CRAFT, DRAMA_CRAFT, ROMANCE_CRAFT, THRILLER_CRAFT, WORLD_CRAFT } from "./story-crafts.js";

/**
 * Film grammar per genre: how long shots run, which sizes and moves carry it, and its light. One plan follows one genre. The
 * person may choose it; otherwise the planner picks the one that fits the brief. The same planner engine runs every genre.
 */
export type Genre = {
  id: string; label: string; rules: string;
  /** The same grammar in a line, for a planner that still has to pick: every genre in full buried the film under seven it is not. */
  gist: string;
  /** The check passes or fails a take on its motion as well as its look. Action is about the movement: a take with the right
   *  people and the wrong or frozen motion has missed the shot. Every other genre gates motion as Settings say. */
  motionGates?: true;
  /** What this kind asks of the steps where it differs from the others. Absent: each step does what it does for all. */
  craft?: GenreCraft;
};

/**
 * How a kind of film is shot, cut, spoken and judged. The same steps run for every kind, in the same order; each reads its answer
 * here. Made of single views that begin and end at rest, any film is a row of posed pictures, a quiet one too: what differs is how
 * long a view is worth, what the camera does in it and what has to happen there.
 *
 * A shot is cut between several camera angles inside its one clip, on a video model that follows a list of them
 * (`ModelPlaybook.clipShotsMax`). On any other model it is one angle, and the cutting is between the clips.
 *
 * It belongs to a genre (a fight, a drama, a product ad) or to a format (`PlanTemplate.craft`: a creator's ad, an explainer, a
 * music video). A story nobody gave a genre, and a film nobody gave a format, is shot as any scene of a film is (`FILM_CRAFT`).
 */
export interface GenreCraft {
  /** What a shot planned by it keeps (`ShotSpec.craft`), so its pictures, its clip, its check and Improve read the same record. */
  id: string;
  /** About how long one angle stays on screen, and the shortest one is asked to be, in seconds: the pace of the cutting. */
  angleSec: number;
  angleLeastSec: number;
  /**
   * Its lines run on over its angles, so a film's time is shared between its shots and not counted out in lines and single views.
   * The steps that write a film before its storyboard are told so too. Absent: they are told what every other film is.
   */
  sharesTime?: true;
  /** Words a second its lines are said at, before any voice of the film is known. */
  linePace: number;
  /** About how long one shot is worth keeping in one clip, in seconds, where the model makes one that long. */
  runSec: number;
  /**
   * A scene of it is worth one clip for as long as the model can go on cutting it: the same people in one place, whose faces,
   * voices and light hold from start to end where a second clip would draw them again. It then runs for as many angles as a clip
   * of the model holds, at this kind's own pace, and `runSec` is the least of that. Absent: `runSec` is where a new clip is
   * better, whatever the model can do. A fight has spent its bodies by then, and a song or an ad is cut quicker than that.
   */
  runsOn?: true;
  /**
   * What goes straight on from one shot into the next in it, as examples in the middle of a sentence. Such a shot starts on the last
   * frame of the one before, so a body in the air, or a form somebody has just taken, is there as it was. Absent: every shot of it is
   * a view of its own, from a picture of its own, as in anything cut to a track, sold or explained.
   */
  carriesOn?: string;
  /** What its genre is in a line where it is shot this way, in place of the genre's own (`Genre.rules`), which a style that cannot carry it keeps. */
  line?: string;
  /** One shot of it, and several, as they are spoken of: "run of action", "runs of action". */
  noun: readonly [one: string, many: string];
  /** What one shot is, told to the planner before anything else. */
  shot: {
    /** Cut between angles inside its clip: what it is, and what it is cut like. */
    is: string;
    /** How long its angles are beside each other, after how many there may be; `{sec}` is `angleSec`. Absent: each about that long. */
    lengths?: string;
    /** When a scene is a second shot before its time is up, and the same as conditions, each in a few words; `{angles}` is how many angles a clip may hold. */
    split: string; splitIf: readonly string[];
    /** What the first angle holds, since the clip starts from its picture. */
    first: string;
    /** On a model that makes one view to a clip. */
    alone: string;
    /** How the beats a film was first written in become such shots. */
    beats: string;
  };
  /**
   * Where the planner starts: from an idea, and from words that are the writer's. `whole` is what makes a story of it, with a start and
   * an end: told with the idea, and to the step that writes the film before it has shots. Absent: it tells none (an ad, a song).
   */
  open: { idea: string; whole?: string; written: string };
  /** How such a film is built and cut, told to the planner a line to a rule. `{camera}` stands where `camera` goes, and `{lengths}` where `lengths` does. */
  building: readonly string[];
  /** What the camera does in it, where a style that is not filmed says that its own way (`styled`). */
  camera?: string;
  /** How long its angles last beside each other, where a style that is looked at for longer says that its own way (`StyleProfile.inAngles`). */
  lengths?: string;
  /**
   * The same in a drawn, painted, pixel or clay film, in place of the words that only footage can follow. The style says how its
   * own camera and its own cuts behave (`StyleProfile.inAngles`), and that is told after it. A fast kind has none: a style that
   * can carry one says all of it (`StyleProfile.inAction`).
   */
  styled?: { camera: string; motion: string; livelier: string; /** What `review` faults only in footage, and what stands there instead. */ review?: ReadonlyArray<readonly [string, string]> };
  /**
   * What changes where Riff makes the voices itself: it can match one person's lips to one voice in a clip, so people who talk
   * together each have shots of their own. `rule` stands in `building` in place of `instead`, and `splitIf` is one more reason to
   * split a scene. Absent: one person speaks in most shots of it already, or nobody's mouth is what it is about.
   */
  ownVoices?: { instead: string; rule: string; splitIf: string };
  /** Every shot of it is made as one view, whatever the model can cut or the planner writes: a photo that comes alive shows what the photo shows. */
  oneView?: true;
  /** `motion` for a shot with nobody in it: told of hands and faces, a model draws them. Absent: `motion`. */
  motionAlone?: string;
  /** `motion` for a shot whose own words have the camera travel, in a kind whose camera stands or comes a step nearer. Absent: `motion`. */
  motionTravelling?: string;
  /** A wide angle is of the people in it, and is told as a full shot. Absent: it is of a place or a thing. Every fast kind's is. */
  wideOfPeople?: true;
  /**
   * How much of it is told without a face (`planner/faces.ts`), in a kind whose people are known by what they wear and do: `most` is
   * the largest part of the time, after a shot's first angle, that somebody's face may be seen in, and `each` how many people's faces
   * one shot may show. Its plans then say of every angle whose face is seen. Absent: a face is what the film is of (somebody who
   * talks to whoever is watching, somebody's own photo), or hardly anybody is in it, and nothing is asked.
   */
  faces?: { most: number; each?: number };
  /** Rules that speak of a shot's angles, as they are told where a clip is one view and a shot has only one. */
  inOneView?: ReadonlyArray<{ instead: string; rule: string }>;
  /** The kind this is another reading of, by its id: a fight among somebody's own people is still a fight. */
  of?: string;
  /** In footage its faces are played in one clear move at a time, as they are in any story: tears and trembling come out wrong. */
  plainFaces?: true;
  /** Its lines are the planner's best guess and may be written again when the plan is read over, as a story's are. */
  linesReviewed?: true;
  /** The same, only for footage: what holds in life and not in a drawing. */
  inLife?: readonly string[];
  /** Its first frame: what the planner is asked for, the same in a few words, and what its picture is told. */
  firstFrame: {
    ask: string; short: string; picture: string;
    /** The same where nobody is in the shot: told of busy hands, a picture model draws somebody. Absent: `picture`. */
    nobody?: string;
    /** Two or more in it stand one nearer to us than the next, turned to each other or to what is going on. Absent: a photo of somebody's own, or people who talk to us, stand as they do. */
    inDepth?: true;
    /** It is drawn wide whatever the first angle is, because it is where the video model learns everybody. Otherwise it is drawn at the first angle's own size. */
    wide: boolean;
  };
  /** What is asked of an angle's action. Absent: what happens in it, in a sentence or two. */
  actionAsk?: string;
  /** Where an angle's camera may be, as an example of how to write one. */
  cameraLike: string;
  /** One shot written well, from no film anybody asked for, and what to notice in it. */
  example: CraftExample;
  /** What whoever reads the plan over looks for, after the faults already found. */
  review: readonly string[];
  /** What Improve is asked for when it writes a shot's words again. */
  improve: string;
  /** How footage of it moves, told to every clip. A drawn or rendered film moves as its style says (`StyleProfile.inAction`). */
  motion: string;
  /** Slowed only where its writer asks for that. */
  fullSpeed: boolean;
  /**
   * Bodies are thrown about in it. It is made only in a style that can carry that (`takesFastAction`) and moves the way the style
   * does in a fight, and a whole-body move (a flip, a fall) is cut across angles where a video model warps it, never made smaller.
   * A wide angle is of the bodies in it and told as a full shot, an angle is on screen for as long as the moves told in it take to be
   * seen, and a line is cut away from while it is said.
   */
  fast: null | {
    /** What the film is, in the middle of a sentence; what the camera moves with; and the hardest moment or two in it. */
    is: string; with: string; peak: string;
    /** What bodies do in it, for a style that is modelled and not drawn: told to the planner, and to the clip. */
    bodies: { feature: string; clip: string };
  };
  /** How a line is said that nobody gave a manner. Absent: by the film's tone, or plainly. */
  delivery?: string;
  /** What fights it, for a model that takes a list of what to leave out. */
  avoid: readonly string[];
  /** What the check is told is how this kind is made, and what it is to look for instead. */
  checks: string;
  /** The movement score under which a take of it fails. Absent: the one in Settings, as for a take that is all movement. */
  motionFloor?: number;
  /** What the next take is asked for when this one moved too little, and what the person is told of this one. */
  livelier: string;
  still: string;
  /** Its cuts often go to nearly the same view, which no measure of the picture sees as a cut. */
  jumpCuts?: true;
  /**
   * The least a finished clip may move, by the free measure (`ClipMeasures.travel`), before the check calls it still: a clip cut
   * between angles, and one angle alone, which may be a breath.
   */
  leastTravel: { run: number; alone: number };
}

/** A shot as a planner should write one: its words by where they come from, and the rest as it is returned. */
export type CraftExample = {
  /** What to notice in it. */
  note: string;
  prompt: string; parts: readonly number[]; visual: string;
  openState: string; openPeople: readonly string[];
  angles: ReadonlyArray<{ sec: number; size: string; camera: string; action: string; says?: string; faces?: readonly string[] }>;
  cast: readonly string[];
  dialogue?: ReadonlyArray<{ who: string; line: string; delivery: string }>;
  sound: string; purpose: string;
};

export const GENRES: readonly Genre[] = [
  { id: "drama", label: "Drama", gist: "mostly medium and wide shots of people doing things, one close shot kept for the turning point; soft light from a real source", rules: "Drama: each shot lasts as long as its action and no longer; medium and wide shots of people doing things, with a close shot kept for the turning point; a still or gently moving camera; soft light from a real source; the feeling is shown by what people do with their hands, a prop or the space between them, never by a named emotion or tears.", craft: DRAMA_CRAFT },
  { id: "comedy", label: "Comedy", gist: "also a parody or a send-up, played completely straight; frames wide enough to see the whole gag, bright even light, a beat held on the reaction, the punchline at the end of a shot and the biggest joke last", rules: "Comedy: also for a parody, a spoof or a send-up of a soap opera, a drama or an advert, played completely straight and never sincere; bright, even light and frames wide enough to see the whole gag; big, clear physical actions with props; a still camera for gags and lines, with one simple move kept for an entrance or a reveal; short shots; hold a beat on the reaction before cutting; the punchline lands at the end of a shot, and the last shot is the biggest joke.", craft: COMEDY_CRAFT },
  { id: "action", label: "Action", motionGates: true, gist: "short shots with one move in each and a clear direction of travel; a wide view of who is where before the close impacts",
    rules: "Action: it never stops to pose. Somebody is always driving at somebody, being thrown, or coiling to go; each exchange costs more than the last, and the place shows the damage. The camera is in the middle of it.",
    craft: ACTION_CRAFT },
  { id: "thriller", label: "Thriller or horror", gist: "long holds and slow push-ins; one hard light and deep shadow; the threat partly hidden and shown late", rules: "Thriller or horror: slow push-ins and long holds; low-key light with one hard source and deep shadow; leave empty space where something could appear; keep the threat partly hidden and reveal it late.", craft: THRILLER_CRAFT },
  { id: "romance", label: "Romance", gist: "the two of them in one frame, warm soft light, gentle moves, one close shot kept for the key look", rules: "Romance: two-shots and medium shots with shallow depth of field, a close shot kept for the key look; warm, soft light such as golden hour or lamps; gentle moves; the feeling is carried by what the two do together (sharing an umbrella, passing a cup), with one simple touch staged wide.", craft: ROMANCE_CRAFT },
  { id: "documentary", label: "Documentary", gist: "eye level, real places and ordinary actions, the light that is there; nobody poses", rules: "Documentary: observational handheld at eye level; natural available light; real places, textures and ordinary actions; no posed or staged looks into the lens unless someone is interviewed.", craft: DOCUMENTARY_CRAFT },
  { id: "sci-fi", label: "Sci-fi or fantasy", gist: "a wide shot of the world's scale first, then closer; one design, one set of colours, smooth gliding moves", rules: "Sci-fi or fantasy: open on a wide shot that shows the world's scale, then go closer; keep the world's design, colours and light the same in every shot; slow, smooth, gliding moves.", craft: WORLD_CRAFT },
  { id: "commercial", label: "Commercial", gist: "the product or person is the hero of every shot; clean bright light, simple moves; it ends on the product",
    rules: "Commercial: hook within 2 seconds; clean, bright, well-lit frames; the product or person is the clear hero of every shot; smooth simple moves; end on the product or the message.",
    craft: AD_CRAFT },
];

/**
 * Kinds Riff reads from a film's own words (`filmKind`) and no screen offers. Nobody is asked to pick one, and none is offered
 * to a planner that still has to pick.
 */
export const READ_GENRES: readonly Genre[] = [
  { id: "sport", label: "Sport", motionGates: true, gist: "real athletes at full stretch; a wait, a burst, a contact and what it did, always the same way across the frame",
    rules: "Sport: athletes at full stretch, with real weight. Each piece of play is a wait, a burst, a contact and what it did, and it always goes the same way across the frame. Nobody stops to pose.",
    craft: SPORT_CRAFT },
  { id: "chase", label: "Chase", motionGates: true, gist: "somebody has to get away, or get there first, and nearly does not; every obstacle costs something",
    rules: "Chase: somebody has to get away, or get there first, and nearly does not. Every obstacle costs something, what follows gets nearer, and nobody stops.",
    craft: CHASE_CRAFT },
];

/** Said after what a format or a genre asks for in general, where the film's kind says how its shots are made. */
export const SHOT_ITS_WAY = "Where that and how a shot is made here disagree, how a shot is made wins.";

const BY_ID = new Map([...GENRES, ...READ_GENRES].map((row) => [row.id, row]));
const OFFERED = new Set(GENRES.map((row) => row.id));

/** Whether this is a genre a person can choose. */
export function isGenreId(id: unknown): id is string {
  return typeof id === "string" && OFFERED.has(id);
}

export function genreOf(id: string | null | undefined): Genre | null {
  return (id && BY_ID.get(id)) || null;
}

/** What a kind of story asks of the steps, or null where it asks nothing of its own. */
export function genreCraft(id: string | null | undefined): GenreCraft | null {
  return genreOf(id)?.craft ?? null;
}

/**
 * The planner line for a chosen genre, or a line on each to pick from when none is chosen. `craft` is how the film is shot, where
 * its kind has a way of its own: a funny phone ad is still held in a hand, whatever camera a comedy likes.
 */
export function genreLine(id: string | null | undefined, craft: Pick<GenreCraft, "id" | "line" | "of"> | null = null): string {
  const chosen = genreOf(id);
  if (chosen) return `Genre: ${!craft ? chosen.rules : (craft.of ?? craft.id) === chosen.craft?.id ? craft.line ?? chosen.rules : `${chosen.rules} ${SHOT_ITS_WAY}`}`;
  return `Decide which one kind of story this is and film it that way throughout. ${GENRES.map((row) => `${row.label}: ${row.gist}.`).join(" ")}${craft ? ` ${SHOT_ITS_WAY}` : ""}`;
}
