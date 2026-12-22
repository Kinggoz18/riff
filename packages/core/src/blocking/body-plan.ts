import { findAsset, matchAsset } from "./library.js";
import { parseSceneSpec, type SceneShape, type SceneSpec, type SceneSubject, type Vec3 } from "./spec.js";

/**
 * The body a cast member's stand-in gets, read from what is written about them (their kind, name and one-line description),
 * never from the fact that they are in the cast. A robot, a dog-man and a fishwoman stand upright; a wolf goes on four legs;
 * a snake, a bird or a drone has no rig Riff can pose, so it is a plain block of its own size that carries only where and when.
 */
export type BodyBuild = "upright" | "four-legged" | "block";
export interface BodyPlan {
  build: BodyBuild;
  /** Metres, floor to top. */
  height: number;
  /** The word the plan was read from ("robot", "wolf"), or "" when nothing said what it is. */
  from: string;
  /** For a block: its shape and proportions. */
  shape?: SceneShape;
  size?: Vec3;
}
export interface BodySource { kind?: string; name: string; description?: string }

const HUMAN = "woman|man|girl|boy|person|lady|guy|child|kid|teen|teenager|human|gentleman|folk|maid|maiden|king|queen|prince|princess|people";
/** An animal or thing joined to a human word is one upright being: dog-man, fishwoman, cat girl, lizardfolk. */
const HYBRID = new RegExp(`\\b([a-z]{2,}?)[- ]?(?:${HUMAN})\\b`, "i");
const STANDS_UPRIGHT = /\b(anthropomorphic|humanoid|bipedal|biped|two[- ]legged|on two legs|walks? upright|stands? upright|upright)\b/i;
const NO_LEGS = /\b(on wheels|wheeled|on treads|treaded|tracked|hover(?:s|ing)?|float(?:s|ing)?|levitat\w+|no legs|legless|limbless|tentacle[sd]?|serpentine|slither\w*|tail instead of legs|fish tail|flies|flying|winged orb)\b/i;
const ON_FOUR = /\b(four[- ]legged|quadruped(?:al)?|on all fours|on four legs)\b/i;

/** Upright beings that are not people. Heights in metres. */
const UPRIGHT: Array<[RegExp, number]> = [
  [/\b(mechs?|mecha|titans?|colossus|ogres?|trolls?|giants?|golems?|yetis?|bigfoot|sasquatch|minotaurs?|cyclops|gorillas?)\b/i, 2.6],
  [/\b(robots?|androids?|cyborgs?|droids?|automatons?|aliens?|orcs?|demons?|angels?|zombies?|skeletons?|vampires?|werewol(?:f|ves)|mumm(?:y|ies)|scarecrows?|mascots?|puppets?|marionettes?|mannequins?|dolls?|snowm[ae]n|satyrs?|fauns?|el(?:f|ves)|apes?|chimps?|chimpanzees?|monkeys?|superhero(?:es)?|knights?|wizards?|witch(?:es)?|ninjas?|samurai|pirates?|astronauts?|clowns?)\b/i, 1.75],
  [/\b(goblins?|gnomes?|dwar(?:f|ves)|hobbits?|imps?|gremlins?|leprechauns?|pix(?:y|ies)|fair(?:y|ies)|toddlers?)\b/i, 1.0],
];
/** Animals and beasts on four legs: shoulder-to-top height in metres. */
const FOUR: Array<[RegExp, number]> = [
  [/\b(elephants?|mammoths?|giraffes?|dragons?|dinosaurs?|triceratops|rhinos?|rhinoceros|hippos?)\b/i, 3],
  [/\b(horses?|pon(?:y|ies)|donkeys?|mules?|cows?|bulls?|ox(?:en)?|buffalos?|bison|moose|elks?|camels?|zebras?|unicorns?|griffins?|stags?|deer|bears?)\b/i, 1.6],
  [/\b(lions?|tigers?|panthers?|leopards?|cheetahs?|jaguars?|wol(?:f|ves)|hyenas?|boars?|pigs?|hogs?|sheep|goats?|lambs?|cal(?:f|ves)|foals?|crocodiles?|alligators?|komodo)\b/i, 0.9],
  [/\b(dogs?|hounds?|pupp(?:y|ies)|pups?|fox(?:es)?|coyotes?|jackals?|raccoons?|badgers?|otters?|beavers?|turtles?|tortoises?)\b/i, 0.6],
  [/\b(cats?|kittens?|kitt(?:y|ies)|rabbits?|bunn(?:y|ies)|hares?|squirrels?|hedgehogs?|hamsters?|mice|mouse|rats?|lizards?|geckos?|iguanas?|frogs?|toads?|ferrets?|weasels?)\b/i, 0.3],
];
/** Bodies Riff has no rig for: a plain block of this shape and size (width, height, depth). */
const BLOCK: Array<[RegExp, SceneShape, Vec3]> = [
  [/\b(whales?|orcas?|sharks?|dolphins?|submarines?|sea serpents?|krakens?)\b/i, "capsule", [1, 1, 4]],
  [/\b(snakes?|serpents?|worms?|eels?|centipedes?|pythons?|cobras?)\b/i, "capsule", [0.2, 0.2, 2]],
  [/\b(fish|salmon|trout|goldfish|seahorses?|octopus(?:es)?|squids?|jellyfish|crabs?|lobsters?)\b/i, "capsule", [0.3, 0.3, 0.7]],
  [/\b(merm[ae]n|mermaids?|merfolk|centaurs?|nagas?|genies?|ghosts?|spirits?|spectres?|specters?|wraiths?|phantoms?)\b/i, "capsule", [0.55, 1.75, 0.5]],
  [/\b(eagles?|hawks?|falcons?|owls?|crows?|ravens?|parrots?|pigeons?|doves?|seagulls?|ducks?|geese|goose|swans?|chickens?|roosters?|hens?|penguins?|birds?|bats?|phoenix)\b/i, "capsule", [0.4, 0.45, 0.5]],
  [/\b(bees?|wasps?|butterfl(?:y|ies)|moths?|dragonfl(?:y|ies)|insects?|bugs?|beetles?|spiders?|ants?|fireflies|firefly|fairy lights?)\b/i, "sphere", [0.15, 0.15, 0.15]],
  [/\b(drones?|orbs?|probes?|wisps?|balls?|bubbles?|spheres?|eyeballs?)\b/i, "sphere", [0.5, 0.5, 0.5]],
  [/\b(slimes?|blobs?|oozes?|jell(?:y|ies)|clouds?|flames?|fire spirits?|puddles?)\b/i, "sphere", [0.8, 0.8, 0.8]],
];
/** Size words that stand right before what the being is ("a towering combat robot"), and how much they scale it. */
const SCALE: Array<[RegExp, number]> = [
  [/\b(colossal|gigantic|gargantuan|skyscraper[- ]sized|building[- ]sized)\b/i, 2.4],
  [/\b(towering|giant|huge|enormous|hulking|massive|monstrous|oversized)\b/i, 1.5],
  [/\b(tiny|miniature|pocket[- ]sized|palm[- ]sized|thumb[- ]sized)\b/i, 0.25],
  [/\b(small|little|short|squat|stubby|knee[- ]high|child[- ]sized|pint[- ]sized|baby)\b/i, 0.6],
];
const HEIGHT_M = /\b(\d+(?:\.\d+)?)\s*(?:m|metres?|meters?)\s*(?:tall|high)\b/i;
const HEIGHT_CM = /\b(\d{2,4})\s*(?:cm|centimetres?|centimeters?)\s*(?:tall|high)?\b/i;
const HEIGHT_FT = /\b(\d{1,2})\s*(?:ft|feet|foot)(?:\s*(\d{1,2})\s*(?:in|inch(?:es)?)?)?\s*(?:tall|high)\b/i;
const PERSON_HEIGHT = 1.75;
const HUMAN_WORD = new RegExp(`\\b(?:${HUMAN})\\b`, "i");
const r2 = (n: number) => Math.round(n * 100) / 100;

/** A size word counts only when it leads into the being's own word, with no comma between: not "a man with a small scar". */
function scaleFor(text: string, word: string): number {
  if (!word) return 1;
  const at = text.toLowerCase().indexOf(word.toLowerCase());
  const lead = at < 0 ? "" : text.slice(Math.max(0, at - 48), at).split(/[,;.:]/).at(-1) ?? "";
  if (lead.trim().split(/\s+/).filter(Boolean).length > 5) return 1;
  for (const [words, by] of SCALE) if (words.test(lead)) return by;
  return 1;
}

function statedHeight(text: string): number | null {
  const m = HEIGHT_M.exec(text);
  if (m) return Number(m[1]);
  const ft = HEIGHT_FT.exec(text);
  if (ft) return Number(ft[1]) * 0.3048 + Number(ft[2] ?? 0) * 0.0254;
  const cm = HEIGHT_CM.exec(text);
  if (cm && /tall|high/i.test(cm[0])) return Number(cm[1]) / 100;
  return null;
}

/**
 * The body plan for one cast member, or null for a product or an object (those are props, placed as before).
 * What is written decides: a word that says it stands upright wins, then a word that says it has no legs, then four legs,
 * then what kind of being it names. A person with nothing else written is a person. A creature with nothing written about
 * its body is a block: no human rig is ever given on a guess.
 */
export function bodyPlanOf(source: BodySource): BodyPlan | null {
  if (source.kind === "product" || source.kind === "object") return null;
  const text = `${source.description ?? ""} ${source.name}`.replace(/\s+/g, " ").trim();
  const clamp = (h: number) => r2(Math.min(12, Math.max(0.1, h)));
  const height = (base: number, word: string) => clamp(statedHeight(text) ?? base * scaleFor(text, word));
  const upright = (base: number, word: string): BodyPlan => ({ build: "upright", height: height(base, word), from: word });
  const block = (word: string, shape: SceneShape, size: Vec3): BodyPlan => {
    const h = height(size[1], word);
    const k = h / size[1];
    return { build: "block", height: h, from: word, shape, size: [r2(size[0] * k), h, r2(size[2] * k)] };
  };
  const hybrid = HYBRID.exec(text);
  const hybridAnimal = hybrid && [...FOUR, ...BLOCK.map(([re]) => [re, 0] as [RegExp, number])].some(([re]) => re.test(hybrid[1]!)) ? hybrid[0]! : null;
  const stands = STANDS_UPRIGHT.exec(text)?.[0] ?? null;
  const uprightKind = UPRIGHT.flatMap(([re, h]) => { const m = re.exec(text); return m ? [{ word: m[0], h, at: m.index }] : []; }).sort((a, b) => a.at - b.at)[0];
  const noLegs = NO_LEGS.exec(text)?.[0] ?? null;
  if (noLegs && !stands && !hybridAnimal) {
    const named = BLOCK.find(([re]) => re.test(text));
    return named ? block(named[0].exec(text)![0], named[1], named[2]) : block(uprightKind?.word ?? noLegs, "capsule", [0.7, uprightKind?.h ?? 1.4, 0.7]);
  }
  if (hybridAnimal) return upright(PERSON_HEIGHT, hybridAnimal);
  if (stands) return upright(uprightKind?.h ?? PERSON_HEIGHT, uprightKind?.word ?? stands);
  if (ON_FOUR.test(text)) {
    const kind = FOUR.find(([re]) => re.test(text));
    const word = kind ? kind[0].exec(text)![0] : ON_FOUR.exec(text)![0];
    return { build: "four-legged", height: height(kind?.[1] ?? 0.9, word), from: word };
  }
  // What comes first in the words is what they are: "a girl holding a toy robot" is a girl, "a robot with a human face" a robot.
  const human = HUMAN_WORD.exec(text);
  const first = <T,>(rows: Array<[RegExp, ...T[]]>) => rows.flatMap((row) => { const m = row[0].exec(text); return m ? [{ row, word: m[0], at: m.index }] : []; }).sort((a, b) => a.at - b.at)[0];
  const four = first(FOUR);
  const blockKind = first(BLOCK);
  const found = [
    ...(human ? [{ at: human.index, plan: () => upright(PERSON_HEIGHT, human[0]) }] : []),
    ...(uprightKind ? [{ at: uprightKind.at, plan: () => upright(uprightKind.h, uprightKind.word) }] : []),
    ...(four ? [{ at: four.at, plan: (): BodyPlan => ({ build: "four-legged", height: height(four.row[1] as number, four.word), from: four.word }) }] : []),
    ...(blockKind ? [{ at: blockKind.at, plan: () => block(blockKind.word, blockKind.row[1] as SceneShape, blockKind.row[2] as Vec3) }] : []),
  ].sort((a, b) => a.at - b.at)[0];
  if (found) return found.plan();
  if (source.kind === "creature") return block("", "capsule", [0.8, 1, 1.6]);
  return upright(PERSON_HEIGHT, "");
}

/**
 * Whether what is written names a being that is not a person: a robot, an animal, a creature, an animal joined to a person
 * ("dog-man"). The rules written for people (woman or man, swimwear, an adult's voice) do not apply to it.
 */
export function notAPerson(written: BodySource): boolean {
  if (written.kind === "product" || written.kind === "object") return true;
  if (/^\s*creature\b/i.test(written.description ?? "")) return true;
  const source = unmarked(written), plan = bodyPlanOf(source);
  if (!plan) return true;
  if (plan.build !== "upright") return true;
  // Nothing here names every animal. One the lists above do not know is told by its body: a beak or wings, and nothing human.
  if (plan.from === "" || STANDS_ONLY.test(plan.from)) return OTHER_BODY.test(source.description ?? "") && !HUMAN_SIGN.test(`${source.name} ${source.description ?? ""}`);
  return plan.from !== "" && !new RegExp(`^(?:${HUMAN})$`, "i").test(plan.from) && !/^(?:superhero(?:es)?|knights?|wizards?|witch(?:es)?|ninjas?|samurai|pirates?|astronauts?|clowns?|toddlers?|el(?:f|ves)|dwar(?:f|ves)|hobbits?)$/i.test(plan.from) && !STANDS_ONLY.test(plan.from);
}
/**
 * Whether a cast member is drawn on a standing figure's sheet: a person, or a being its own name stands on two feet like one
 * (a robot, a dog-man). A whale, a horse or a heron is drawn in its own body: on a person's sheet a whale grows feet.
 */
export function standsLikeAPerson(source: BodySource): boolean {
  const plan = bodyPlanOf(unmarked(source));
  if (plan?.build !== "upright") return false;
  return !notAPerson(source) || (plan.from !== "" && !STANDS_ONLY.test(plan.from));
}
/** The description without the word a plan opens it on: "person" is also what Riff writes for someone it could not place. */
const unmarked = (source: BodySource): BodySource => ({ ...source, description: (source.description ?? "").replace(/^\s*(?:person|creature)\s*,\s*/i, "") });
/** Parts no person has, an animal's or a living thing's, and the words that say someone is a person whatever they wear. */
const OTHER_BODY = /\b(?:spout|wick|petals|bark|crust|bristles|hull|rotors?|propellers?|headlights?|antennae?|beaks?|bills?|feathers?|feathered|plumage|wings?|talons?|claws?|paws?|hoo(?:f|ves)|snouts?|muzzles?|antlers?|fins?|flippers?|tentacles?|whiskers|webbed feet|tail)\b/i;
const HUMAN_SIGN = /\b(?:wom[ae]n|m[ae]n|girls?|boys?|lad(?:y|ies)|gentlem[ae]n|person|people|human|child(?:ren)?|teen\w*|elderly|hair|beard|moustache|stubble|(?:early |mid |late )?\d0s|years? old)\b/i;
const STANDS_ONLY = /^(?:upright|stands? upright|walks? upright|on two legs|two[- ]legged)$/i;

const PERSON = findAsset("person")!;
const same = (a: Vec3, b: readonly number[]) => a.every((n, i) => Math.abs(n - b[i]!) < 0.005);
/** The four-legged figure nearest a height, by what the being is first and its size second. */
function fourLegged(plan: BodyPlan) {
  const named = matchAsset(plan.from);
  if (named?.rig === "four-legged") return named;
  return findAsset(plan.height <= 0.4 ? "cat" : plan.height <= 1.1 ? "dog" : "horse")!;
}

/** One subject's stand-in for a body plan. Keys keep their place on the ground: only the height above it follows the new size. */
function fitted(subject: SceneSubject, plan: BodyPlan): SceneSubject {
  const lift = (size: Vec3) => subject.keys.map((key) => ({ ...key, pos: [key.pos[0], Math.round((key.pos[1] - subject.size[1] / 2 + size[1] / 2) * 10000) / 10000, key.pos[2]] as Vec3 }));
  if (plan.build === "upright") {
    const k = plan.height / PERSON.realSize[1];
    const size: Vec3 = [r2(PERSON.realSize[0] * k), plan.height, r2(PERSON.realSize[2] * k)];
    return { ...subject, size, keys: lift(size) };
  }
  const { clips: _clips, bones: _bones, reach: _reach, ...plain } = subject;
  void _clips; void _bones; void _reach;
  if (plan.build === "four-legged") {
    const asset = fourLegged(plan);
    const k = plan.height / asset.realSize[1];
    const size: Vec3 = [r2(asset.realSize[0] * k), plan.height, r2(asset.realSize[2] * k)];
    return { ...plain, asset: asset.id, shape: asset.fallback, size, keys: lift(size), facing: subject.facing ?? "travel" };
  }
  const { asset: _asset, ...bare } = plain;
  void _asset;
  const size = plan.size ?? [0.8, plan.height, 0.8];
  return { ...bare, shape: plan.shape ?? "capsule", size: [...size] as Vec3, keys: lift(size as Vec3) };
}

/**
 * A layout with each cast member's stand-in given the body their avatar calls for. Only the default human figure is changed
 * (the person asset at its own size, which is what a starting scene, a recipe or a draft gives a cast member): a stand-in the
 * person or the model shaped otherwise is theirs and stays. A scene whose cast are all ordinary people comes back as it was,
 * the same object, so its saved clip is still its clip. If the change would break the scene (a blow that needs two person
 * figures), the moments that name the changed stand-in are dropped; if it still does not hold, the scene is left alone.
 */
export function withCastBodies(scene: SceneSpec, cast: ReadonlyArray<BodySource & { id: string }>): SceneSpec {
  if (!cast.length) return scene;
  const byId = new Map(cast.map((item) => [item.id, item]));
  const byName = new Map(cast.map((item) => [item.name.trim().toLowerCase(), item]));
  const changed = new Set<string>();
  const subjects = scene.subjects.map((subject) => {
    if (subject.asset !== PERSON.id || subject.group || !same(subject.size, PERSON.realSize)) return subject;
    const item = (subject.castRef ? byId.get(subject.castRef) : undefined) ?? byName.get(subject.label.trim().toLowerCase());
    const plan = item ? bodyPlanOf(item) : null;
    if (!plan || (plan.build === "upright" && Math.abs(plan.height - PERSON.realSize[1]) < 0.05)) return subject;
    if (plan.build !== "upright") changed.add(subject.id);
    return fitted(subject, plan);
  });
  if (subjects.every((subject, i) => subject === scene.subjects[i])) return scene;
  const next: SceneSpec = { ...scene, subjects };
  if (parseSceneSpec(next).ok) return next;
  const { moments, ...rest } = next;
  const kept = (moments ?? []).filter((m) => !changed.has(m.from) && !changed.has(m.to));
  const holds = { ...rest, subjects: subjects.map((s) => (s.hold && changed.has(s.hold.subject) ? (({ hold: _h, ...o }) => { void _h; return o; })(s) : s)), ...(kept.length ? { moments: kept } : {}) } as SceneSpec;
  return parseSceneSpec(holds).ok ? holds : scene;
}

/** What a layout draft is told about each cast member's body, so the model stages the right one from the start. */
export function castBodyLine(cast: readonly BodySource[]): string {
  const rows = cast.flatMap((item) => {
    const plan = bodyPlanOf(item);
    if (!plan || (plan.build === "upright" && Math.abs(plan.height - PERSON.realSize[1]) < 0.05)) return [];
    if (plan.build === "upright") return [`${item.name} stands upright like a person, about ${plan.height} m tall: the person figure with size [${r2((PERSON.realSize[0] * plan.height) / PERSON.realSize[1])}, ${plan.height}, ${r2((PERSON.realSize[2] * plan.height) / PERSON.realSize[1])}]`];
    if (plan.build === "four-legged") return [`${item.name} goes on four legs, about ${plan.height} m high: the ${fourLegged(plan).id} figure scaled to that height, never the person figure`];
    return [`${item.name} has no figure in the library: a plain ${plan.shape ?? "capsule"} of size [${(plan.size ?? [0.8, plan.height, 0.8]).join(", ")}], never the person figure`];
  });
  return rows.length ? `Bodies: ${rows.join("; ")}.` : "";
}
