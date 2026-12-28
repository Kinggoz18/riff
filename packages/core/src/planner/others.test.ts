import { describe, expect, it } from "vitest";
import { pictureCheckPrompt, pictureQuestions } from "./picture-check.js";
import { ACTION_CRAFT } from "./moving-crafts.js";
import { castEntries, castSentence } from "./names.js";
import { bringsOthers, hasOthers, showsCopies } from "./others.js";
import { COPIES_LINE, headCount, pictureRuleLines } from "./picture-rules.js";
import { FILM_CRAFT } from "./story-crafts.js";

/** Somebody, with the look that says whether their name is what they are. */
const as = (name: string, look = `a ${name.replace(/^the /i, "").toLowerCase()}`) => ({ name, look });
const KAI = as("Kai", "a lean young man in a grey coat"), MARA = as("Mara", "a tall woman with red hair");

describe("whoever a shot shows besides its cast", () => {
  it("is people nobody named, by what they are", () => {
    for (const words of ["wet shoes and dripping sleeves of seated travellers line the aisle", "The other passengers hold on", "A whole crowd turns", "An old woman puts a shawl round him", "Courtiers bow", "The villagers run up the hill", "Two armed guards turn", "Guards pour through the door", "Six thugs close in on Kai", "Kai drops three men in a row", "Zombies stumble out of the fog", "The gang circles her", "Riot police charge", "A mob with torches climbs the hill", "Men in black suits step out of the van", "Her classmates laugh", "The band plays", "The others follow", "A woman's hand reaches in", "Behind him is a woman in black"]) expect(bringsOthers(words, [KAI]), words).toBe(true);
    for (const words of ["Mara drives at Voss", "Rain on a black window", "Four chairs and a table", "Her hand closes on the clasp", "Two figures under the tower", "Both men drive on", "The two women lean back", "She nurses her coffee", "He guards his ribs", "The boxer guards his ribs", "The old man nurses his tea", "his pupils open wide", "The servants' bell rings", "The guests' coats hang in a row", "A doctor's bag stands by the bed", "A family photo stands on the desk", "Her wedding band glints", "Fans whir on the ceiling", "She crowds him against the wall", "A couple of seconds pass", "A group of pines bends in the wind", "The others are dark", "She moves like a dancer", "He is a man of forty in a grey coat", "Mara, a woman of sixty, kneads the dough", "He raises his staff and the storm bends", "a baby grand piano"]) expect(bringsOthers(words, [KAI, MARA]), words).toBe(false);
    // A weapon is no hotel's staff, and somebody who is said to be nowhere in it is in no picture.
    for (const words of ["Mara launches toward him with staff extended.", "Kai stands with his staff lowered.", "Mara charges with staff low.", "No other figure is visible in this framing.", "Kai alone, the other warriors out of frame.", "An empty street, no people, no crowd.", "The hull is empty of figures.", "The square is clear of people.", "A hall without any guests."]) expect(bringsOthers(words, [KAI, MARA]), words).toBe(false);
    for (const words of ["The kitchen staff look up.", "The staff applaud.", "Hotel staff run past."]) expect(bringsOthers(words, [KAI, MARA]), words).toBe(true);
    expect(["The other two men step back.", "The other man steps back."].map((words) => [bringsOthers(words, [KAI, MARA, as("Ren", "a short man")]), bringsOthers(words, [KAI])])).toEqual([[false, true], [false, true]]);
    expect(headCount("A bare plain. No people are visible.", 2, 0)).toBeNull(); expect(headCount("The hall, nobody in sight.", 1, 0)).toBeNull();
    for (const own of ["Mara and Kai on the bridge, nobody else.", ACTION_CRAFT.firstFrame.picture, FILM_CRAFT.firstFrame.picture, "nobody posing and nobody looking into the lens"]) expect(headCount(`Mara drives at Kai. ${own}`, 2, 0, [KAI, MARA]), own).toBe(2);
    // So many people may be the cast by their number, and are others by what they do to one of it.
    for (const words of ["Two men drag Kai out of the car. Mara runs.", "Two thugs close in on Kai and Mara.", "Four warped silhouettes surge behind Kai.", "Kai kicks the guard in the chest.", "Four guard drones circle Kai and Mara.", "Kai and Mara face the men across the table.", "The warriors charge down at Kai and Mara.", "The men in black drag Mara to the van. Kai shouts.", "The crew hauls the net while Kai and Mara watch."]) expect(bringsOthers(words, [KAI, MARA]), words).toBe(true);
    for (const words of ["The conductor punches Kai's ticket.", "Kai's attacker swings a pipe.", "His opponent spits out a tooth."]) expect(bringsOthers(words, [KAI]), words).toBe(true);
    // Told of and never named, they are who the shot is of. Pictures and statues of people are nobody.
    for (const words of ["A woman in a yellow raincoat runs along the pier.", "Mara looks at a poster of dancers.", "A statue of two soldiers stands behind Mara.", "Mara turns the photograph of three children over.", "They were soldiers once.", "Every guard rail is bent.", "The huge guard mech drops from the ceiling behind Mara.", "There is nobody else, not one other person, on the platform.", "Mara sits where the audience would be."]) expect(bringsOthers(words, [MARA]), words).toBe(false);
    for (const words of ["Two figures under the tower, Mara and Kai.", "Mara and Kai, two fighters, circle each other.", "Two silhouettes against the moon.", "The man helps the woman up."]) expect(bringsOthers(words, [KAI, MARA]), words).toBe(false);
    // The words that say what somebody is may say it of the cast. Of anybody else, they are somebody else.
    const guards = [as("Kai", "a palace guard in blue"), as("Ren", "a palace guard in red")];
    expect(["The guards draw their swords.", "Two guards draw their swords.", "Three guards draw their swords."].map((words) => [bringsOthers(words, guards), bringsOthers(words, [KAI, MARA])])).toEqual([[false, true], [false, true], [true, true]]);
    expect(bringsOthers("An old man sits on a long wooden bench.", [as("Old Man", "an old man in a cap")])).toBe(false); expect(bringsOthers("Another old man sits down.", [as("Old Man", "an old man in a cap")])).toBe(true);
    expect(headCount("Emil sits by the window, other passengers behind him.", 2, 0)).toBeNull(); expect(headCount("Emil sits by the window.", 2, 0)).toBe(2);
  });
  it("is a crowd told by each of it, by the place it fills, by its hands and heads, or by its work", () => {
    for (const words of ["Every traveller in the carriage is soaked to the skin.", "Each passenger holds a ticket.", "Every man on the deck turns.", "Everybody in the hall stands.", "Everybody else ducks.", "The whole street goes silent.", "A whole village runs up the hill with torches.", "The entire bar turns round.", "The whole train looks up.", "All along the carriage, hands close on the arms of the seats.", "all along the carriage hands close", "In front of them, row after row, heads lift to look.", "She walks in. Heads turn.", "Several bodyguards close in.", "A dozen reporters shout.", "Two more waiters come."]) expect(bringsOthers(words, [KAI, MARA]), words).toBe(true);
    for (const words of ["Every window goes dark.", "Every morning he runs.", "Everybody laughs.", "Each man draws his sword.", "Each of them steps back.", "Every single blow lands.", "The whole house shakes.", "The whole train shakes.", "The whole train comes into view.", "The whole city glitters below.", "The whole street lights up.", "The whole room is dark.", "She eats the whole cake.", "Row after row of empty seats.", "All along the wall, old photographs.", "All along the road, lamps go out.", "Her head turns.", "His hands close on the rail.", "Their heads turn together.", "Two tailors' dummies stand by the wall."]) expect(bringsOthers(words, [KAI, MARA]), words).toBe(false);
    // Those who are there by their work may be the cast itself: no more of them than it has people.
    expect(["Two tailors hold up nothing at all.", "Three cooks shout over the stove."].map((words) => [bringsOthers(words, [], 1), bringsOthers(words, [], 3)])).toEqual([[true, false], [true, false]]);
    expect(headCount("Two tailors hold up nothing at all in front of the Emperor.", 1, 0)).toBeNull(); expect(headCount("The two cooks lean over the pot.", 2, 0)).toBe(2);
  });
  it("is read at once in a text of any length", () => {
    const long = ["every ", "whole ", "all along the ", "row after ", "two ", "a dozen big ", "heads ", "a small round ", "x-", "the - "].map((piece) => piece.repeat(Math.ceil(120_000 / piece.length))), from = performance.now();
    for (const text of long) { bringsOthers(text, [KAI, MARA]); showsCopies(text, [as("Tortoise"), as("Ant")]); }
    expect(performance.now() - from).toBeLessThan(2_000);
  });
  it("is more of somebody in it, where the words show their kind twice", () => {
    for (const [words, names] of [["Four small round tortoises sit in a row", ["Tortoise"]], ["a thousand ants stand round him", ["Grasshopper", "Ant"]], ["The Tortoise is there already. Far below, a small round tortoise has not moved", ["Tortoise"]], ["Another Tortoise is already there", ["Tortoise"]], ["a second tortoise pops up its head", ["Tortoise"]], ["Two wolves", ["Wolf"]], ["Three werewolves circle the cabin", ["Werewolf"]], ["Snowmen line the road", ["Snowman"]], ["the geese scatter", ["Goose"]], ["foxes run", ["The Fox"]], ["Two deer lift their heads", ["Deer"]], ["thirty copies of Banri", ["Banri"]], ["A dozen Maras step out of the smoke", ["Mara"]], ["Ten of him step out of the smoke", ["Banri"]], ["Her twin steps out of the mirror", ["Mara"]], ["They are exactly alike", ["Mara"]]] as const) expect(showsCopies(words, names.map((name) => as(name))), words).toBe(true);
    // One who is told of by what they are is still one. Nobody is a bell, a park or a jacket by their name.
    for (const [words, names] of [["The Tortoise is already there", ["Tortoise"]], ["A long-legged HARE meets a small round TORTOISE", ["Hare", "Tortoise"]], ["In the reeds stands a grey heron, quite still", ["Heron"]], ["clouds part to reveal a giant whale", ["Whale"]], ["An old man sits on a long wooden bench", ["Old Man"]], ["A customer in a yellow shirt waits", ["Customer"]], ["the tortoise's shell", ["Tortoise"]], ["The wolf walks in a wolf's skin", ["Wolf"]], ["black marks on the wall", ["Mark"]], ["Mara runs at Voss", ["Mara", "Voss"]], ["exactly alike", []]] as const) expect(showsCopies(words, names.map((name) => as(name))), words).toBe(false);
    for (const [words, name] of [["He dons his jacket", "Don"], ["Church bells ring", "Bell"], ["Mina Park sits in a park", "Mina Park"], ["down a long corridor", "Mr. Long"], ["She parks the car", "Mina Park"], ["The old boat bobs on the water", "Bob"]] as const) expect(showsCopies(words, [as(name, "a man in a grey suit")]), words).toBe(false);
    for (const words of ["Mara packs three of her dresses", "Mara burns ten of her letters", "Mara opens the door to her twin brother", "Mara hides copies of the key"]) expect(showsCopies(words, [MARA]), words).toBe(false);
    expect(showsCopies("The Fox passes a fox hole", [as("Fox")])).toBe(false); expect(showsCopies("The Fox stops. A fox sits on the wall", [as("Fox")])).toBe(true); expect(showsCopies("Ten of her step out of the smoke", [MARA])).toBe(true);
    // More people of a kind are other people, not copies of the one in the cast.
    expect(showsCopies("Three men carry him out", [as("Old Man", "an old man in a cap")])).toBe(false); expect(bringsOthers("Three men carry him out", [as("Old Man", "an old man in a cap")])).toBe(true);
  });
  it("is drawn as often as the words say, and never taken for a fault", () => {
    const facts = { words: "Four small round tortoises, exactly alike.", full: 1, backs: [], object: false, identity: true, copies: true };
    expect(pictureRuleLines(facts)).toContain(COPIES_LINE); expect(pictureRuleLines(facts).join(" ")).not.toMatch(/Exactly one person|no twin|no second copy/);
    expect(pictureRuleLines({ ...facts, copies: false }).join(" ")).toContain("Exactly one person is in this picture");
    const ask = { kind: "shot" as const, people: null, castPictures: 1 };
    expect(pictureQuestions({ ...ask, copies: true }).map((row) => row.id)).not.toContain("duplicate"); expect(pictureQuestions(ask).map((row) => row.id)).toContain("duplicate");
    expect(pictureCheckPrompt({ ...ask, copies: true })).not.toContain("a twin");
  });
  it("is allowed for in the cast line of a clip that is cut between angles", () => {
    const use = { source: { type: "reference", id: "r_a" }, role: "identity", strength: 1 } as const, cast = castEntries([{ use, name: "Tortoise" }]);
    expect(castSentence("Four tortoises.", [use], cast, true, true)).toBe("People in frame are limited to Tortoise and whoever else the words show, each the same person in every angle.");
    expect(castSentence("The Tortoise.", [use], cast, true)).toBe("People in frame are limited to Tortoise, each the same person in every angle.");
  });
});

describe("whether a clip has anybody in it besides its cast", () => {
  it("is not read from what is said aloud", () => {
    const line = "People always ask me what I use.", cast = "\nPeople in frame are limited to Priya (at most one person).";
    for (const words of [`Priya twists the cap off. PRIYA: "${line}"`, `Priya twists the cap off.\nPriya says: "${line}"`, `Priya twists the cap off. The woman in green (quick) says, brightly: "${line}"`]) expect(hasOthers(words + cast, ["Priya"], [{ line }]), words).toBe(false);
    expect(hasOthers('A spinning top. NARRATOR: "For people who never sit still."', [], [{ line: "For people who never sit still." }])).toBe(false);
  });
  it("leaves people alone whose words have them stare, freeze or move as one", () => {
    for (const words of ["Every passenger in the carriage turns and stares at Mara.", "Twelve dancers come down the stairs behind Mara, all in step.", "Mara runs. The people in the street stand frozen.", "A crowd stands still round Mara."]) expect(hasOthers(words, ["Mara"]), words).toBe(false);
  });
  it("is read from what happens in it, and not from Riff's own line about who is in the frame", () => {
    const cast = "\nPeople in frame are limited to Mara and Kai (at most two people).";
    for (const words of ["Mara looks up. The people in the bus throw up their arms.", "Kai runs in, and the passengers behind the windows duck.", "Mara pours, and a crowd presses up to the counter."]) expect(hasOthers(words + cast, ["Mara", "Kai"]), words).toBe(true);
    for (const words of ["Mara looks up at Kai.", "Mara and Kai carry the chair down the stairs.", "The bus pulls out."]) expect(hasOthers(words + cast, ["Mara", "Kai"]), words).toBe(false);
    // The place stands on the same row as that line, and may be full of people.
    expect(hasOthers("Mara waits.\nPeople in frame are limited to Mara (at most one person). Setting: a bus stop at night: a full bus, passengers behind every window.", ["Mara"])).toBe(true);
  });
});
