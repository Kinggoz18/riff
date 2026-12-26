import { describe, expect, it } from "vitest";
import { filmKind, readFormat, readsAsAd, readsAsChase, readsAsSport, talksToUs } from "./kind.js";
import { inAdSections } from "./script.js";

const MATCH = `EXT. TRAINING GROUND - DAWN
Mist on the grass. ADA, 19, in a red training top, ties her boots with shaking hands.
COACH (O.S.): Ninety seconds. That's all I need from you.

EXT. STADIUM - NIGHT
Ada comes on. The first pass is behind her and she drags it back with her heel.
She turns the first defender, then the second.
The third catches her ankle. She stumbles, stays up, keeps the ball.
She strikes it early. The ball bends round the wall of bodies.
The net jumps.
Ada runs to the corner flag with her arms out.`;
const HEIST = `EXT. JEWELLER'S - NIGHT
The shutter bursts up. NINA rolls under it with a bag on her back.
She runs. Two guards come round the corner behind her.
She vaults the taxi rank, skids on the wet tiles and crashes through a fruit stall.
GUARD: Stop her!
Nina climbs the scaffold. It gives way under her.
She swings to the next pole and drops onto the roof of a moving bus.`;
const AD_SCRIPT = `[HOOK - 0-3s] Selfie, in the car. "I'm never buying air freshener again."
[PROBLEM - 3-8s] She holds up a drawer of empty cans.
[SOLUTION - 8-18s] Drops one sheet in the cup holder. "This does the whole car. For a month."
[CTA - 18-25s] "Link's in my bio, go."`;

describe("a sport being played, by the words", () => {
  it("is read from an idea that says so, and from a script that shows it", () => {
    for (const idea of ["Five-a-side football under floodlights in the rain. A substitute scores the winner in the last minute.", "A women's basketball point guard steals the ball and drives the lane at the buzzer.", "Two amateur boxers in the final round of a bout in a packed hall.", "A sprinter alone on the starting blocks before the last race of her life.", "A skateboarder lands a trick she has missed a hundred times.", "A 30 second training montage of a weightlifter getting ready for the national championship."]) expect(readsAsSport(idea), idea).toBe(true);
    expect(readsAsSport(MATCH)).toBe(true);
  });
  it("is not read into a sports word in passing", () => {
    for (const idea of ["A retired boxer runs a flower shop.", "A football coach packs up his office on his last day.", "Why do runners get shin splints? Explain it simply.", "A woman falls for the tennis player next door.", "Two old men play chess in the park.", "Waves crash into the pier as an old man closes his shop.", "A designer sketches a football shirt."]) expect(readsAsSport(idea), idea).toBe(false);
    expect(readsAsSport(HEIST)).toBe(false);
    // One match in a story of something else.
    expect(readsAsSport(`A father and son in a small town.
Dan kicks the football against the garage door. Sam dribbles it back.
Dan's phone rings. He walks away to take it.
Sam waits with the ball under his arm.
The light goes. A car pulls in.
Dan's sister gets out with a suitcase.
They eat in silence. Sam pushes peas round his plate.
Later he hears them through the wall.
In the morning the suitcase is gone.
Dan stands in the garden holding the ball.
Sam goes back to bed.`)).toBe(false);
  });
  it("is read from what happens and not from what somebody says", () => {
    expect(readsAsSport('He folds the paper. "The striker scores in the last minute and we win the match."')).toBe(false);
  });
});

describe("a chase, an escape or a rescue, by the words", () => {
  it("is read from an idea that says so, and from a script that shows it", () => {
    for (const idea of ["A car chase through a neon city, ending in a jump over the river.", "A courier is chased through a market by a determined grandmother.", "A firefighter carries a boy out through a burning building.", "Two climbers outrun an avalanche.", "A lifeguard swims out for a boy who is being dragged under."]) expect(readsAsChase(idea), idea).toBe(true);
    expect(readsAsChase(HEIST)).toBe(true);
  });
  it("is not read into a figure of speech, a pet or a holiday", () => {
    for (const idea of ["A dancer chases her dream in the big city.", "A puppy chases its tail in the garden.", "A couple escapes the city for a weekend.", "She runs a bakery.", "A runner ties her shoes."]) expect(readsAsChase(idea), idea).toBe(false);
    expect(readsAsChase(MATCH)).toBe(false);
  });
});

describe("a creator's ad, a vlog and a demo, by the words", () => {
  it("is read from the parts an ad for a feed is written in", () => {
    expect(inAdSections(AD_SCRIPT)).toBe(true);
    expect(readFormat(AD_SCRIPT)).toBe("ugc-ad");
    expect(readFormat("Hook: she holds the empty can up to the lens.\nProblem: the car still smells.\nSolution: one sheet.\nCTA: link's in my bio.")).toBe("ugc-ad");
    // One heading of the kind is no ad: a song has an intro, and an essay a problem.
    expect(inAdSections("Intro: a street at dawn.\nShe walks.")).toBe(false);
    expect(inAdSections("Problem: the river floods.\nSolution: a wall.")).toBe(false);
  });
  it("is read from what the words call it", () => {
    for (const idea of ["A UGC ad for a lint remover: a woman shows her coat to the camera.", "Unboxing the new kettle in my kitchen, talking to camera.", "A TikTok style review of a cordless drill."]) expect(readFormat(idea), idea).toBe("ugc-ad");
    for (const idea of ["A \"day in my life\" vlog of a baker, starting at 3am.", "Come with me to buy a plant.", "Get ready with me for a wedding I don't want to go to.", "A travel vlog in Lisbon."]) expect(readFormat(idea), idea).toBe("influencer");
    for (const idea of ["Product demo of a folding pan: it unfolds, cooks an egg and folds flat.", "Show how our app works in three steps.", "How to use the new tyre lever."]) expect(readFormat(idea), idea).toBe("product-demo");
  });
  it("is not read into a story that only has one in it", () => {
    // The words of a scene, or of the note above it, are not what a film is called.
    expect(readFormat(`THE LAST GATE\nApprox. 40 seconds\n\nThe second half is a demonstration of a different level of power, and shows how the gate opens.\n\n${HEIST}`)).toBeNull();
    for (const idea of ["A day in the life of a lighthouse keeper.", "An influencer falls for the man who reads her meter.", "An old man teaches his grandson how to use a chainsaw.", "A demonstration of a mother's patience.", "Show how the human heart works, for children.", "A salesman's demonstration goes wrong and he loses everything.", "A lonely ad man writes slogans at night.", "A soap opera parody: two sisters fight over a coat.", "A girl films herself crying and deletes it.", "How the human heart works, for children."]) expect(readFormat(idea), idea).toBeNull();
  });
  it("knows one that never says its name by how it is made and whose thing is in it", () => {
    for (const idea of ["Girl reviews my lash serum, selfie, in her bathroom.", "A guy after a jog, phone at arm's length, holds up our sachet and says this is the only one he likes."]) expect(readFormat(idea), idea).toBe("ugc-ad");
    for (const idea of ["First week in Seoul, I film all of it myself, talking to the lens like it is a friend.", "A man with a selfie stick shows us his tiny flat."]) expect(readFormat(idea), idea).toBe("influencer");
    for (const idea of ["Walk through our budgeting app the way a new user would: add a bill, split it, tap to pay.", "What's in the box, and how it goes together."]) expect(readFormat(idea), idea).toBe("product-demo");
    for (const idea of ["Airline, dawn, a hundred hugs at arrivals, the last shot is the tail of the plane in our colours.", "A man's life in reverse. Ends on the Marrow Mutual logo."]) expect(readsAsAd(idea), idea).toBe(true);
  });
  it("knows a product ad by its name, and not somebody who makes them", () => {
    for (const idea of ["A 15 second ad for a mechanical watch.", "A product film for a new running shoe.", "TV commercial for oat milk."]) expect(readsAsAd(idea), idea).toBe(true);
    for (const idea of ["An ad man pitches a campaign nobody wants.", "A copywriter falls asleep at her desk.", "A parody of a perfume ad."]) expect(readsAsAd(idea), idea).toBe(false);
  });
});

describe("a story with one of these things in it", () => {
  it("stays a story", () => {
    for (const logline of [
      "A woman answers an ad for a live-in nanny at a house where nobody has ever had children.",
      "An ad for a lost kettle leads a widow to a stranger's door.",
      "A detective finds the link between two murders in a victim's last selfie.",
      "A travel vlogger vanishes in the Alps and her sister goes looking for her.",
      "A grandfather shows how the old music box opens, and a folded letter slides out.",
      "A cyclist passes her ex on a bridge and pretends not to see him.",
      "A boxer visits his daughter in hospital before the final round of her treatment.",
      "Winter gives way to spring as a farmer climbs the hill to plant the first seeds.",
      "Steam escapes from the kettle while two sisters say nothing to each other.",
      "A boy chases a red balloon through the market and lets it go.",
      "A marathon of old movies, one sofa, two brothers not speaking.",
      "How my parents met, at a football match neither of them wanted to be at.",
      "He used to be a getaway driver. Now he drives the school bus and never goes over twenty.",
      "The morning routine of a man who knows it is his last day at work.",
      "Tom saw the ad for the lighthouse job on a Tuesday, folded inside a library book.\n\nHe wrote back the same night. The reply came with a key and no name.\n\nThe island was smaller than he had imagined. The lamp turned by itself.\n\nOn the third day he found the last keeper's shoes. He put them by the door. He slept badly.",
    ]) expect(filmKind({ logline }), logline).toEqual({ format: null, genre: null });
  });
});

describe("the kind of film every step works by", () => {
  it("is what the person chose, whatever the words say", () => {
    expect(filmKind({ format: "explainer", genre: "drama", logline: MATCH })).toEqual({ format: "explainer", genre: "drama" });
    expect(filmKind({ genre: "comedy", logline: "Two amateur boxers in the final round of a bout." })).toEqual({ format: null, genre: "comedy" });
    // Action is a fight or a chase, and each is shot its own way.
    expect(filmKind({ genre: "action", logline: HEIST })).toEqual({ format: null, genre: "chase" });
    expect(filmKind({ genre: "action", logline: "Two samurai duel on a frozen lake at dawn." })).toEqual({ format: null, genre: "action" });
    expect(filmKind({ format: "music-video", genre: "action", logline: HEIST })).toEqual({ format: "music-video", genre: "action" });
    expect(filmKind({ genre: "action", logline: "A quiet morning." })).toEqual({ format: null, genre: "action" });
  });
  it("is read from the words where nobody chose, the script's before the idea's", () => {
    expect(filmKind({ logline: MATCH })).toEqual({ format: null, genre: "sport" });
    expect(filmKind({ logline: "", script: { text: HEIST } })).toEqual({ format: null, genre: "chase" });
    expect(filmKind({ logline: AD_SCRIPT })).toEqual({ format: "ugc-ad", genre: null });
    expect(filmKind({ logline: "A 15 second ad for a mechanical watch." })).toEqual({ format: null, genre: "commercial" });
    expect(filmKind({ logline: "Two samurai duel on a frozen lake at dawn." })).toEqual({ format: null, genre: "action" });
    for (const logline of ["A lighthouse keeper's daughter steals back the light from a sky whale.", "Two sisters fight over their mother's ring at dinner.", ""]) expect(filmKind({ logline }), logline).toEqual({ format: null, genre: null });
    for (const none of [null, undefined, {}]) expect(filmKind(none)).toEqual({ format: null, genre: null });
  });
  it("keeps an ad, a vlog and a demo what they are, whatever happens in them, and lets a story be sport or a chase", () => {
    for (const format of ["ugc-ad", "influencer", "product-demo"]) expect(filmKind({ format, logline: MATCH })).toEqual({ format, genre: null });
    expect(filmKind({ format: "short-story", logline: MATCH })).toEqual({ format: "short-story", genre: "sport" });
    // A kind that says for itself how it is shot is not made into another.
    for (const format of ["explainer", "music-video", "photo-to-life", "talking-head"]) expect(filmKind({ format, logline: MATCH })).toEqual({ format, genre: null });
    expect(filmKind({ format: "talking-head", logline: "A 15 second ad for a mechanical watch." })).toEqual({ format: "talking-head", genre: null });
  });
  it("leaves a fight what it always was, whatever else its words sound like", () => {
    const duel = "THE LAST GATE\nA product demo of violence.\n\nEXT. GATE - DUSK\nThe giant swings its fist.\nThe knight ducks under it and slashes the giant's knee.\nThe giant kicks him through a wall.\nHe charges.\nThe giant blocks the blade.\nThe wrestler's grip breaks and he is thrown.\nHis sword shatters in an explosion of splinters.";
    expect(filmKind({ logline: duel })).toEqual({ format: null, genre: "action" });
    // A person's own format stands beside it, as it always did; only one with a way of its own keeps the fight out.
    expect(filmKind({ format: "short-story", logline: duel })).toEqual({ format: "short-story", genre: "action" });
    expect(filmKind({ format: "explainer", logline: duel })).toEqual({ format: "explainer", genre: "action" });
    expect(filmKind({ format: "ugc-ad", logline: duel })).toEqual({ format: "ugc-ad", genre: null });
  });
  it("tells a bout with rounds in it from a brawl, and whoever runs for their life from a runner", () => {
    expect(filmKind({ logline: "Two amateur boxers in the final round of a bout in a packed hall." }).genre).toBe("sport");
    expect(filmKind({ logline: "Two men brawl in a car park over a scratched door and one is thrown through a windscreen. An epic fight scene." }).genre).toBe("action");
    expect(filmKind({ logline: "A marathon runner sprints out of a collapsing building." }).genre).toBe("chase");
  });
});

describe("somebody who talks to whoever is watching", () => {
  it("is read from what the film calls itself, or from an idea that says so", () => {
    for (const words of ["Me talking to the camera about how I quit sugar and what changed.", "A doctor explains to camera why sleep matters, sitting at her desk.", "A teacher talks straight to the viewer about the French Revolution.", "A message from our CEO about the merger. She speaks to the viewer.", "An interview with a chef about his mother's kitchen.", "A podcast clip: two hosts laugh about bad first dates.", "Talking head: a dentist answers five questions.", "A birthday video for my grandmother.", "A girl looks into the camera and confesses that she broke the vase.", "A portrait film of my father: his face, his hands, his laugh, close up.", "A monologue: a woman on her wedding day says what she could never say to her mother.", "I say sorry to my sister. Just me, one take."]) expect(filmKind({ logline: words }), words).toEqual({ format: null, genre: null, toUs: true });
    for (const words of ["At a job interview, Mia spills coffee on the boss.", "A dog runs to the camera on a beach.", "A singer bows to the audience, and a shot rings out.", "The killer looks at us through the window of the train.", "A boy finds a camera in the snow and looks at it.", "A spy meets a news presenter in a bar.", "A podcast host is found dead at her desk.", "A portrait in an empty museum blinks.", "An interview goes wrong when the lights go out."]) expect(talksToUs(words), words).toBe(false);
  });
  it("is read from a script whose lines are marked as said to us", () => {
    const scene = (n: number, mark: string) => `INT. OFFICE - DAY\nDana sits at her desk with a stapler in jelly, take ${n}, and waits for somebody to notice it.\nDANA (${mark}): It was like that when I came in.`;
    expect(talksToUs([1, 2, 3].map((n) => scene(n, "to camera")).join("\n\n"))).toBe(true); expect(talksToUs([1, 2, 3].map((n) => scene(n, "dry, to the camera")).join("\n\n"))).toBe(true);
    expect(talksToUs([scene(1, "to camera"), scene(2, "to Tom"), scene(3, "quietly"), scene(4, "to Tom")].join("\n\n"))).toBe(false); expect(talksToUs([1, 2, 3].map((n) => scene(n, "to Tom")).join("\n\n"))).toBe(false);
  });
  it("is not read from one look in a long script, nor asked of a fight", () => {
    const script = "THE EMPEROR. Soft watercolour on paper.\n\nEXT. CITY STREET - DAY (5s)\nThe EMPEROR marches through a crowd. He looks straight into the camera.\nHERON (V.O.): The emperor knew he had no clothes.\n\nEXT. POND - NIGHT (6s)\nIvo laughs on his stool. The Heron stands right behind him. Ivo stops laughing. He does not turn round. The water is still.";
    expect(filmKind({ logline: script })).not.toHaveProperty("toUs");
    expect(filmKind({ genre: "action", logline: "Kai talks to the camera, then fights six men in a corridor." })).not.toHaveProperty("toUs");
  });
});
