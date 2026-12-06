import type { PlannedShot } from "./parse.js";

/**
 * A real plan, kept as it came back, for the direction checks: one brief ("Two rival food-truck owners trade soap-opera
 * confessions in a parking lot over a stolen taco recipe."), 15 shots, 86 seconds, no shared scene. It shows every problem the
 * checks exist for: feeling words, face close-ups, tears and small facial moves, a painted name, long slow shots.
 */
export const SOAP_BRIEF = "Two rival food-truck owners trade soap-opera confessions in a parking lot over a stolen taco recipe.";

export const SOAP_PLAN: PlannedShot[] = [
  {
    "prompt": "Two food trucks parked fifteen feet apart in an empty asphalt lot, one red with 'Marco's Tacos' painted on the side, one blue with 'Lisa's Kitchen', golden hour light casting long shadows across the pavement, distant streetlights beginning to glow, chain-link fence visible in the background.",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [],
    "framing": "establishing",
    "lens": "24mm",
    "shotType": "extreme-wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "distant traffic hum, faint wind, evening birds",
    "recipe": "locked-off"
  },
  {
    "prompt": "Marco stands beside his red food truck holding a folded piece of paper in his right hand, jaw clenched, eyes fixed forward with barely controlled anger, golden hour light illuminating the side of his face, red apron vivid against the truck's matching paint.",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Marco"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Marco stands frame-right, facing camera-left toward Lisa's truck, paper held waist-high.",
    "motion": "Marco lifts the folded paper slightly, his grip tightening as his jaw muscles flex, then he takes one small step forward.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "You stole my abuela's recipe."
      }
    ],
    "sound": "distant traffic, wind rustling paper",
    "recipe": "locked-off",
    "endState": "Marco has stepped closer to camera-left, paper raised to chest height, expression hardening."
  },
  {
    "prompt": "Lisa stands beside her blue food truck facing camera-right, arms crossed defensively over her blue chef jacket, chin raised, eyes flashing with defiance, golden light catching her blonde ponytail, shadows stretching across the asphalt behind her.",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Lisa"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Lisa stands frame-left facing camera-right, arms crossed.",
    "motion": "Lisa's arms tighten across her chest, she shifts weight to her left foot, then drops her arms slowly to her sides, fingers spreading.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Lisa",
        "line": "I didn't steal anything. Your cousin gave it to me."
      }
    ],
    "sound": "wind gusting, distant car door closing",
    "recipe": "locked-off",
    "endState": "Lisa's arms hang at her sides, palms open, shoulders dropping slightly."
  },
  {
    "prompt": "Marco's face in close-up, eyes widening in shock, mouth opening slightly, golden light raking across his features from frame-left, the red of his truck blurred behind him, his expression shifting from anger to confusion.",
    "durationSec": 4,
    "cameraPreset": "push-in",
    "mood": "tense",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Marco"
    ],
    "framing": "close-up",
    "lens": "85mm",
    "blocking": "Marco frame-center, facing camera.",
    "motion": "Marco's eyes widen, his eyebrows lift, mouth parts as if to speak, then closes again, a visible swallow.",
    "shotType": "close",
    "cameraMotion": "slow push-in over 4 seconds",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "Carlos? Why would he—"
      }
    ],
    "sound": "wind softly whistling, traffic distant",
    "recipe": "lean-in",
    "endState": "Marco's face fills frame, eyes searching camera-left, mouth tight, processing the revelation."
  },
  {
    "prompt": "Lisa's face in close-up, eyes softening, looking camera-right, lips pressed together, a flicker of vulnerability crossing her features, golden hour light warm on her skin, blue fabric of her jacket visible at frame bottom.",
    "durationSec": 6,
    "cameraPreset": "static",
    "mood": "intimate",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Lisa"
    ],
    "framing": "close-up",
    "lens": "85mm",
    "blocking": "Lisa frame-center, facing camera-right.",
    "motion": "Lisa's gaze drops briefly, then lifts again, her throat tightens as she swallows, one corner of her mouth twitches downward.",
    "shotType": "close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Lisa",
        "line": "Because he knew I was going under. He felt sorry for me."
      }
    ],
    "sound": "wind, distant bird call, a truck creaking",
    "recipe": "locked-off",
    "endState": "Lisa's eyes glisten slightly, expression vulnerable, looking steadily camera-right."
  },
  {
    "prompt": "Marco standing in medium shot, shoulders sagging, the paper now hanging loosely in his left hand at his side, head tilted slightly downward, expression shifting from anger to something softer, the red truck behind him, golden light dimming.",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "somber",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Marco"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Marco frame-right, facing camera-left, paper in left hand.",
    "motion": "Marco exhales slowly, his chest deflating, he lifts his right hand and rubs his forehead, then lowers it, paper slipping further down in his left hand.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "I... I didn't know you were struggling."
      }
    ],
    "sound": "wind picking up, distant traffic, evening quiet settling",
    "recipe": "locked-off",
    "endState": "Marco stands with both hands at his sides, head still bowed, paper nearly touching the ground."
  },
  {
    "prompt": "Lisa in medium shot beside her blue truck, one hand rising to touch her collarbone, eyes lowered, weight shifting from foot to foot, the chain-link fence visible behind her in soft focus, light fading to a deeper gold.",
    "durationSec": 6,
    "cameraPreset": "static",
    "mood": "somber",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Lisa"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Lisa frame-left, facing camera-right, hand at collarbone.",
    "motion": "Lisa's fingers press gently against her collarbone, she shifts her weight to her right foot, then back to center, eyes lifting slowly.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Lisa",
        "line": "Nobody knew. I was too proud to say anything. Just like you."
      }
    ],
    "sound": "wind, faint hum of a distant engine starting",
    "recipe": "locked-off",
    "endState": "Lisa's hand drops to her side, eyes now looking steadily camera-right, chin slightly raised."
  },
  {
    "prompt": "Marco's face in close-up, eyes glistening, a sad smile beginning at the corners of his mouth, looking camera-left, golden light now softer and warmer, red fabric of his apron visible at frame edge.",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "melancholic",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Marco"
    ],
    "framing": "close-up",
    "lens": "85mm",
    "blocking": "Marco frame-center, facing camera-left.",
    "motion": "Marco's eyes soften, the corners of his mouth lift into a small, rueful smile, he blinks slowly.",
    "shotType": "close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "We're more alike than I thought."
      }
    ],
    "sound": "wind dying down, evening birds chirping softly",
    "recipe": "locked-off",
    "endState": "Marco's face shows a gentle, sad smile, eyes warm and understanding."
  },
  {
    "prompt": "Wide shot of both food trucks with Marco and Lisa now standing in the space between them, about six feet apart, both facing each other in profile, golden hour light bathing the entire scene, long shadows stretching across the asphalt, the parking lot empty and quiet around them.",
    "durationSec": 6,
    "cameraPreset": "static",
    "mood": "quiet",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Marco",
      "Lisa"
    ],
    "framing": "wide",
    "lens": "35mm",
    "blocking": "Marco frame-right in profile facing left, Lisa frame-left in profile facing right, six feet between them.",
    "motion": "Marco takes one small step toward Lisa, she remains still, then she takes a half-step toward him, both pause.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "wind whisper, distant dog barking, evening settling",
    "recipe": "locked-off",
    "endState": "Marco and Lisa stand about four feet apart, both in profile, bodies angled slightly toward each other."
  },
  {
    "prompt": "Lisa's face in close-up, eyes closed, taking a deep breath, then opening to look camera-right with a mix of sadness and resolve, a single tear tracking down her left cheek, golden light glowing on her skin.",
    "durationSec": 6,
    "cameraPreset": "static",
    "mood": "melancholic",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Lisa"
    ],
    "framing": "close-up",
    "lens": "85mm",
    "blocking": "Lisa frame-center, facing camera-right.",
    "motion": "Lisa's eyes close, her chest expands with an inhale, she holds it, then exhales slowly as her eyes open, a tear slips down her cheek.",
    "shotType": "close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Lisa",
        "line": "I've been alone in this for so long. Competing with you was the only connection I had left."
      }
    ],
    "sound": "soft wind, evening quiet, faint streetlight buzzing starting",
    "recipe": "locked-off",
    "endState": "Lisa's eyes are open and wet, looking steadily camera-right, tear visible on her cheek."
  },
  {
    "prompt": "Marco's face in close-up, eyes reddening, jaw trembling slightly, looking camera-left with raw emotion breaking through his tough exterior, the paper visible crumpled in his hand at frame bottom.",
    "durationSec": 6,
    "cameraPreset": "static",
    "mood": "melancholic",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Marco"
    ],
    "framing": "close-up",
    "lens": "85mm",
    "blocking": "Marco frame-center, facing camera-left, crumpled paper in hand at bottom of frame.",
    "motion": "Marco's jaw quivers, his nostrils flare as he fights emotion, his eyes blink rapidly, the paper trembles in his grip.",
    "shotType": "close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "Me too. After my wife left... the rivalry was all I had to wake up for."
      }
    ],
    "sound": "wind, distant traffic, paper crinkling faintly",
    "recipe": "locked-off",
    "endState": "Marco's face shows open vulnerability, eyes wet, mouth pressed tight to contain emotion."
  },
  {
    "prompt": "Medium two-shot of Marco and Lisa now standing only two feet apart, both in profile facing each other, golden light between them, their expressions open and raw, the food trucks framing them on either side in soft focus.",
    "durationSec": 7,
    "cameraPreset": "push-in",
    "mood": "intimate",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Marco",
      "Lisa"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Marco frame-right in profile facing left, Lisa frame-left in profile facing right, two feet apart.",
    "motion": "Marco extends his right hand slowly toward Lisa, she looks down at it, hesitates, then lifts her right hand to meet his, their hands clasp gently in the space between them.",
    "shotType": "medium",
    "cameraMotion": "slow push-in over 7 seconds",
    "viewpoint": "eye level",
    "sound": "wind gentle, evening birds, distant car passing, silence settling",
    "recipe": "two-shot-push",
    "endState": "Marco and Lisa holding hands in the center of frame, both looking down at their joined hands, faces softened."
  },
  {
    "prompt": "Lisa's face in extreme close-up, a genuine smile breaking through her tears, eyes bright and looking camera-right, the tension releasing from her features, golden light warm on her skin, hope visible in her expression.",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "hopeful",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Lisa"
    ],
    "framing": "extreme-close-up",
    "lens": "85mm",
    "blocking": "Lisa's face fills frame, facing camera-right.",
    "motion": "The corners of Lisa's mouth lift slowly, her smile widening, her eyes crinkling at the corners, she blinks and another tear falls but her expression is joyful.",
    "shotType": "extreme-close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Lisa",
        "line": "Maybe we don't have to be alone anymore."
      }
    ],
    "sound": "wind, evening quiet, distant laughter from far away",
    "recipe": "locked-off",
    "endState": "Lisa smiling fully, tears and joy mixed on her face, looking camera-right with warmth."
  },
  {
    "prompt": "Marco's face in extreme close-up, a slow smile spreading across his features, eyes softening with relief and connection, looking camera-left, the weight visibly lifting from his expression, golden light glowing.",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "hopeful",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Marco"
    ],
    "framing": "extreme-close-up",
    "lens": "85mm",
    "blocking": "Marco's face fills frame, facing camera-left.",
    "motion": "Marco's smile grows slowly, his eyes brighten, the tension lines around his mouth smooth, he nods slightly.",
    "shotType": "extreme-close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "Maybe not."
      }
    ],
    "sound": "wind softly rustling, evening stillness, distant streetlight buzz",
    "recipe": "locked-off",
    "endState": "Marco smiling genuinely, eyes warm and hopeful, looking camera-left with openness."
  },
  {
    "prompt": "Wide shot pulling back slowly from the two food trucks with Marco and Lisa standing close together between them, still holding hands, their silhouettes outlined in the deepening golden light, the empty parking lot stretching around them, streetlights glowing brighter as dusk settles, the sky turning amber and purple.",
    "durationSec": 8,
    "cameraPreset": "pull-out",
    "mood": "hopeful",
    "lighting": "golden-hour",
    "cut": "hard",
    "references": [],
    "place": "parking lot",
    "cast": [
      "Marco",
      "Lisa"
    ],
    "framing": "wide",
    "lens": "24mm",
    "blocking": "Marco and Lisa center frame between the trucks, holding hands, facing each other in profile.",
    "motion": "Marco and Lisa stand still, hands clasped, then Lisa's other hand comes up to rest on their joined hands, Marco's free hand lifts to cover hers, they stand together quietly.",
    "shotType": "wide",
    "cameraMotion": "slow pull-out over 8 seconds",
    "viewpoint": "eye level",
    "sound": "wind gentle, evening birds settling, distant traffic hum, streetlights buzzing softly, peaceful quiet descending",
    "recipe": "pull-back-reveal",
    "endState": "Marco and Lisa holding hands with both hands now, standing close, surrounded by the empty lot and their trucks, golden light fading to dusk."
  }
];

/**
 * The same brief planned again after the direction rules: 19 shots, played straight. It shows what was still wrong: a third
 * person who speaks but is in nobody's cast and is written as a twin, a still camera in every shot, a full spin and a drop to
 * the knees.
 */
export const SOAP_AFTER_PEOPLE = [{"name": "Maria", "look": "40s, black hair in tight bun, brown skin, stocky build, red apron over white shirt and jeans"}, {"name": "Frank", "look": "50s, grey hair slicked back, pale skin, thin build, yellow polo shirt and khaki pants"}];

export const SOAP_AFTER: PlannedShot[] = [
  {
    "prompt": "A white folding table stands centered in an empty parking lot. A laminated recipe card rests on its surface. Maria enters frame-left, walks to the table, and places both hands on its edge. Red taco truck visible frame-left, yellow taco truck frame-right. Bright overcast daylight.",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "framing": "establishing",
    "lens": "35mm",
    "motion": "Maria walks in from frame-left and stops at the table, placing both palms flat on its near edge.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "distant traffic hum, wind rustling paper",
    "endState": "Maria stands at the table with both hands on its edge, looking camera-right",
    "purpose": "Establish setting and Maria's arrival"
  },
  {
    "prompt": "Frank stands frame-right beside the yellow truck, hands on hips, looking camera-left. He shifts his weight from one foot to the other.",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Maria",
      "Frank"
    ],
    "lens": "35mm",
    "motion": "Frank stands with hands on hips, then shifts his weight from his left foot to his right foot.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "wind blowing, a car door slams in the distance",
    "endState": "Frank with weight on right foot, hands on hips, looking camera-left",
    "purpose": "Show Frank waiting and watching"
  },
  {
    "prompt": "Maria stands frame-left at the table, Frank frame-right by the yellow truck. Maria raises her right arm and points an accusatory finger camera-right at Frank.",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Maria"
    ],
    "lens": "50mm",
    "motion": "Maria raises her right arm from the table edge and extends her index finger, pointing camera-right at Frank. Her mouth opens as she speaks.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Maria",
        "line": "That recipe is mine, Frank! You stole it from my grandmother's kitchen!"
      }
    ],
    "sound": "wind continues",
    "endState": "Maria pointing camera-right, Frank standing with hands on hips",
    "purpose": "Maria accuses Frank"
  },
  {
    "prompt": "Frank in medium-close shot, frame-right, yellow taco truck behind him. Back of Maria's head visible frame-left foreground. Frank clutches both hands to his chest, looking camera-left.",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Frank",
      "Maria"
    ],
    "lens": "50mm",
    "blocking": "Back of Maria's head and shoulder visible frame-left in foreground, out of focus. Seen over Maria's shoulder: Maria at the frame-left edge, back to the camera, not speaking.",
    "motion": "Frank brings both hands up from his hips and presses them flat against his chest. His mouth opens as he speaks.",
    "shotType": "medium-close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Frank",
        "line": "Your grandmother? Maria, your grandmother was my first wife!"
      }
    ],
    "sound": "wind, distant traffic",
    "endState": "Frank holds both hands pressed to his chest, looking camera-left at Maria",
    "purpose": "Frank makes his counter-confession"
  },
  {
    "prompt": "Maria in medium shot, frame-left, red truck behind her. She pulls both hands back from pointing position and presses them against the sides of her own face. She looks camera-right.",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Maria"
    ],
    "lens": "85mm",
    "motion": "Maria's jaw drops open as she brings both hands up and presses her palms against her cheeks. She holds this position.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "silence except for wind",
    "endState": "Maria with both hands pressed to her cheeks, mouth open, staring camera-right",
    "purpose": "Maria reacts to the revelation"
  },
  {
    "prompt": "Wide shot: Maria frame-left takes two quick steps toward the table, pointing at the recipe card. Frank frame-right holds his position. The white table between them.",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Maria",
      "Frank"
    ],
    "framing": "wide",
    "lens": "35mm",
    "motion": "Maria takes two brisk steps forward toward the table, then extends her right arm to point down at the recipe card. Frank remains standing in place.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Maria",
        "line": "Then you know she died thinking you betrayed her with that cilantro!"
      }
    ],
    "sound": "footsteps on asphalt, wind",
    "endState": "Maria stands closer to the table, arm extended pointing down at the card; Frank in original position",
    "purpose": "Maria escalates the confrontation"
  },
  {
    "prompt": "Frank in medium shot, frame-right, takes one step back from the yellow truck, raising both hands to his temples. He looks camera-left, mouth open.",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Frank"
    ],
    "framing": "medium",
    "lens": "50mm",
    "motion": "Frank takes one step backward, then raises both hands to the sides of his head, pressing his palms against his temples. His mouth opens to speak.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Frank",
        "line": "I never betrayed her! The cilantro was my twin brother Ricardo!"
      }
    ],
    "sound": "wind gusting",
    "endState": "Frank stands with hands pressed to temples, looking camera-left",
    "purpose": "Frank reveals his counter-secret"
  },
  {
    "prompt": "Maria in medium-close shot, frame-left, back of Frank's head visible frame-right foreground. Maria staggers one step backward, her right hand reaching out toward the table for support. She looks camera-right.",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Maria",
      "Frank"
    ],
    "lens": "50mm",
    "blocking": "Back of Frank's head and shoulder visible frame-right in foreground, out of focus. Seen over Frank's shoulder: Frank at the frame-right edge, back to the camera, not speaking.",
    "motion": "Maria takes one stumbling step backward with her left foot, simultaneously extending her right arm toward the table.",
    "shotType": "medium-close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Maria",
        "line": "Ricardo? But Ricardo died in that food-cart explosion!"
      }
    ],
    "sound": "shoe scraping asphalt, wind",
    "endState": "Maria in unsteady stance, right arm extended toward table, looking camera-right",
    "purpose": "Maria reacts to the twin brother revelation"
  },
  {
    "prompt": "Wide shot: Frank frame-right walks three steps toward the table, stopping at its edge. Maria frame-left stands near the table. Both look at the recipe card between them.",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Maria",
      "Frank"
    ],
    "framing": "wide",
    "lens": "35mm",
    "motion": "Frank walks forward three steady steps, approaching the right side of the table and stopping at its edge. Maria remains in position on the left side. Both tilt their heads down to look at the recipe card.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Frank",
        "line": "That's what we wanted everyone to think! He's been living in my truck this whole time!"
      }
    ],
    "sound": "footsteps, wind, distant car horn",
    "endState": "Frank and Maria stand on opposite sides of the table, both looking down at the recipe card",
    "purpose": "Frank delivers the biggest twist"
  },
  {
    "prompt": "The yellow taco truck in medium shot, frame-right. The service window slides open from inside. A hand pushes the window fully open.",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "ominous",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "framing": "medium",
    "lens": "50mm",
    "motion": "The service window of the yellow truck slides open from right to left. A hand appears from inside and pushes the window fully open.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "window sliding, metallic scrape",
    "endState": "Yellow truck service window fully open, hand visible at the window edge",
    "purpose": "Build tension for Ricardo's reveal"
  },
  {
    "prompt": "Maria in close-up, frame-left, head turning from looking camera-right to looking further camera-right toward the yellow truck. Her mouth opens.",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Maria"
    ],
    "framing": "close-up",
    "lens": "85mm",
    "motion": "Maria's head rotates further camera-right, her eyes tracking toward the yellow truck. Her jaw drops open.",
    "shotType": "close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "wind, distant truck engine",
    "endState": "Maria staring camera-right with mouth open",
    "purpose": "Maria reacts to seeing Ricardo"
  },
  {
    "prompt": "Wide shot: Maria frame-left, Frank frame-right at the table, both looking camera-forward at the yellow truck. A third man, Ricardo, identical to Frank in appearance wearing a yellow apron, leans out of the truck's service window.",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "ominous",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Maria",
      "Frank"
    ],
    "framing": "wide",
    "lens": "35mm",
    "motion": "Ricardo leans forward out of the service window, upper body emerging, both hands gripping the window frame. Maria and Frank stand motionless, staring at the truck.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Ricardo",
        "line": "Maria, I am your real father!"
      }
    ],
    "sound": "wind picks up, truck creaking",
    "endState": "Ricardo leaning out of the truck window; Maria and Frank frozen in place staring at him",
    "purpose": "Ricardo appears and delivers his line"
  },
  {
    "prompt": "Wide shot: Maria frame-left drops to her knees on the asphalt, both hands slapping down onto the ground. Frank stands frame-right at the table edge, looking camera-right at Maria. Yellow truck with Ricardo visible behind Frank.",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Maria"
    ],
    "lens": "50mm",
    "motion": "Maria's knees buckle and she drops straight down onto the asphalt. Her hands shoot out and slap the ground. Frank remains standing, watching her.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Maria",
        "line": "No!"
      }
    ],
    "sound": "knees hitting pavement, hands slapping asphalt",
    "endState": "Maria kneeling on ground, hands flat on asphalt; Frank standing at table looking camera-right",
    "purpose": "Maria's melodramatic collapse"
  },
  {
    "prompt": "Frank in medium-close shot, frame-right, back of kneeling Maria visible frame-left foreground. Frank spins his body in a full circle, arms thrown wide. Yellow truck behind him. He completes the turn facing camera-left.",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Frank"
    ],
    "lens": "50mm",
    "blocking": "Back of Maria's head and shoulders visible frame-left in foreground, she is kneeling",
    "motion": "Frank extends both arms out to his sides at shoulder height, then rotates his entire body clockwise in one complete 360-degree spin. He ends facing camera-left.",
    "shotType": "medium-close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Frank",
        "line": "Then that means I married my own sister!"
      }
    ],
    "sound": "shoes scraping asphalt, wind",
    "endState": "Frank facing camera-left, arms still extended wide",
    "purpose": "Frank's over-the-top reaction"
  },
  {
    "prompt": "Wide shot: Maria kneeling frame-left, Frank standing frame-right with arms wide, Ricardo leaning from the yellow truck window behind Frank. The recipe card still on the white table between Maria and Frank.",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Maria",
      "Frank"
    ],
    "framing": "wide",
    "lens": "35mm",
    "motion": "Ricardo extends his right arm out from the truck window and points down at the table. Maria and Frank remain frozen in their positions, all three looking at the recipe card.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Ricardo",
        "line": "And that recipe? It is for pot roast, not tacos!"
      }
    ],
    "sound": "wind gusting, paper fluttering on table",
    "endState": "Ricardo pointing at the table, Maria kneeling, Frank with arms wide, all looking at the recipe card",
    "purpose": "Ricardo delivers the final twist about the recipe"
  },
  {
    "prompt": "The laminated recipe card on the white table in extreme close-up. The card sits centered, generic food imagery visible but no readable text.",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "framing": "extreme-close-up",
    "lens": "85mm",
    "motion": "The recipe card remains completely still on the table surface. Wind causes the edges to lift very slightly then settle back down.",
    "shotType": "extreme-close",
    "cameraMotion": "static",
    "viewpoint": "top-down",
    "sound": "wind, paper fluttering",
    "endState": "Recipe card flat on table",
    "purpose": "Visual punchline revealing the recipe object"
  },
  {
    "prompt": "Maria in medium shot, frame-left, kneeling on the ground. She turns her head from looking camera-right to looking straight down at the asphalt. Red truck visible behind her.",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "somber",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Maria"
    ],
    "lens": "85mm",
    "motion": "Maria's head tilts downward, her gaze shifting from camera-right to straight down at the ground. Her mouth remains open.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "wind, distant car passing",
    "endState": "Maria looking down at the ground, mouth open, kneeling",
    "purpose": "Maria's defeated reaction"
  },
  {
    "prompt": "Frank in medium shot, frame-right, standing. He lowers his arms from extended wide position down to his sides. He looks camera-left. Yellow truck visible behind him.",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "somber",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Frank"
    ],
    "lens": "85mm",
    "motion": "Frank's arms descend from shoulder height, moving down until they hang at his sides. His mouth gradually closes as his arms lower.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "wind continues, fabric rustling",
    "endState": "Frank with arms at sides, mouth closed, looking camera-left",
    "purpose": "Frank's defeated reaction"
  },
  {
    "prompt": "Wide shot: Maria kneeling frame-left on the asphalt, Frank standing frame-right with arms hanging, Ricardo still leaning from the yellow truck window. The white table with recipe card between them. All three stare down at the recipe card. Nobody moves.",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "somber",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Maria",
      "Frank"
    ],
    "framing": "wide",
    "lens": "35mm",
    "motion": "All three people remain completely frozen in position, staring down at the recipe card on the table. No movement except for wind blowing Maria's apron slightly.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "wind blowing across empty parking lot, distant traffic, a bird calling",
    "endState": "All three frozen, staring at the recipe card in defeated tableau",
    "purpose": "Final beat showing the absurd aftermath"
  }
];

/**
 * A third plan of the same brief, as the planner and the review left it (what the free fixes added afterwards is taken out
 * again). Several prompts open with the shot size ("Medium shot of Marco frame-left ..."), one shot picks a still camera next
 * to words that pan, and most shots with people show one person.
 */
export const SOAP_THIRD_PEOPLE = [{"name": "Marco", "look": "40s Latino man, black hair with grey streaks, tan skin, stocky build, white chef coat with red bandana around neck"}, {"name": "Linda", "look": "50s white woman, blonde hair in tight bun, pale skin, slim build, blue chef coat with white apron"}];

export const SOAP_THIRD: PlannedShot[] = [
  {
    "prompt": "Wide shot of empty parking lot with red taco truck parked frame-left and blue taco truck parked frame-right facing each other across twenty feet of asphalt, a small folding table with a wooden recipe box sits centered between them, bright midday sun casts short shadows under the trucks, clear blue sky above, Marco emerges from the red truck service window and climbs down",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco"
    ],
    "framing": "establishing",
    "lens": "24mm",
    "motion": "Marco appears in the red truck window frame-left, climbs down and drops to the asphalt",
    "shotType": "extreme-wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Traffic hum in distance, light breeze",
    "endState": "Marco stands beside the red truck",
    "purpose": "Establish setting and Marco's entrance"
  },
  {
    "prompt": "Medium shot of Marco frame-left walking toward the folding table at center, his white chef coat bright in the sun, he reaches the table and plants both hands flat on its surface looking camera-right, his jaw set",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco"
    ],
    "framing": "medium",
    "lens": "35mm",
    "motion": "Marco walks four paces forward to the table, stops, leans forward and plants both palms down on the table surface firmly",
    "shotType": "medium",
    "cameraMotion": "pan right following Marco's walk",
    "viewpoint": "eye level",
    "sound": "Footsteps on asphalt, distant traffic",
    "endState": "Marco stands at the table with both hands flat on it looking camera-right",
    "purpose": "Marco makes his dramatic entrance to confront Linda"
  },
  {
    "prompt": "Wide shot of the table with Marco frame-left hands on table looking camera-right and Linda frame-right standing at the table looking camera-left at Marco, she picks up the wooden recipe box from the table with both hands and holds it against her chest, her chin lifts",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda",
      "Marco"
    ],
    "lens": "50mm",
    "motion": "Linda reaches down, grips the recipe box with both hands, lifts it upward to chest height and hugs it against herself, her chin tilts up",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Linda",
        "line": "This recipe was never yours, Marco."
      }
    ],
    "sound": "Wood scraping on table, traffic hum",
    "endState": "Linda clutches the recipe box to her chest looking camera-left, Marco watches",
    "purpose": "Linda claims the recipe box"
  },
  {
    "prompt": "Medium-close of Marco at the table frame-left looking camera-right, he throws both arms wide in a theatrical gesture, his red bandana flutters, his mouth opens in dramatic protest",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "energetic",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco"
    ],
    "lens": "50mm",
    "motion": "Marco sweeps both arms out to his sides rapidly, palms up, fingers spread, his head tilts back",
    "shotType": "medium-close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "Never mine? My abuela gave me that recipe on her deathbed!"
      }
    ],
    "sound": "Fabric rustling, traffic hum",
    "purpose": "Marco reacts with melodrama"
  },
  {
    "prompt": "Close shot of Linda frame-right, she turns her face away from camera-left looking up and to the side, one hand releases the recipe box to press against her forehead dramatically, bright sun highlights her profile",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "somber",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda"
    ],
    "framing": "close-up",
    "lens": "85mm",
    "motion": "Linda rotates her head to her right, lifts her right hand from the box and places her palm flat against her forehead",
    "shotType": "close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Linda",
        "line": "Your abuela... was my SISTER."
      }
    ],
    "sound": "Traffic hum, distant horn",
    "endState": "Linda looks away camera-right with hand pressed to forehead",
    "purpose": "Linda delivers a counter-confession"
  },
  {
    "prompt": "Medium-close of Marco frame-left, he stumbles backward two steps, his hand shoots up and grabs the red bandana at his neck, his head jerks back, bright sun casts his shadow behind him on the asphalt",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco"
    ],
    "lens": "35mm",
    "motion": "Marco takes one quick step backward, then another, his head jerks back.",
    "shotType": "medium-close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "No... that's impossible!"
      }
    ],
    "sound": "Shoes scraping asphalt, gasp",
    "endState": "Marco stands two steps back from table gripping his bandana",
    "purpose": "Marco reacts to the revelation"
  },
  {
    "prompt": "Wide shot of both trucks with Marco frame-left and Linda frame-right standing on opposite sides of the folding table, Linda sets the recipe box back down on the table surface with both hands, they both lean forward over the table toward each other, bright overhead sun",
    "durationSec": 5,
    "cameraPreset": "push-in",
    "mood": "tense",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco",
      "Linda"
    ],
    "framing": "wide",
    "lens": "35mm",
    "motion": "Linda lowers the recipe box from her chest and places it down on the table firmly, both she and Marco lean their upper bodies forward across the table toward each other",
    "shotType": "wide",
    "cameraMotion": "push in for 5 seconds ending in medium two-shot",
    "viewpoint": "eye level",
    "sound": "Wood tapping table, traffic hum, wind",
    "endState": "Both lean over the table toward each other with the recipe box between them",
    "purpose": "Build tension as they confront each other across the table"
  },
  {
    "prompt": "Linda at the table frame-right looking camera-left, she points one finger across the table accusingly, her mouth set in a grim line, the blue truck visible behind her",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda"
    ],
    "lens": "50mm",
    "motion": "Linda extends her right arm forward camera-left, index finger pointing straight ahead",
    "shotType": "medium-close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Linda",
        "line": "You sold my birthright for a food truck permit!"
      }
    ],
    "sound": "Traffic hum",
    "endState": "Linda points accusingly camera-left",
    "purpose": "Linda accuses Marco"
  },
  {
    "prompt": "Close shot of Marco frame-left looking camera-right, he grabs the edge of the folding table with both hands and shakes it once violently, the recipe box jumps on the surface",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "energetic",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco"
    ],
    "lens": "50mm",
    "motion": "Marco grips the table edge with both hands and jerks it upward sharply once, the box bounces and settles back down",
    "shotType": "close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "I did what I had to do to survive!"
      }
    ],
    "sound": "Metal table rattling, wood box scraping",
    "endState": "Marco grips the table edge with recipe box settled after shaking",
    "purpose": "Marco responds with fury"
  },
  {
    "prompt": "Close shot of the wooden recipe box on the folding table surface, bright sunlight illuminates the grain of the wood, a hand with pale skin and blue sleeve enters frame-right and rests on the box lid",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "somber",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda"
    ],
    "framing": "medium",
    "lens": "50mm",
    "motion": "Linda's hand enters from right side of frame and places palm down gently on the box lid",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Wind, distant traffic, hand touching wood",
    "endState": "Linda's hand rests on the recipe box lid",
    "purpose": "Focus on the object of their conflict"
  },
  {
    "prompt": "Linda frame-right at the table looking camera-left, she lifts the recipe box lid with one hand and opens it fully, she reaches inside and pulls out a single folded piece of paper, holds it up at eye level",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "somber",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda"
    ],
    "lens": "50mm",
    "motion": "Linda's right hand lifts the box lid upward, her left hand reaches inside, grasps a paper, withdraws it and raises it to eye height in front of her face",
    "shotType": "medium-close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Linda",
        "line": "But the recipe... it was blank all along."
      }
    ],
    "sound": "Paper rustling, box creaking",
    "endState": "Linda holds the folded paper up at eye level",
    "purpose": "Linda reveals the document"
  },
  {
    "prompt": "Close shot of Marco frame-left looking camera-right, his hand drops from his bandana to his side, his shoulders sag forward, his head tilts down",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "somber",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco"
    ],
    "lens": "50mm",
    "motion": "Marco's right hand releases the bandana and drops to his side, his shoulders roll forward and downward, his chin lowers toward his chest",
    "shotType": "close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "Then... we've been fighting over nothing?"
      }
    ],
    "sound": "Traffic hum, wind",
    "endState": "Marco stands with sagging shoulders and lowered head",
    "purpose": "Marco accepts defeat"
  },
  {
    "prompt": "Wide shot of both trucks, Marco frame-left and Linda frame-right both step back from the folding table simultaneously, each takes three backward steps toward their respective trucks, the table and recipe box remain centered between them, bright sun casts their shadows toward each other",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "melancholic",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco",
      "Linda"
    ],
    "framing": "wide",
    "lens": "35mm",
    "motion": "Marco takes one step backward, Linda mirrors him stepping back, they both take second steps back in unison, then both take third steps back, moving away from the table symmetrically",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Two sets of footsteps on asphalt, wind, traffic",
    "endState": "Marco and Linda stand several paces back from table on opposite sides",
    "purpose": "Both retreat in parallel melodramatic defeat"
  },
  {
    "prompt": "Medium shot of Linda frame-right turning her back to camera-left and walking toward the blue truck, her shoulders slumped, she reaches the truck and places one hand on the service window frame, pauses with her head bowed",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "melancholic",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda"
    ],
    "framing": "medium",
    "lens": "50mm",
    "motion": "Linda rotates her body away from camera turning her back, walks four paces toward the blue truck, reaches out with right hand and grips the window frame, stops and lowers her head",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Footsteps on asphalt, metal touching",
    "endState": "Linda stands at truck window with hand on frame and head bowed",
    "purpose": "Linda exits in defeat"
  },
  {
    "prompt": "Wide shot of both trucks, Linda frame-right at the blue truck window with hand on frame and head bowed, Marco frame-left turns and walks back toward the red truck, his white chef coat bright against the red paint, he stops at the truck door and pulls it open, then turns back to look camera-right over his shoulder one last time",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "melancholic",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco",
      "Linda"
    ],
    "lens": "50mm",
    "motion": "Marco turns his body away from camera, walks five paces to the red truck, reaches the door, pulls it open with his right hand, then rotates his head and upper body back to look camera-right",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Footsteps, truck door creaking open",
    "endState": "Marco stands at open truck door looking back camera-right, Linda at blue truck window",
    "purpose": "Marco hesitates before leaving"
  },
  {
    "prompt": "Wide shot of parking lot with both trucks, Linda climbs into the blue truck frame-right and pulls the door shut, Marco climbs into the red truck frame-left and pulls his door shut, the folding table with the open recipe box remains alone in center, bright overhead sun, empty lot",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "melancholic",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco",
      "Linda"
    ],
    "framing": "wide",
    "lens": "35mm",
    "motion": "Linda steps up into the blue truck and swings the door closed, then Marco steps up into the red truck and swings his door closed, both doors shut with firm thuds",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Two truck doors closing in sequence, engine starting, wind",
    "endState": "Both trucks closed with drivers inside, table and box in center",
    "purpose": "Both retreat into their trucks leaving the worthless prize behind"
  },
  {
    "prompt": "The red truck frame-left engine starts and the truck pulls forward away from camera revealing more empty parking lot, it drives off into the distance leaving the lot",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "melancholic",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [],
    "framing": "wide",
    "lens": "35mm",
    "motion": "The red truck rolls forward, traveling away from camera at steady speed, growing smaller as it drives across the lot toward the far side",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Truck engine running, tires on asphalt, wind",
    "endState": "Red truck has driven off into distance",
    "purpose": "Marco drives away in defeat"
  },
  {
    "prompt": "Wide shot of parking lot with the blue truck frame-right and empty space frame-left where the red truck was, the blue truck engine starts and pulls forward away from camera, it drives off into the distance",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "melancholic",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [],
    "framing": "wide",
    "lens": "35mm",
    "motion": "The blue truck rolls forward, traveling away from camera at steady speed, growing smaller as it drives across the lot",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Truck engine running, tires on asphalt, wind, distant traffic",
    "endState": "Blue truck has driven off into distance, lot empty except for table",
    "purpose": "Linda drives away in opposite direction"
  },
  {
    "prompt": "Wide shot of the now-empty parking lot, only the small folding table remains centered in frame with the open wooden recipe box sitting on it and the piece of paper resting beside the box, bright sun casts short shadow of table on asphalt, a gust of wind lifts the paper and it skitters across the asphalt frame-left and exits, the empty box sits alone",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "quiet",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [],
    "framing": "wide",
    "lens": "35mm",
    "motion": "A gust of wind lifts the paper from the table surface, it skitters and slides across the asphalt to the left side of frame and exits, the empty box remains still on the table",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Wind gusting, paper fluttering and scraping asphalt, distant traffic fading",
    "endState": "Empty parking lot with table and empty recipe box, paper gone",
    "purpose": "The worthless prize abandoned"
  }
];

/**
 * A fourth plan of the same brief, exactly as it was saved: after the planner, the review and the free fixes of that day. Its
 * shots say two things at once: a push in beside "camera still", a still recipe on a shot that pans, a pan-left pick beside
 * "pans right", someone the words call off screen, and a second person in the cast of a face that fills the frame.
 */
export const SOAP_FOURTH_PEOPLE = [{"name": "Miguel", "look": "40s, short black hair, tan skin, stocky build, white apron over red polo shirt, black jeans"}, {"name": "Rosa", "look": "50s, long dark hair in bun, brown skin, average build, yellow food-truck uniform shirt, black pants, hoop earrings"}];

export const SOAP_FOURTH: PlannedShot[] = [
  {
    "prompt": "Two food trucks parked facing each other in an empty parking lot with cracked asphalt beneath and a chain-link fence behind, the red truck frame-left and yellow truck frame-right, separated by twenty feet of empty space, bright overcast daylight casting no shadows, the trucks vivid against the grey background, completely still and silent for three beats",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "quiet",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [],
    "framing": "establishing",
    "lens": "24mm",
    "blocking": "The two trucks are parked nose-to-nose with their serving windows facing each other across the empty lot. No people visible yet.",
    "motion": "No motion. The frame holds completely still on the two trucks.",
    "shotType": "extreme-wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Distant traffic hum, light wind rustling trash on asphalt",
    "recipe": "locked-off",
    "endState": "The trucks remain motionless in the empty lot.",
    "purpose": "Establish the arena for the confrontation"
  },
  {
    "prompt": "Miguel bursts out from the red truck's side door frame-left, landing on the asphalt with both feet, his white apron flapping, he strides forward three steps toward the center of the lot and stops abruptly, his body squared to camera-right where the yellow truck stands, his right arm extended pointing directly at the yellow truck, bright overcast light, camera tracks alongside him from frame-left to center",
    "durationSec": 4,
    "cameraPreset": "pan-left",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Miguel"
    ],
    "framing": "medium",
    "lens": "35mm",
    "blocking": "Miguel exits the red truck frame-left and walks to the center of the lot, stopping in the middle ground, pointing dramatically at the yellow truck.",
    "motion": "Miguel kicks the truck door open, steps down heavily onto the asphalt, takes three determined strides toward camera-right, plants his feet wide, and thrusts his right arm out pointing accusingly at the yellow truck. Camera pans left smoothly to follow him from his starting position to center frame.",
    "shotType": "medium",
    "cameraMotion": "pans left following Miguel's movement",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Miguel",
        "line": "Rosa! I know what you did!"
      }
    ],
    "sound": "Truck door banging open, heavy footsteps on asphalt, fabric flapping",
    "recipe": "follow",
    "endState": "Miguel stands in the center of the lot, feet planted wide, right arm extended pointing camera-right at the yellow truck, his face turned toward it.",
    "purpose": "Miguel makes his dramatic entrance and issues the challenge"
  },
  {
    "prompt": "Rosa framed from the waist up in the serving window of the yellow truck, her hands gripping the window ledge, she leans forward out of the window toward camera-left, her hoop earrings catching the light, her mouth open mid-shout, her eyes locked camera-left, Miguel visible from behind in the lower left foreground, bright overcast light falling evenly on her face, camera still",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Rosa",
      "Miguel"
    ],
    "lens": "50mm",
    "blocking": "Rosa is in the serving window of the yellow truck facing camera-left toward Miguel, whose back and shoulders are visible in the lower left foreground.",
    "motion": "Rosa leans forward sharply from inside the window, her hands gripping the ledge, her head jutting out toward camera-left.",
    "shotType": "medium-close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Rosa",
        "line": "You can't prove anything, Miguel!"
      }
    ],
    "sound": "Metallic creak of the serving window frame",
    "recipe": "locked-off",
    "endState": "Rosa is leaning out of the window, hands gripping the ledge, staring camera-left at Miguel, who remains visible from behind.",
    "purpose": "Rosa's counter-accusation"
  },
  {
    "prompt": "Miguel in medium shot standing in the center of the parking lot, the red truck visible behind him frame-left, he reaches into his apron pocket with his right hand and pulls out a folded piece of paper, holding it up at shoulder height, his left hand on his hip, he looks camera-right toward the yellow truck, bright overcast light, camera still",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Miguel",
      "Rosa"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Miguel stands center frame, red truck behind him to the left, holding up a piece of paper toward camera-right. Seen over Rosa's shoulder: Rosa at the frame-right edge, back to the camera, not speaking.",
    "motion": "Miguel's right hand dips into his apron pocket, emerges with a folded paper, and raises it smoothly to shoulder height. His left hand plants on his hip. His head turns slightly camera-right.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Miguel",
        "line": "This recipe has your handwriting all over it!"
      }
    ],
    "sound": "Paper rustling, apron fabric shifting",
    "recipe": "locked-off",
    "endState": "Miguel holds the paper aloft in his right hand at shoulder height, left hand on hip, facing camera-right.",
    "purpose": "Miguel reveals the evidence"
  },
  {
    "prompt": "Rosa in medium close shot, only her face and shoulders visible in the yellow truck window, her right hand rises to cover her mouth, she stares camera-left at Miguel offscreen, bright overcast light on her face, camera still",
    "durationSec": 3,
    "cameraPreset": "push-in",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Rosa"
    ],
    "lens": "85mm",
    "blocking": "Rosa's face fills the frame in the truck window, reacting to Miguel's accusation.",
    "motion": "Rosa's right hand rises from below frame to cover her open mouth. Her earrings swing gently.",
    "shotType": "medium-close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Sharp intake of breath, earrings jingling faintly",
    "recipe": "lean-in",
    "endState": "Rosa's face in frame, hand over mouth, staring camera-left.",
    "purpose": "Rosa reacts to the evidence"
  },
  {
    "prompt": "Wide shot of the parking lot with Miguel frame-left holding the paper aloft and Rosa visible in the yellow truck window frame-right, Miguel takes two steps toward the yellow truck, his free left hand gesturing broadly upward, the paper still held high in his right hand, Rosa remains in the window watching him, bright overcast light, camera still",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Miguel",
      "Rosa"
    ],
    "framing": "wide",
    "lens": "35mm",
    "blocking": "Miguel is frame-left in the middle ground, Rosa in the truck window frame-right. He advances two steps toward her.",
    "motion": "Miguel takes two deliberate steps toward camera-right, his left arm sweeps upward in a broad theatrical gesture while his right hand keeps the paper raised. Rosa remains still in the window frame-right.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Miguel",
        "line": "My abuela gave me that recipe on her deathbed!"
      }
    ],
    "sound": "Footsteps on asphalt, wind catching the paper",
    "recipe": "locked-off",
    "endState": "Miguel stands closer to the yellow truck, paper still raised, left arm extended upward mid-gesture, Rosa watching from the window.",
    "purpose": "Miguel advances with his accusation"
  },
  {
    "prompt": "Rosa in the yellow truck window in medium close shot, she pulls her hand away from her mouth and presses both palms flat against her chest, her head tilts back slightly, her mouth opens wide, she looks camera-left toward Miguel, bright overcast light, camera still",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "somber",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Rosa"
    ],
    "lens": "50mm",
    "blocking": "Rosa framed in the truck window, hands on chest, looking camera-left.",
    "motion": "Rosa's right hand drops away from her mouth, both hands come together and press flat against her chest over her heart. Her head tilts back, her mouth opens wide.",
    "shotType": "medium-close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Gasping breath, hands patting against fabric",
    "recipe": "locked-off",
    "endState": "Rosa has both hands pressed to her chest, head tilted back, mouth open, looking camera-left.",
    "purpose": "Rosa's soap-opera gesture"
  },
  {
    "prompt": "Miguel in medium shot in the parking lot, red truck behind him in soft focus, he lowers the paper from shoulder height down to his side, his shoulders sag, his head drops forward, he looks down at the asphalt, his left hand falls to his side, bright overcast light, camera still",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "somber",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Miguel"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Miguel stands center frame, red truck visible behind him, his posture deflating.",
    "motion": "Miguel's right hand lowers the paper from shoulder height down to his thigh. His shoulders slump downward, his left arm drops to his side, and his head bows forward until he is staring at the ground.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Miguel",
        "line": "She told me to guard it with my life."
      }
    ],
    "sound": "Paper rustling softly, distant wind",
    "recipe": "locked-off",
    "endState": "Miguel stands with both arms hanging at his sides, paper in right hand, head bowed, looking at the ground.",
    "purpose": "Miguel deflates"
  },
  {
    "prompt": "Rosa pushes open the side door of the yellow truck and steps down onto the asphalt, her yellow uniform shirt bright against the truck, she takes three steps toward camera-left, moving into the center of the lot, her hands clasped together in front of her waist, she stops and looks camera-left toward Miguel who stands with bowed head, bright overcast light, camera tracks right alongside her movement",
    "durationSec": 4,
    "cameraPreset": "pan-left",
    "mood": "somber",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Rosa",
      "Miguel"
    ],
    "lens": "35mm",
    "blocking": "Rosa exits the yellow truck frame-right and walks toward the center of the lot, Miguel visible frame-left with bowed head, camera following her.",
    "motion": "Rosa pushes the truck door outward, steps down onto the asphalt, and walks three measured steps toward camera-left. She clasps her hands together at her waist and stops, turning her gaze camera-left. Camera pans right smoothly to keep her centered in frame.",
    "shotType": "wide",
    "cameraMotion": "pans right following Rosa",
    "viewpoint": "eye level",
    "sound": "Truck door creaking, footsteps on asphalt, fabric rustling",
    "recipe": "follow",
    "endState": "Rosa stands in the center of the lot, hands clasped at her waist, facing camera-left toward Miguel who stands with head bowed.",
    "purpose": "Rosa approaches Miguel"
  },
  {
    "prompt": "Wide shot of the parking lot with Miguel frame-left and Rosa frame-right, both standing in the center facing each other across ten feet of asphalt, the red truck behind Miguel and yellow truck behind Rosa, Miguel still holds the paper at his side, Rosa's hands remain clasped, neither moves, bright overcast light, camera still",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Miguel",
      "Rosa"
    ],
    "framing": "wide",
    "lens": "35mm",
    "blocking": "Miguel and Rosa face each other in the center, their respective trucks behind them, creating a standoff composition.",
    "motion": "No motion. Both characters hold their positions completely still, staring at each other.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Wind gusting across empty lot, distant car horn",
    "recipe": "locked-off",
    "endState": "Miguel and Rosa face each other motionless, ten feet apart, trucks behind them.",
    "purpose": "The standoff before the confession"
  },
  {
    "prompt": "Rosa in medium close shot, she lifts her right hand and places it over her heart, her left arm extends slightly to the side, she looks camera-left at Miguel offscreen, her mouth opens to speak, bright overcast light, camera still",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "somber",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Rosa"
    ],
    "lens": "50mm",
    "blocking": "Rosa stands in the lot, yellow truck visible behind her in soft focus, facing camera-left.",
    "motion": "Rosa's right hand rises from her waist and presses over her heart. Her left arm extends slightly out to the side, palm up. Her head tilts slightly as she looks camera-left.",
    "shotType": "medium-close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Rosa",
        "line": "I didn't steal it for the recipe, Miguel."
      }
    ],
    "sound": "Fabric rustling, earrings tinkling",
    "recipe": "locked-off",
    "endState": "Rosa stands with right hand over heart, left arm extended, looking camera-left at Miguel.",
    "purpose": "Rosa begins her confession"
  },
  {
    "prompt": "Miguel in medium shot, he lifts his head sharply upward, his eyes widen, the paper crumples slightly in his right hand as his fist tightens, his left hand rises to chest height, he stares camera-right at Rosa offscreen, bright overcast light, camera still",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Miguel"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Miguel stands in the lot, red truck behind him in soft focus, facing camera-right.",
    "motion": "Miguel's head snaps upward, his eyes widen, his right hand clenches causing the paper to wrinkle, and his left hand rises to chest height. His gaze fixes camera-right.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Paper crinkling sharply",
    "recipe": "locked-off",
    "endState": "Miguel stares camera-right, head up, right hand clenched around crumpled paper, left hand at chest height.",
    "purpose": "Miguel's shocked reaction to Rosa's confession"
  },
  {
    "prompt": "Rosa in close shot, only her face and shoulders visible, she turns her head from camera-left to look more directly camera-left at Miguel, her right hand still over her heart, her eyes lock on him, her mouth forms the words clearly, bright overcast light, camera still",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "somber",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Rosa",
      "Miguel"
    ],
    "framing": "close-up",
    "lens": "85mm",
    "blocking": "Rosa's face fills the frame, she delivers the twist while looking camera-left at Miguel.",
    "motion": "Rosa's head rotates slightly, intensifying her gaze camera-left toward Miguel. Her hand remains pressed over her heart.",
    "shotType": "close",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Rosa",
        "line": "I stole it because that was my abuela too."
      }
    ],
    "sound": "Wind dies down, eerie silence",
    "recipe": "locked-off",
    "endState": "Rosa faces camera-left, hand over heart, eyes locked camera-left on Miguel.",
    "purpose": "Rosa reveals the family secret"
  },
  {
    "prompt": "Miguel in medium shot, the crumpled paper falls from his right hand, tumbling through the air and landing on the asphalt, his arms go limp at his sides, his mouth drops open, he stares camera-right at Rosa offscreen, bright overcast light, camera still",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "ominous",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Miguel"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Miguel stands center frame, red truck behind him, dropping the paper.",
    "motion": "Miguel's right hand opens, the paper drops and flutters downward to the asphalt. His arms fall limp. His jaw drops open. His eyes remain fixed camera-right.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Paper fluttering and hitting asphalt with a soft slap",
    "recipe": "locked-off",
    "endState": "Miguel stands frozen with arms limp at sides, mouth open, paper on the ground at his feet, staring camera-right.",
    "purpose": "Miguel drops the evidence"
  },
  {
    "prompt": "Wide shot of the parking lot, Miguel frame-left and Rosa frame-right now both facing each other again, neither moving, the paper visible on the ground near Miguel's feet, the trucks looming behind them, bright overcast light, camera cranes up over four seconds revealing more of the empty lot stretching behind them",
    "durationSec": 4,
    "cameraPreset": "crane-up",
    "mood": "ominous",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [
      "Miguel",
      "Rosa"
    ],
    "framing": "wide",
    "lens": "24mm",
    "blocking": "Miguel and Rosa stand motionless in the center of the lot, surrounded by empty space.",
    "motion": "No character motion. Miguel and Rosa remain frozen facing each other. Camera cranes upward, revealing more of the empty parking lot, the chain-link fence, and the vast asphalt expanse around the two tiny figures.",
    "shotType": "wide",
    "cameraMotion": "crane up",
    "viewpoint": "rising from eye level to high angle",
    "sound": "Wind picks up, distant traffic grows louder, paper skittering across asphalt",
    "recipe": "rise-up",
    "endState": "Miguel and Rosa are small figures in the center of the frame, the parking lot stretching wide around them, shot from a high angle.",
    "purpose": "The absurd standoff in the mundane parking lot"
  },
  {
    "prompt": "Close shot of the crumpled paper on the grey asphalt, white against the dark surface, it sits completely still for two beats, then a gust of wind catches it and tumbles it across the frame from left to right, sending it skittering toward the yellow truck, bright overcast light, camera still",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "quiet",
    "lighting": "overcast",
    "cut": "hard",
    "references": [],
    "cast": [],
    "framing": "extreme-close-up",
    "lens": "85mm",
    "blocking": "The paper on the asphalt, center frame, tight shot.",
    "motion": "The paper sits motionless for two seconds. Then wind catches it, and it tumbles and skitters from frame-left toward frame-right, rolling over itself three times.",
    "shotType": "extreme-close",
    "cameraMotion": "static",
    "viewpoint": "low angle looking down at ground",
    "sound": "Wind gusting, paper scraping and tumbling on rough asphalt",
    "recipe": "locked-off",
    "endState": "The paper has tumbled out of frame to the right, leaving empty asphalt.",
    "purpose": "The recipe is lost, ending on the absurd final image"
  }
];

/**
 * A fifth plan of the same brief, exactly as it was saved after the coherence pass. Its scene puts the red truck frame-left
 * and the yellow truck frame-right; Marco steps down from the red one and Linda from the yellow. In shots 2 and 3 they face
 * away from each other, and from shot 4 on they have swapped sides with no shot showing a cross.
 */
export const SOAP_FIFTH_PEOPLE = [{"name": "Marco", "look": "40s, black hair slicked back, brown skin, muscular build, red apron over white t-shirt and jeans"}, {"name": "Linda", "look": "50s, bleached blonde hair in tight bun, pale skin, slim build, yellow apron over black tank top and jeans"}];

export const SOAP_FIFTH: PlannedShot[] = [
  {
    "prompt": "Red taco truck stands frame-left and yellow taco truck stands frame-right in sunny parking lot with white lines on grey asphalt, wide gap between them, bright midday sun casts short shadows under each truck, blue sky above, red truck door swings open",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [],
    "framing": "establishing",
    "lens": "24mm",
    "motion": "The red truck door on the frame-left truck swings open outward. The motion takes two seconds.",
    "shotType": "extreme-wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Distant traffic hum, birds chirping",
    "recipe": "locked-off",
    "purpose": "Establish the two rival trucks as Marco emerges"
  },
  {
    "prompt": "Marco in red apron steps down from red taco truck frame-left, landing on asphalt with both feet, turns to face camera-left toward yellow truck across parking lot, crosses arms over chest, yellow truck visible in background frame-right, bright sun lighting him evenly from above",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco"
    ],
    "framing": "medium",
    "lens": "35mm",
    "blocking": "Marco exits his truck and plants himself facing Linda's truck",
    "motion": "Marco steps down from the truck door with his right foot first, then left foot, both landing on asphalt. He pivots his torso to face camera-left toward the yellow truck. His arms lift and cross over his chest. The whole action takes three seconds.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Truck door creaking, shoes hitting pavement, distant traffic",
    "recipe": "locked-off",
    "endState": "Marco stands on asphalt facing camera-left with arms crossed, yellow truck behind him frame-right",
    "purpose": "Marco makes his entrance and takes his position"
  },
  {
    "prompt": "Wide shot shows Marco frame-left facing camera-left and Linda in yellow apron stepping down from yellow taco truck frame-right, she lands on asphalt, turns to face camera-right toward Marco, places both hands on hips, bright sun from above",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda",
      "Marco"
    ],
    "framing": "wide",
    "lens": "35mm",
    "blocking": "Linda exits her truck and strikes a confrontational pose while Marco watches",
    "motion": "Linda steps down from the yellow truck door with her left foot first, then right foot, both landing on asphalt. She pivots her torso to face camera-right toward Marco. Her hands lift and plant on her hips. The whole action takes three seconds.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Truck door slamming, shoes on pavement, distant traffic",
    "recipe": "locked-off",
    "endState": "Marco stands frame-left facing camera-left, Linda stands frame-right facing camera-right with hands on hips",
    "purpose": "Linda mirrors Marco's entrance, both now in standoff"
  },
  {
    "prompt": "Marco frame-right faces camera-left, Linda visible over his left shoulder in background, Marco uncrosses arms and points camera-left with right arm extended fully, finger aimed across parking lot, bright sun from above",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco",
      "Linda"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Marco points and accuses",
    "motion": "Marco's arms unfold from his chest. His right arm swings up and extends camera-left, finger pointing straight out. His left arm drops to his side. His action takes two seconds, then he holds the point.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "You stole my abuela's secret taco recipe!"
      }
    ],
    "sound": "Distant traffic, parking lot ambience",
    "recipe": "locked-off",
    "endState": "Marco stands with right arm extended camera-left pointing, left arm at side, Linda visible in background",
    "purpose": "Marco delivers the opening accusation"
  },
  {
    "prompt": "Linda frame-left faces camera-right, Marco visible over her right shoulder in background, Linda whips right hand up to chest, mouth opens wide, left hand remains on hip, bright sun from above",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "playful",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda",
      "Marco"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Linda reacts dramatically with Marco visible behind her",
    "motion": "Linda's right hand flies up from her hip to her chest, palm flat against her sternum. Her mouth drops open. Her left hand stays on her hip. The gasp motion takes one second, then she holds the pose.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Exaggerated gasp, distant traffic, parking lot ambience",
    "recipe": "locked-off",
    "endState": "Linda stands with right hand on chest, mouth open, left hand on hip, Marco in background",
    "purpose": "Linda reacts to the accusation"
  },
  {
    "prompt": "Linda frame-left faces camera-right, Marco visible in background frame-right, Linda drops right hand from chest down to side, tilts head back, raises both arms out to sides at shoulder height with palms up, bright sun from above",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "playful",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda",
      "Marco"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Linda makes grand denial gesture",
    "motion": "Linda's right hand drops from her chest to her side. Her head tilts back. Both arms lift out to her sides, rising to shoulder height with palms facing up. The whole gesture unfolds over three seconds.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Linda",
        "line": "How dare you accuse me of such treachery!"
      }
    ],
    "sound": "Distant traffic, parking lot ambience",
    "recipe": "locked-off",
    "endState": "Linda stands with head tilted back, arms extended at sides palms up, Marco visible in background",
    "purpose": "Linda denies with over-the-top theatricality"
  },
  {
    "prompt": "Marco frame-right faces camera-left, drops pointing arm, reaches into red apron pocket with right hand, pulls out folded piece of paper, holds it up at chest height with both hands gripping edges, bright sun from above",
    "durationSec": 5,
    "cameraPreset": "push-in",
    "mood": "tense",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco"
    ],
    "framing": "close-up",
    "lens": "50mm",
    "blocking": "Marco produces the recipe paper",
    "motion": "Marco's pointing arm drops to his side. His right hand moves to his apron pocket, fingers dipping inside. He pulls out a folded piece of white paper. Both hands grip the paper at its edges, holding it up at chest height. Camera pushes in as he reveals the paper. The whole action takes four seconds.",
    "shotType": "close",
    "cameraMotion": "push-in",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "Then explain this recipe I found in your truck!"
      }
    ],
    "sound": "Paper rustling, distant traffic",
    "endState": "Marco holds folded paper at chest height with both hands",
    "purpose": "Marco reveals the evidence, camera emphasizes the paper"
  },
  {
    "prompt": "Wide shot shows Linda frame-left and Marco frame-right holding paper, Linda drops arms from extended position to sides, takes two quick steps camera-right across asphalt toward Marco, stops, leans torso forward toward him, eyes wide, bright sun from above",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "tense",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda",
      "Marco"
    ],
    "framing": "wide",
    "lens": "50mm",
    "blocking": "Linda steps forward and both are now visible in standoff",
    "motion": "Linda's arms drop from their extended position to her sides. She takes two quick steps camera-right across the asphalt toward Marco. She stops and leans her torso forward. Her eyes widen. The whole action takes two and a half seconds.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Quick footsteps on asphalt, distant traffic",
    "recipe": "locked-off",
    "endState": "Linda stands leaning forward eyes wide two steps closer to Marco frame-right who holds paper",
    "purpose": "Linda reacts with shock and advances slightly"
  },
  {
    "prompt": "Linda frame-left in medium shot faces camera-right, Marco visible over her right shoulder in background, Linda straightens torso upright, raises right hand to forehead, left arm extends camera-right, bright sun from above",
    "durationSec": 9,
    "cameraPreset": "static",
    "mood": "playful",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda",
      "Marco"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Linda strikes dramatic confession pose with Marco watching",
    "motion": "Linda's torso straightens to upright. Her right hand lifts to her forehead, back of hand touching brow. Her left arm extends camera-right with palm open. The pose assembles over two seconds, then she holds it.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Linda",
        "line": "Alright! I confess! But I only did it because I loved your tacos more than I loved my own pride!"
      }
    ],
    "sound": "Distant traffic, parking lot ambience",
    "recipe": "locked-off",
    "endState": "Linda stands with right hand on forehead left arm extended camera-right, Marco in background",
    "purpose": "Linda delivers her confession with melodrama"
  },
  {
    "prompt": "Marco frame-right faces camera-left, Linda visible over his left shoulder in background, paper still in hands at chest, mouth falls open, hands lower paper down toward waist, bright sun from above",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "playful",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco",
      "Linda"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Marco reacts with Linda visible behind",
    "motion": "Marco's mouth drops open. His hands, still gripping the paper, lower from chest height down toward his waist. The lowering motion takes two seconds.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Paper rustling softly, distant traffic",
    "recipe": "locked-off",
    "endState": "Marco stands with mouth open, hands holding paper at waist level, Linda in background",
    "purpose": "Marco reacts to the confession"
  },
  {
    "prompt": "Marco frame-right faces camera-left, Linda visible in background frame-left, Marco closes mouth, drops paper from hands letting it fall to asphalt, raises right hand to his own chest, tilts head to side, bright sun from above",
    "durationSec": 6,
    "cameraPreset": null,
    "mood": "playful",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco",
      "Linda"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Marco drops the recipe and places hand on chest",
    "motion": "Marco's mouth closes. His fingers open and the paper drops from his hands. Camera pans down following the paper as it flutters to the asphalt, then pans back up to Marco. His right hand rises to his chest, palm flat over his heart. His head tilts to the side. The whole sequence takes four seconds.",
    "shotType": "medium",
    "cameraMotion": "pan-down",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "Linda, that recipe was never my abuela's. I bought it from a food blog!"
      }
    ],
    "sound": "Paper fluttering to ground, distant traffic",
    "endState": "Marco stands with hand on chest head tilted, paper on ground, Linda in background",
    "purpose": "Marco reveals the recipe meant nothing, camera follows paper"
  },
  {
    "prompt": "Linda frame-left faces camera-right, Marco visible over her right shoulder in background, right hand drops from forehead, left arm drops from extended position, both arms fall to sides, head tilts back, mouth opens wide, bright sun from above",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "playful",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda",
      "Marco"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Linda reacts with Marco visible behind",
    "motion": "Linda's right hand drops from her forehead. Her left arm drops from its extended position. Both arms fall to her sides. Her head tilts back. Her mouth opens wide. The whole reaction takes two seconds.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Linda",
        "line": "No!"
      }
    ],
    "sound": "Exaggerated gasp, distant traffic",
    "recipe": "locked-off",
    "endState": "Linda stands with arms at sides head tilted back mouth open wide, Marco in background",
    "purpose": "Linda reacts to Marco's shocking revelation"
  },
  {
    "prompt": "Wide shot shows Marco frame-right and Linda frame-left standing in parking lot between their trucks, both turn their backs to each other simultaneously, Marco turns camera-left, Linda turns camera-right, both cross arms over chests, bright sun from above casts their shadows on asphalt",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "playful",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco",
      "Linda"
    ],
    "framing": "wide",
    "lens": "35mm",
    "blocking": "Synchronized dramatic back-turning",
    "motion": "Marco and Linda both pivot on their feet. Marco turns his body camera-left. Linda turns her body camera-right. They turn their backs to each other. Both lift their arms and cross them over their chests. The synchronized action takes three seconds.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Two sets of shoes scuffing asphalt, distant traffic",
    "recipe": "locked-off",
    "endState": "Marco and Linda stand back to back, arms crossed, facing away from each other",
    "purpose": "Both rivals turn away in synchronized dramatic fashion"
  },
  {
    "prompt": "Linda frame-left seen from behind, back to camera, Marco visible facing camera in background frame-right, Linda uncrosses arms, spins on her feet turning clockwise to face camera-right again toward Marco, takes one step camera-right, extends right arm out camera-right with palm open, bright sun from above",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "playful",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda",
      "Marco"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Linda turns back to face Marco",
    "motion": "Linda's arms uncross. She pivots clockwise on her feet, spinning to face camera-right. She takes one step camera-right. Her right arm extends out camera-right with palm open. The whole motion takes three seconds.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Linda",
        "line": "Wait! There's something else you should know!"
      }
    ],
    "sound": "Shoes turning on asphalt, distant traffic",
    "recipe": "locked-off",
    "endState": "Linda faces camera-right with right arm extended, palm open",
    "purpose": "Linda breaks the standoff with another revelation"
  },
  {
    "prompt": "Marco frame-right seen from behind, back to camera, Linda visible facing camera in background frame-left, Marco uncrosses arms, spins on his feet turning counterclockwise to face camera-left again toward Linda, leans torso forward, bright sun from above",
    "durationSec": 3,
    "cameraPreset": "static",
    "mood": "playful",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco",
      "Linda"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Marco spins back to face Linda",
    "motion": "Marco's arms uncross. He pivots counterclockwise on his feet, spinning to face camera-left. His torso leans forward. The whole motion takes two and a half seconds.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Shoes turning on asphalt, distant traffic",
    "recipe": "locked-off",
    "endState": "Marco faces camera-left with torso leaning forward",
    "purpose": "Marco turns to hear Linda's revelation"
  },
  {
    "prompt": "Linda frame-left faces camera-right, Marco visible over her right shoulder in background, Linda lowers extended right arm, places both hands on her cheeks, steps one more step camera-right, bright sun from above",
    "durationSec": 5,
    "cameraPreset": "static",
    "mood": "playful",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Linda",
      "Marco"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Linda reveals the final secret with Marco watching",
    "motion": "Linda's right arm lowers from extended position. Both her hands rise to her cheeks, palms against face. She takes one step camera-right. The motion takes three seconds.",
    "shotType": "medium",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Linda",
        "line": "Your abuela and I were the same person all along!"
      }
    ],
    "sound": "Footstep on asphalt, distant traffic",
    "recipe": "locked-off",
    "endState": "Linda stands with both hands on cheeks one step closer to Marco visible in background",
    "purpose": "Linda delivers the biggest confession"
  },
  {
    "prompt": "Marco frame-right faces camera-left, Linda visible over his left shoulder in background, eyes go wide, mouth falls open, both hands fly up to sides of his head fingers spread wide, bright sun from above",
    "durationSec": 3,
    "cameraPreset": null,
    "mood": "playful",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco",
      "Linda"
    ],
    "framing": "medium",
    "lens": "50mm",
    "blocking": "Marco reacts with ultimate surprise, Linda visible behind",
    "motion": "Marco's eyes widen. His mouth drops open. Both hands fly up to the sides of his head, palms near his temples, fingers spread wide. Camera dollies right circling slightly around him. The reaction takes one and a half seconds, then he holds it as camera completes its move.",
    "shotType": "medium",
    "cameraMotion": "dolly-right",
    "viewpoint": "eye level",
    "dialogue": [
      {
        "who": "Marco",
        "line": "What?!"
      }
    ],
    "sound": "Sharp gasp, distant traffic",
    "endState": "Marco stands with hands at head mouth open eyes wide, Linda in background, camera now slightly to his right",
    "purpose": "Marco reacts to the absurd twist, camera circles emphasizes shock"
  },
  {
    "prompt": "Wide shot of parking lot, red taco truck frame-left, yellow taco truck frame-right, Marco and Linda stand in center between trucks facing each other, both drop arms to sides simultaneously, both tilt heads back, both look up at sky together, white parking lines visible on grey asphalt, bright midday sun from above, blue sky",
    "durationSec": 4,
    "cameraPreset": "static",
    "mood": "playful",
    "lighting": "hard",
    "cut": "hard",
    "references": [],
    "cast": [
      "Marco",
      "Linda"
    ],
    "framing": "wide",
    "lens": "35mm",
    "blocking": "Both characters strike final pose together",
    "motion": "Marco and Linda both drop their arms to their sides at the same moment. Both tilt their heads back. Both look up at the blue sky. The synchronized action takes two seconds, then they hold the pose.",
    "shotType": "wide",
    "cameraMotion": "static",
    "viewpoint": "eye level",
    "sound": "Distant traffic hum, birds chirping, parking lot ambience",
    "recipe": "locked-off",
    "endState": "Marco and Linda stand in parking lot between trucks, both looking up at sky",
    "purpose": "Final synchronized reaction beat"
  }
];

/** The shared scene each of the later plans came back with: its props line is the fixed layout. */
export const SOAP_SCENES = {
  "after": {
    "setting": "asphalt parking lot, mid-afternoon",
    "props": "red taco truck frame-left, yellow taco truck frame-right, white folding table between them with a single recipe card on top"
  },
  "third": {
    "setting": "Asphalt parking lot with two food trucks parked facing each other",
    "props": "Red taco truck frame-left, blue taco truck frame-right, folding table with recipe box between trucks"
  },
  "fourth": {
    "setting": "Empty parking lot in late afternoon",
    "props": "Red taco truck frame-left, yellow taco truck frame-right, cracked asphalt beneath, chain-link fence behind"
  },
  "fifth": {
    "setting": "Sunny parking lot with asphalt ground",
    "props": "Red taco truck frame-left, yellow taco truck frame-right, white parking lines on asphalt"
  }
};
