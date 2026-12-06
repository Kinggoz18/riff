import type { PlannedShot } from "../../planner/parse.js";

/**
 * The golden set: eight short briefs that cover what Riff is asked to make, each with the plan a planner would return for it.
 * Offline, the plan stands in for the planner's reply, so the bench sees the same shots every run; a live run plans afresh.
 */
export type GoldenBrief = {
  id: string;
  kind: string;
  brief: string;
  /** The planner reply used offline, in the shape the planner returns. */
  plan: { story: string; shots: Array<Partial<PlannedShot> & Pick<PlannedShot, "prompt" | "durationSec">> };
};

const shot = (prompt: string, durationSec: number, more: Partial<PlannedShot> = {}) => ({ prompt, durationSec, cameraPreset: "static", mood: "", lighting: "", cut: "hard" as const, references: [], ...more });

export const GOLDEN_BRIEFS: readonly GoldenBrief[] = [
  {
    id: "dialogue-pair",
    kind: "Dialogue pair",
    brief: "Two rival food-truck owners trade soap-opera confessions in a parking lot over a stolen taco recipe.",
    plan: {
      story: "Ada admits she stole Tomi's taco recipe; he is devastated, then demands to know the salsa.",
      shots: [
        shot("Ada leans on her food truck's counter across from Tomi, clutching a ladle, and says \"I took the recipe, Tomi.\"", 5, { cast: ["Ada", "Tomi"], recipe: "over-shoulder", shotType: "medium-close", dialogue: [{ who: "Ada", line: "I took the recipe, Tomi." }] }),
        shot("Tomi stares at Ada in slow-burning soap-opera shock, then says \"Even the salsa?\"", 4, { cast: ["Tomi", "Ada"], recipe: "over-shoulder", shotType: "medium-close", dialogue: [{ who: "Tomi", line: "Even the salsa?" }] }),
        shot("Both of them between the two food trucks; Ada slowly hands Tomi a folded paper napkin as the camera pushes in.", 5, { cast: ["Ada", "Tomi"], recipe: "two-shot-push", shotType: "medium" }),
      ],
    },
  },
  {
    id: "walk-and-talk",
    kind: "Walk and talk",
    brief: "Two office interns walk and talk down a corridor like a political drama, debating whether to microwave fish.",
    plan: {
      story: "Kemi and Dayo treat the office microwave question like a vote in parliament, and settle it.",
      shots: [
        shot("Kemi and Dayo stride side by side down a busy office corridor; Kemi says \"If we microwave the fish, we lose accounting.\"", 6, { cast: ["Kemi", "Dayo"], recipe: "walk-and-talk", shotType: "medium", dialogue: [{ who: "Kemi", line: "If we microwave the fish, we lose accounting." }] }),
        shot("Dayo keeps pace, deadly serious, and says \"Then we eat it cold.\"", 4, { cast: ["Dayo", "Kemi"], recipe: "track-alongside", shotType: "medium", dialogue: [{ who: "Dayo", line: "Then we eat it cold." }] }),
      ],
    },
  },
  {
    id: "fight",
    kind: "Fight",
    brief: "A kung-fu showdown in a supermarket aisle over the last pack of toilet paper, ending with a pool-noodle knockdown.",
    plan: {
      story: "Sam blocks Rex's flying grab for the last pack, strikes back with a pool noodle, and Rex goes down.",
      shots: [
        shot("In a supermarket aisle, Sam blocks a wide grab from Rex and jabs back with a foam pool noodle.", 4, { cast: ["Sam", "Rex"], recipe: "fight-coverage", shotType: "medium" }),
        shot("Rex stumbles backwards and falls to the shiny supermarket floor among scattered toilet rolls.", 3, { cast: ["Rex"], recipe: "fall", shotType: "wide" }),
      ],
    },
  },
  {
    id: "product",
    kind: "Product",
    brief: "An epic movie-trailer launch for an ordinary office stapler.",
    plan: {
      story: "The stapler turns on a plinth in heroic light, then the camera finds its single gleaming staple.",
      shots: [
        shot("An ordinary grey office stapler turns slowly on a white plinth under dramatic trailer lighting.", 5, { recipe: "product-spin", shotType: "medium" }),
        shot("The camera moves in on the stapler's jaw as one staple glints like a sword.", 4, { recipe: "object-lean-in", shotType: "close" }),
      ],
    },
  },
  {
    id: "chase",
    kind: "Chase",
    brief: "A bike courier is chased through a market by a determined grandmother on a mobility scooter.",
    plan: {
      story: "Lola flees through the market; Femi, on her scooter, gains on her, then loses her round a fruit stall.",
      shots: [
        shot("Lola sprints between market stalls, with Femi a few lengths behind on a mobility scooter, flag waving.", 5, { cast: ["Lola", "Femi"], recipe: "chase-track", shotType: "wide" }),
        shot("Lola runs straight at camera, breathing hard, glancing back in terror.", 4, { cast: ["Lola"], recipe: "lead", shotType: "medium" }),
      ],
    },
  },
  {
    id: "quiet-drama",
    kind: "Quiet drama",
    brief: "A tenant reads a letter from the landlord with awards-season intensity: the rent is going up by five dollars.",
    plan: {
      story: "Ngozi opens the landlord's letter, and her face goes through every stage of grief over five dollars.",
      shots: [
        shot("Ngozi sits alone at a kitchen table at night, slowly unfolding a letter from the landlord.", 5, { cast: ["Ngozi"], recipe: "locked-off", shotType: "medium" }),
        shot("Ngozi's eyes fill with prestige-drama tears as she reads that the rent goes up by five dollars.", 5, { cast: ["Ngozi"], recipe: "lean-in", shotType: "close" }),
      ],
    },
  },
  {
    id: "music-cut",
    kind: "Music cut",
    brief: "A one-man boy-band dance number on a rooftop at dusk, with all the drama of a 90s music video.",
    plan: {
      story: "Tayo performs a boy-band routine alone on a rooftop, ending on the most dramatic pose of his life.",
      shots: [
        shot("Tayo spins on a rooftop at dusk in a white suit, arms wide, wind machine blowing.", 3, { cast: ["Tayo"], recipe: "circle-round", shotType: "wide" }),
        shot("Tayo lands the final boy-band pose, one knee down, and holds it, chest heaving.", 4, { cast: ["Tayo"], recipe: "orbit-then-push", shotType: "medium" }),
        shot("The camera snaps across the rooftop to the city lights.", 2, { recipe: "whip-pan", shotType: "wide" }),
      ],
    },
  },
  {
    id: "wide-establishing",
    kind: "Wide establishing",
    brief: "A spaghetti-western opening: a lone stranger walks into a sleepy village at dawn, to buy milk.",
    plan: {
      story: "Dawn over a dusty village; the camera comes down and follows Emeka as he walks, very slowly, to the corner shop.",
      shots: [
        shot("A dusty village at dawn, tumbleweed rolling, shutters closed, one corner shop with a milk sign.", 5, { recipe: "come-down", shotType: "extreme-wide" }),
        shot("Emeka walks across the dusty street towards the corner shop, poncho swaying, an empty milk bottle in one hand.", 6, { cast: ["Emeka"], recipe: "crane-into-follow", shotType: "wide" }),
      ],
    },
  },
];
