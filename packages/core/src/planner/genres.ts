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
  /** What this kind asks of the steps where it differs from every other kind. Absent: each step does what it does for all. */
  craft?: GenreCraft;
};

/**
 * How a kind of story is shot, cut and judged. The same steps run for every kind, in the same order; each reads its answer
 * here. Only fast action has one: a talk, a joke or a quiet scene is made of single views that begin and end at rest, and a
 * fight made that way is a row of posed pictures.
 *
 * A shot of this kind is a run of action seen from several camera angles in turn, cut inside its one clip, on a video model
 * that follows a list of them (`ModelPlaybook.clipShotsMax`). On any other model it is one angle.
 */
export interface GenreCraft {
  /** About how long one angle stays on screen, and the shortest one is asked to be, in seconds: the pace of the cutting. */
  angleSec: number;
  angleLeastSec: number;
  /** Words a second its lines are said at, before any voice of the film is known: thrown over a blow, not performed in a pause. */
  linePace: number;
  /** About how long one run of action is worth keeping in one clip, in seconds, where the model makes one that long. */
  runSec: number;
  /** How such a scene is built and cut, told to the planner a line to a rule in place of how other scenes are. */
  building: readonly string[];
  /** What the check is told is how this kind is made, and what it is to look for instead. */
  checks: string;
  /** What the next take is asked for when this one moved too little. */
  livelier: string;
  /**
   * The least a finished clip may move, by the free measure (`ClipMeasures.travel`), before the check calls it still: a run of
   * angles, and one angle alone, which may be a breath between blows. Measured on a fight made well, any six seconds of it move
   * more than 5 and its quietest shots 2 to 3; clips of people posed to talk moved under 2.
   */
  leastTravel: { run: number; alone: number };
  /**
   * Its clips are joined at their own frame rate where they all share one. At the app's (`SEQUENCE_FPS`) one frame in five of a
   * 24-frame clip is shown twice, which a calm film hides and fast action does not.
   */
  joinsAtOwnRate: boolean;
}

const ACTION_CRAFT: GenreCraft = {
  angleSec: 1.7, angleLeastSec: 0.8, linePace: 4, runSec: 15, leastTravel: { run: 4, alone: 2 }, joinsAtOwnRate: true,
  building: [
    "Somebody is always moving. An angle opens on a body already in motion, or coiled for half a second and then gone in a smear, and cuts away before it has come to rest. Nobody stands facing anybody: where people only talk or arrive, they walk, circle, draw or turn, while cloth, hair and dust stream and the camera travels. Where the writer has someone stand still, everything round them moves, and so does the camera.",
    "Fight it move by move, and never sum it up. While two are in reach of each other, one angle holds three to five linked moves in their order, with no gap between them, and never more: what follows is the next angle. Each says the limb or the weapon, where it goes and how it is met: she drives the point at his chest; he beats it down with his forearm and turns inside it; his elbow takes her jaw; she rides it round and hooks his leg from under him. \"They clash\", \"a devastating strike\" and \"blocks three\" show nobody anything. That angle is a medium one with both bodies filling the height of the frame, lasts two to three and a half seconds, and travels with them. A chase is the same, with what is jumped, smashed or slid under in place of the blows.",
    "Show the hit on the body. The heaviest blow of each exchange is seen where it lands, near enough to fill the frame: the fist in the cheek, the edge through the cloth, the body folding round it and giving way, held for up to a second. One black-and-white frame may flash as it touches. A ring of light, a burst or a puff of dust never stands in for the hit. Cut on the blow: it swings in one angle, and it lands in the picture of the next, from nearer or from the other side, never between the two. Then show what it did, to the body first and then to the place.",
    "Lengths differ, and that is the rhythm. An exchange, or a body thrown across the whole place, takes two to three and a half seconds. An eye, a grip, a hit or a heel digging in takes a second or less. Count them: a shot of ten seconds holds about six. Where more than that happens, the small things share one angle, wide enough to see them all, and the blows never do.",
    "Change the size hard at every cut: extreme-close on an eye, a fist or a heel digging in; medium for the exchange; wide for a leap, a throw or a wreck, with the camera flying beside the body so that it still fills a third of the frame; from straight above; from the ground. Every few angles, for a second, one is wide enough to see where everyone is. A blow or a throw seen as a speck on an empty plain shows nobody anything.",
    "The camera is in the fight and goes with the bodies for the whole of an angle, not only as it starts: it whips after a launch, races beside a charge, swings round a clash, flies back with whoever is thrown, snaps in on an eye, shakes with a hit. Say who it follows and which way. It is still only for a held breath.",
    "Keep one map of the place. Whoever attacks drives the same way across the frame until an angle shows them pass, or thrown past, the other. The fighters are the clearest thing in every picture, light against dark or dark against light, with plain ground or open sky behind them: what fills the place stays far off, and only what a blow throws up comes near.",
    "Climb: each exchange costs more than the last (a block, then a broken guard, then a body through a wall), and what breaks stays broken.",
    "Breathe once or twice in the film, for a second or two, just before the heaviest blow or just after it: an eye, a hand closing, dust coming down. A breath has fight on both sides of it. Only the end of the film may stay quiet for longer.",
    "Lines are thrown over the action: said while they circle, clash or fly. No line stops the fight, and none gets an angle of someone standing and talking. A line starts on its speaker in the middle of a move, seen from the side, from behind or from far off, and within a second or so the picture cuts away while the voice carries on: to the face that hears it, a hand closing, a boot digging in, the two of them from above. So a line of more than two seconds has one or two silent angles after it. Where a shot has several angles, no line starts in its first one or its last: it opens on a move, and it ends on one with the end of the voice over it. The voice is done a second before the shot is. A line takes about a second for every four words, or every six characters in a language written without spaces.",
    "Join the shots as well: where the next one carries on in the same place, this one ends in the middle of a move and the next opens on that move a moment later, from another side. Never begin in one shot what only happens in a later one.",
    "Give every move its force and its direction (drives a shoulder through the guard; is torn off his feet and skips across the stone). In a close angle, say whose eye, hand or boot it is by what is seen of them (black hair across the eyes, a white sleeve): the video model knows them only from the first picture.",
  ],
  checks: "This take is a fight, or other fast action, and is cut like one. Cuts inside the clip, a camera that whips, races, circles or shakes, smears, speed lines, flying debris and black-and-white frames on a hit are how it is made, never faults. Score motion on force: bodies that drive at each other, blows that land and throw someone, action that carries from one angle into the next. A take where people stand, pose or hold still scores under 50.",
  livelier: "Faster and harder: every body keeps moving, blows land and throw people, and the camera moves with them.",
};

export const GENRES: readonly Genre[] = [
  { id: "drama", label: "Drama", gist: "mostly medium and wide shots of people doing things, one close shot kept for the turning point; soft light from a real source", rules: "Drama: each shot lasts as long as its action and no longer; medium and wide shots of people doing things, with a close shot kept for the turning point; a still or gently moving camera; soft light from a real source; the feeling is shown by what people do with their hands, a prop or the space between them, never by a named emotion or tears." },
  { id: "comedy", label: "Comedy", gist: "also a parody or a send-up, played completely straight; frames wide enough to see the whole gag, bright even light, a beat held on the reaction, the punchline at the end of a shot and the biggest joke last", rules: "Comedy: also for a parody, a spoof or a send-up of a soap opera, a drama or an advert, played completely straight and never sincere; bright, even light and frames wide enough to see the whole gag; big, clear physical actions with props; a still camera for gags and lines, with one simple move kept for an entrance or a reveal; short shots; hold a beat on the reaction before cutting; the punchline lands at the end of a shot, and the last shot is the biggest joke." },
  { id: "action", label: "Action", motionGates: true, gist: "short shots with one move in each and a clear direction of travel; a wide view of who is where before the close impacts",
    rules: "Action: it never stops to pose. Somebody is always driving at somebody, being thrown, or coiling to go; each exchange costs more than the last, and the place shows the damage. The camera is in the middle of it.",
    craft: ACTION_CRAFT },
  { id: "thriller", label: "Thriller or horror", gist: "long holds and slow push-ins; one hard light and deep shadow; the threat partly hidden and shown late", rules: "Thriller or horror: slow push-ins and long holds; low-key light with one hard source and deep shadow; leave empty space where something could appear; keep the threat partly hidden and reveal it late." },
  { id: "romance", label: "Romance", gist: "the two of them in one frame, warm soft light, gentle moves, one close shot kept for the key look", rules: "Romance: two-shots and medium shots with shallow depth of field, a close shot kept for the key look; warm, soft light such as golden hour or lamps; gentle moves; the feeling is carried by what the two do together (sharing an umbrella, passing a cup), with one simple touch staged wide." },
  { id: "documentary", label: "Documentary", gist: "eye level, real places and ordinary actions, the light that is there; nobody poses", rules: "Documentary: observational handheld at eye level; natural available light; real places, textures and ordinary actions; no posed or staged looks into the lens unless someone is interviewed." },
  { id: "sci-fi", label: "Sci-fi or fantasy", gist: "a wide shot of the world's scale first, then closer; one design, one set of colours, smooth gliding moves", rules: "Sci-fi or fantasy: open on a wide shot that shows the world's scale, then go closer; keep the world's design, colours and light the same in every shot; slow, smooth, gliding moves." },
  { id: "commercial", label: "Commercial", gist: "the product or person is the hero of every shot; clean bright light, simple moves; it ends on the product", rules: "Commercial: hook within 2 seconds; clean, bright, well-lit frames; the product or person is the clear hero of every shot; smooth simple moves; end on the product or the message." },
];

const BY_ID = new Map(GENRES.map((row) => [row.id, row]));

export function isGenreId(id: unknown): id is string {
  return typeof id === "string" && BY_ID.has(id);
}

export function genreOf(id: string | null | undefined): Genre | null {
  return (id && BY_ID.get(id)) || null;
}

/** What a kind of story asks of the steps, or null where it asks nothing of its own. */
export function genreCraft(id: string | null | undefined): GenreCraft | null {
  return genreOf(id)?.craft ?? null;
}

/** The planner line for a chosen genre, or a line on each to pick from when none is chosen. */
export function genreLine(id: string | null | undefined): string {
  const chosen = genreOf(id);
  if (chosen) return `Genre: ${chosen.rules}`;
  return `Decide which one kind of story this is and film it that way throughout. ${GENRES.map((row) => `${row.label}: ${row.gist}.`).join(" ")}`;
}
