import { describe, expect, it } from "vitest";
import { readsAsFight } from "./fight.js";
import { filmKind } from "./kind.js";
import { SCENE_MARK, toldAs } from "./told.js";

const LOOK = "Hand-drawn, bold shadows, sharp lines. Cold blues with one warm colour.";
const FIGHT = `Two old rivals settle it in a short, fast fight on a green river between tall cliffs. They run across the water and trade kicks and punches, each dodge sending up a sheet of spray. Rook leaps high and slams down, and the ring of water crosses the river. Ines answers with a wall of fire that fills the valley. When the smoke clears both are worn out. They face each other across the quiet water, breathing hard. ${LOOK}`;
const MATCH = `The smallest girl on the team has not touched the ball all night. Two-two, four minutes left, and the whole gym is on its feet. The guard loses it on the sideline and she is already running. She goes past the first defender, slips, stays up. The crowd goes quiet when she jumps. It rolls round the rim twice. Her coach has both hands over his face. Then the buzzer, and everybody falls on top of her. ${LOOK}`;
const RESCUE = `The river has been over the road since noon. An old man is stuck on the roof of his van with his dog inside his coat. Dela ties the rope round her waist and gives the other end to a boy she has never met. She goes in up to her neck and the current takes her feet. She grabs the mirror, misses, grabs it again. The van slides a metre towards the bridge. She pulls him off the roof just as it rolls over. The boy leans back on the rope with his whole weight and hauls. ${LOOK}`;
const CREATOR = "A man in his parked van is talking into his phone, a bit out of breath. He says his back has been killing him since the spring. Then he holds up a cushion, it's called the Lumbro, and squashes it with one hand. His mate knocks on the window and he waves him off. He says he drove to the coast and back on it and forgot it was there. He turns the phone round so we can see it on the seat, crumbs and all. Thirty quid, he says, and he'd have paid double. He stops the video in the middle of saying bye.";
const PRODUCT = "It opens on black, and one drop falls into still water. The ring it makes becomes the rim of a cup. Steam climbs through a beam of sun, and leaves open in slow motion as they sink. A hand we never see the owner of turns the pot by a finger's width. We want people to hear how quiet it is. The last drop hangs from the spout and does not fall. Our new tea is for people who get up before everybody else. On the last frame the logo comes up out of the steam, and nothing else.";
const STEPS = "People send our tent back because they think a pole is missing, and it never is. So show them how it goes up. She tips everything out of the bag on dry grass. First the two long poles click together, and we go in close on the click. Then she pushes one end into the corner with the red tag and bends the pole over until it fits the other. The whole thing stands up by itself. She clips the cover on, blue to blue. A label on the screen for every part. Then the same thing backwards, quicker, and into the bag.";

describe("the kind of film an idea told at length is", () => {
  it("is known by what is spread over the telling, where nobody names it", () => {
    expect(toldAs(FIGHT)).toBe("action");
    expect(toldAs(MATCH)).toBe("sport");
    expect(toldAs(RESCUE)).toBe("chase");
    expect(toldAs(CREATOR)).toBe("ugc-ad");
    expect(toldAs(PRODUCT)).toBe("commercial");
    expect(toldAs(STEPS)).toBe("product-demo");
  });
  it("is the kind the film is planned as, where nobody chose", () => {
    expect(readsAsFight(FIGHT)).toBe(true);
    expect(filmKind({ logline: FIGHT })).toEqual({ format: null, genre: "action" });
    expect(filmKind({ logline: MATCH })).toEqual({ format: null, genre: "sport" });
    expect(filmKind({ logline: RESCUE })).toEqual({ format: null, genre: "chase" });
    expect(filmKind({ logline: CREATOR })).toEqual({ format: "ugc-ad", genre: null });
    expect(filmKind({ logline: PRODUCT })).toEqual({ format: null, genre: "commercial" });
    expect(filmKind({ logline: STEPS })).toEqual({ format: "product-demo", genre: null });
    expect(filmKind({ logline: MATCH, format: "explainer", genre: "drama" })).toEqual({ format: "explainer", genre: "drama" });
  });
  it("is none for a story that has the words of one in it", () => {
    for (const idea of [
      "Two sisters fight over the farm before the coffin is even in the ground. Mara wants to sell. Beth has slept in the same room for forty-one years. They divide the plates, then the spoons. Beth finds the ledger with both their names in their father's hand. Neither of them reads it aloud. The buyer comes on Friday and nobody opens the door. Rain on the tin roof, and one lamp.",
      "It is the last minute of the final and nobody in the kitchen is watching. Ada is washing up. Her husband shouts at the television next door and she counts the cups. She has decided to tell him tonight. The kettle boils and she lets it. She writes it on the back of the shopping list and then eats the list. He comes in to say they won. She says that's nice.",
      "The lifeboat has gone out and the village waits. Nobody sleeps. Old Tam puts the kettle on in the hall and forgets it. The children draw the boat on the back of hymn sheets. Someone starts to sing and stops. At four the radio says one word and then nothing. We never leave the hall. When the door opens at last we only see who is looking at it.",
      "She records herself every night on her phone and never posts any of it. She says what she ate. She says who did not ring. Over a year the wallpaper behind her changes and she does not mention why. One night there is somebody else's coat on the chair. The next night it has gone. She says she is fine. Then she tidies the desk, and the picture goes black.",
      "My uncle painted the letters on every shop in this street. Now the signs are plastic and he paints the undersides of boats. I want to follow him for one day, a quiet documentary. He starts at six. He mixes the red himself and will not say how. A customer asks for a logo and he sends her away. At lunch he reads the old shop names from memory. In the evening he washes one brush for half an hour.",
    ]) { expect(toldAs(idea), idea).toBeNull(); expect(filmKind({ logline: idea }), idea).toEqual({ format: null, genre: null }); }
  });
  it("is not looked for in a script, in a few lines or in a long story, which are read in other ways", () => {
    expect(toldAs(`INT. GYM - NIGHT\n${MATCH}`)).toBeNull();
    expect(toldAs(FIGHT.split(". ").slice(0, 4).join(". "))).toBeNull();
    expect(toldAs(`${FIGHT} ${"She walks home along the river. ".repeat(16)}`)).toBeNull();
  });
  it("tells a marked shot from a line on how the film is shot", () => {
    for (const mark of ["Shot 1: the gate.", "SCENE 2 - THE YARD", "Step 3. Fold it.", "[SHOT 4] The gate.", "Scene two", "EXT. GATE - DUSK", "INT/EXT CAR - DAY", "Shot A: the gate."]) expect(SCENE_MARK.test(`The gate.\n${mark}`), mark).toBe(true);
    for (const line of ["Shot in soft morning light.", "Shot on a phone, a bit shaky.", "Scene by scene it gets darker.", "Step into the kitchen and she is already there."]) expect(SCENE_MARK.test(`The gate.\n${line}`), line).toBe(false);
    expect(toldAs(`${MATCH}\n\nShot in one long take.`)).toBe("sport");
  });
});
