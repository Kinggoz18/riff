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
  it("is an ad and no vlog where something is sold, whatever it is filmed with", () => {
    const testimonial = "She is in bed with the lamp on, talking to her front camera. She has not slept past four since the baby came. Then her sister gave her this eye mask, it's called Dunmoor. She squeezes it so we can hear the seeds move. She puts it on and lifts one side to look at us. She says the first night she woke up and thought the clock had stopped. It has a sixty-night return, she says, but nobody is getting hers. She yawns and turns off the lamp.";
    expect(filmKind({ logline: testimonial })).toEqual({ format: "ugc-ad", genre: null });
    expect(filmKind({ logline: testimonial.replace("this eye mask, it's called Dunmoor", "a mask").replace("It has a sixty-night return, she says, but nobody is getting hers.", "Her sister was right.") }).format).toBe("influencer");
  });
  it("is none for a story that has the words of one in it", () => {
    for (const idea of [
      "Two sisters fight over the farm before the coffin is even in the ground. Mara wants to sell. Beth has slept in the same room for forty-one years. They divide the plates, then the spoons. Beth finds the ledger with both their names in their father's hand. Neither of them reads it aloud. The buyer comes on Friday and nobody opens the door. Rain on the tin roof, and one lamp.",
      "It is the last minute of the final and nobody in the kitchen is watching. Ada is washing up. Her husband shouts at the television next door and she counts the cups. She has decided to tell him tonight. The kettle boils and she lets it. She writes it on the back of the shopping list and then eats the list. He comes in to say they won. She says that's nice.",
      "The lifeboat has gone out and the village waits. Nobody sleeps. Old Tam puts the kettle on in the hall and forgets it. The children draw the boat on the back of hymn sheets. Someone starts to sing and stops. At four the radio says one word and then nothing. We never leave the hall. When the door opens at last we only see who is looking at it.",
      "She records herself every night on her phone and never posts any of it. She says what she ate. She says who did not ring. Over a year the wallpaper behind her changes and she does not mention why. One night there is somebody else's coat on the chair. The next night it has gone. She says she is fine. Then she tidies the desk, and the picture goes black.",
      "Our neighbour keeps her late husband's boots by the door. Then one morning they are on the other side of the step. She puts them back and says nothing. We see how the light comes under the door and stops at them. Next day they have moved again. She opens the door, turns the lamp down and sits on the stairs. The film features only her and the hall. She lifts one boot and holds it to her chest, and sand pours out.",
      "My uncle painted the letters on every shop in this street. Now the signs are plastic and he paints the undersides of boats. I want to follow him for one day, a quiet documentary. He starts at six. He mixes the red himself and will not say how. A customer asks for a logo and he sends her away. At lunch he reads the old shop names from memory. In the evening he washes one brush for half an hour.",
    ]) { expect(toldAs(idea), idea).toBeNull(); expect(filmKind({ logline: idea }), idea).toEqual({ format: null, genre: null }); }
  });
  it("is none for a story that is full of the words of one, used as anybody uses them", () => {
    for (const idea of [
      "Our car stops outside a petrol station on the night my father dies. Nobody gets out. A voice on the radio says, drive carefully, and my brother laughs until he can't. My mother counts the coins in the ashtray. The man in the shop turns his sign round and then turns it back. We sit there until the windows are white. In the morning my brother finds the logo of the garage printed backwards on his cheek from the glass.",
      "My mother holds her phone like a bird that might fly off. She talks to it in the kitchen with the volume right up. Our house has been too quiet since the summer. She bought it so she could see the baby. The baby is asleep every time. She says hello to the top of a cot. One evening the baby is awake, and she has nothing to say at all.",
      "Every new year we make four hundred dumplings and I am finally old enough to help. My grandmother shows me how to fold them. First she wets the edge with one finger. Then she presses the two sides together and pinches. Mine open again and she says nothing and closes them. She lifts the lid and the whole room goes white. My aunt fills the bowls. There is one empty chair and she fills that bowl too.",
      "After the flood we go back to our house for the first time. The piano is on its back in the garden. My father pulls the kitchen drawers out one by one and pours the water on the grass. We push the sofa through the window because it will not go through the door. My sister slips on the mud and does not laugh. We drag the carpet out and hang it on the fence. I throw my school books on the pile. At the bottom of the last drawer there is a dry box of matches.",
      "The cook has been on his feet since five and the orders will not stop. He slams the pan down and flips the fish. The steam hits him in the face and he does not blink. He kicks the oven shut. He punches the dough flat with the side of his fist. The boy who washes up drops a plate and everybody goes silent. The cook looks at the plate for a long time. Then he makes the boy an egg, the best egg anybody has ever made.",
      "Two parents who have not spoken since the divorce stand on the touchline of a football match in the rain. Their son is in goal and he keeps looking at them instead of the ball. The other team scores. He falls over in the mud and gets up. She gives a flask of tea to a man between them, and he passes it on. The coach shouts something nobody hears. The boy saves one and looks round, and they are both clapping. Nobody wins.",
      "We need a new roof, and my wife wants a baby, and the money is for one of them. The bank sends a letter with a logo of a smiling tree. She puts it under a cup. I go up the ladder and look at the hole and I can see her through it, reading. It rains. We put every pot we own on the floor and it sounds like a small orchestra. She calls up through the hole and asks what I would call it.",
      "The race is on every television in the street, and Ola is under a car. He has promised it for six o'clock. Every time the crowd roars he hits his head. A kid runs in to tell him who is in front and runs out again. He pulls the last bolt and it falls in his eye. The owner comes early and they sit on two tyres and listen to the end of it together. Neither of them knows who wins, because the radio dies on the last lap.",
      "My brother built a machine that waters one plant. He shows it to anybody who comes in. You press the red button, a marble rolls down a pipe, the pipe tips a spoon and the spoon lifts a string. It took him all winter, and it was the winter our mother was ill. Then the plant died and he kept the machine. On the day she came home he set it up in the hall. She pressed the button and we all watched the marble.",
    ]) expect(filmKind({ logline: idea }), idea).toEqual({ format: null, genre: null });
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
