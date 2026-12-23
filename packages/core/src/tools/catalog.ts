import type { Deployment, DeploymentTool, ToolState } from "../deployment.js";
import { WORKS, workById, type Work } from "./works.js";

export const TOOL_STATUSES = ["ready", "on-fake", "coming"] as const;
export type ToolStatus = (typeof TOOL_STATUSES)[number];

export const CATALOG_KINDS = ["tool", "feature"] as const;
export type CatalogKind = (typeof CATALOG_KINDS)[number];

export type CatalogBase = {
  id: string;
  name: string;
  what: string;
  goodFor: string;
  owner: string;
  href: string;
  how: readonly [string, string, string];
  /** Works that show the entry off, by id (`works.ts`); the first is its hero. */
  examples: readonly string[];
  guide: string;
  status: ToolStatus;
  arrives?: string;
  /** The tool this entry is part of, when a deployment may leave that tool out (`deployment.ts`). */
  deploymentTool?: DeploymentTool;
};

export type ToolEntry = CatalogBase & {
  kind: "tool";
  features: readonly string[];
};

export type FeatureEntry = CatalogBase & {
  kind: "feature";
  usedIn: readonly string[];
};

export type CatalogEntry = ToolEntry | FeatureEntry;

/** Route-owning flows. The catalog test fails if one is missing or shared. */
export const FLOW_OWNERS = [
  "generate.video",
  "generate.still",
  "generate.style",
  "generate.cameras",
  "generate.blocking",
  "library.references",
  "library.avatars",
  "images.view",
  "planner",
  "planner.chain",
  "planner.stitch",
  "projects",
  "qa",
  "reshoot",
  "library.tags",
  "library.preview",
  "library.generated",
  "editor",
  "editor.trim",
  "editor.sequence",
  "editor.markup",
  "editor.compare",
  "recast",
  "recast.transfer",
  "recast.swap",
  "recast.restyle",
  "recast.motion",
  "usage.rates",
  "editor.finish",
  "generate.model",
  "router",
  "generate.look",
  "images.pick",
  "library.audio",
  "extensions",
  "harness.memory",
  "harness.compile",
  "editor.generative",
] as const;

export const CATALOG: readonly CatalogEntry[] = [
  {
    kind: "tool",
    id: "video",
    name: "Video",
    what: "Turn a written shot, plus optional photos of your character, into a short clip.",
    goodFor: "A single beat, a product turn, or a first look at a scene.",
    owner: "generate.video",
    href: "/generate",
    how: ["Write the shot.", "Pick Look and Motion.", "Review the model notice and cost, then Let it rip."],
    examples: ["the-leap", "off-the-lighthouse", "clockwork-gallop", "rooftops-above-the-flood"],
    guide: "generate",
    status: "on-fake",
    features: ["preview", "generated-media", "cameras", "blocked-shot", "style", "references", "projects", "qa", "reshoot", "auto-tags", "rates", "model-choice", "auto-routing", "look-presets", "extensions", "project-memory", "whats-sent"],
  },
  {
    kind: "tool",
    id: "image",
    name: "Image",
    what: "Turn a written look, plus optional photos, into a still you can reuse.",
    goodFor: "A keyframe, a character sheet, or a first or last frame.",
    owner: "generate.still",
    href: "/generate?output=still",
    how: ["Set Output to Still.", "Choose Image task on Look.", "Let it rip."],
    examples: ["rooftops-above-the-flood", "one-match", "bottled-storm"],
    guide: "generate#still",
    status: "on-fake",
    features: ["preview", "generated-media", "style", "references", "view", "projects", "auto-tags", "rates", "model-choice", "pick-better", "extensions", "project-memory", "whats-sent"],
  },
  {
    kind: "tool",
    id: "avatars",
    name: "Avatars",
    what: "Build a locked character from a photo and a style, then reuse the baked sheet.",
    goodFor: "A lead you reuse, a face that must stay the same, or a product figure.",
    owner: "library.avatars",
    href: "/library/avatars",
    how: ["Add a face photo and pick a style.", "Set body and features.", "Create, then pick it in References."],
    examples: ["wren", "elena", "over-the-shoulder", "unboxing-a-storm"],
    guide: "library#avatars",
    status: "on-fake",
    features: ["preview", "generated-media", "references", "projects", "rates"],
  },
  {
    kind: "tool",
    id: "planner",
    deploymentTool: "planner",
    name: "Planner",
    what: "Turn an idea or a script into a whole film, planned shot by shot and joined into one cut.",
    goodFor: "A scripted short, an ad set, or a talking-head sequence.",
    owner: "planner",
    href: "/planner",
    how: ["Type an idea or paste a script, add your cast, then plan it. Or add the shots yourself.", "Look over each shot on Board, change what you like, and make its picture.", "Let it rip. The clips join into one cut you can watch, then make in HD."],
    examples: ["the-last-strand", "off-the-lighthouse", "the-empty-jar", "the-patient-heron"],
    guide: "planner",
    status: "on-fake",
    features: ["formats", "chaining", "voice-track", "stitch", "preview", "generated-media", "cameras", "blocked-shot", "style", "references", "projects", "qa", "rates", "model-choice", "auto-routing", "project-memory"],
  },
  {
    kind: "tool",
    id: "editor",
    name: "Editor",
    what: "Edit clips and photos into a film, then fix, extend, reframe, voice or sound any shot with AI, right on the timeline.",
    goodFor: "Rescuing a take without a reshoot, giving a scene its voice and sound, or finishing a cut ready to post.",
    owner: "editor",
    href: "/editor",
    how: ["Bring in your clips or your project's takes, and put them in order.", "Select a shot and open ✦ to fix, extend, reframe, voice or sound it.", "Turn on Finish so every shot matches, then export."],
    examples: ["the-landing", "water-train", "the-leap"],
    guide: "editor",
    status: "on-fake",
    features: ["preview", "generated-media", "sequence-edit", "blocked-shot", "trim", "mark-up", "compare", "qa", "reshoot", "rates", "finish", "audio-assets", "generative-edits"],
  },
  {
    kind: "tool",
    id: "recast",
    name: "Recast",
    what: "Keep the motion from a source clip and swap who or what appears in it.",
    goodFor: "A talking-head swap, a walk-cycle recast, or a restyle of the same move.",
    owner: "recast",
    href: "/recast",
    how: ["Add a source clip and choose the mode.", "Attach the cast or look and describe any changes in Prompt.", "Let it rip."],
    examples: ["the-leap-recast", "augustin", "wren"],
    guide: "recast",
    status: "on-fake",
    features: ["preview", "generated-media", "transfer", "swap", "restyle", "motion-guide", "qa", "reshoot", "rates"],
  },
  {
    kind: "feature", id: "preview", name: "Preview",
    what: "Open a still or video in a full-screen media view.",
    goodFor: "Checking image detail or watching a finished clip without the surrounding controls.",
    owner: "library.preview", href: "/library/generated",
    how: ["Choose a reference or generated result.", "Open Preview.", "Close the view or press Escape."],
    examples: ["rooftops-above-the-flood", "the-leap", "water-train"], guide: "library#preview", status: "ready",
    usedIn: ["video", "image", "avatars", "planner", "editor", "recast"],
  },
  {
    kind: "feature", id: "generated-media", name: "Generated media",
    what: "Keep generated images, clips, and exports together with names you choose.",
    goodFor: "Finding finished media by name, tag, or media type.",
    owner: "library.generated", href: "/library/generated",
    how: ["Open Assets.", "Search, or filter to Video or Stills.", "Preview, rename, download, or delete the result. Add a clip to the current project and open it in Editor."],
    examples: ["rooftops-above-the-flood", "the-leap", "water-train"], guide: "library#generated", status: "ready",
    usedIn: ["video", "image", "avatars", "planner", "editor", "recast"],
  },
  {
    kind: "feature",
    id: "style",
    name: "Style packs",
    what: "Pick a named look, such as cel or clay, so the still and the clip share one style.",
    goodFor: "A comic pass, a clay look, or matching a still to a clip.",
    owner: "generate.style",
    href: "/generate?section=look",
    how: ["Choose Video or Still and write a prompt on Shot.", "Optionally add a pack on Look with pictures or text. Avatars keep their saved look.", "Let it rip once the inputs are ready."],
    examples: ["off-the-lighthouse", "the-empty-jar", "the-patient-heron", "ink-and-gold"],
    guide: "styles",
    status: "on-fake",
    usedIn: ["video", "image", "planner"],
  },
  {
    kind: "feature",
    id: "references",
    name: "References",
    what: "Attach photos of a character, a place, or a product so the model has something to match.",
    goodFor: "A face, a location, or a product you need to keep consistent.",
    owner: "library.references",
    href: "/generate?section=look",
    how: ["Add a name and images.", "Open Create.", "Attach on Look."],
    examples: ["unboxing-a-storm", "bottled-storm", "wren"],
    guide: "library",
    status: "on-fake",
    usedIn: ["video", "image", "avatars", "planner"],
  },
  {
    kind: "feature",
    id: "view",
    name: "Make a view",
    what: "Change a still with attached photos at a chosen angle, without starting a new character.",
    goodFor: "A three-quarter turn, an eye-level still, or a new pose of the same person.",
    owner: "images.view",
    href: "/generate?output=still&section=look&use=edit",
    how: ["Open a still on Look.", "Set Image task to Edit with references.", "Let it rip."],
    examples: ["over-the-shoulder", "wren", "rooftops-above-the-flood"],
    guide: "library#packs",
    status: "on-fake",
    usedIn: ["image"],
  },
  {
    kind: "feature",
    id: "cameras",
    name: "Cameras",
    what: "Pick how the camera moves, such as a slow push-in or an orbit, so the clip feels shot on purpose.",
    goodFor: "A slow push-in, an orbit around a product, or a handheld walk.",
    owner: "generate.cameras",
    href: "/generate?section=motion",
    how: ["Open Motion.", "Tap a chip.", "The phrase follows the prompt."],
    examples: ["clockwork-gallop", "the-leap", "rooftops-above-the-flood"],
    guide: "cameras",
    status: "on-fake",
    usedIn: ["video", "planner"],
  },
  {
    kind: "feature",
    id: "blocked-shot",
    deploymentTool: "blocking",
    name: "Blocked shot",
    what: "Build a 3D layout of stand-ins and a camera so the clip follows your exact move, positions and timing.",
    goodFor: "Two people crossing paths, a product orbit, or a camera move words alone cannot hold.",
    owner: "generate.blocking",
    href: "/generate",
    how: ["Open Blocking on Create, a Planner shot or the Editor.", "Let Riff draft the layout, or place it yourself.", "Review it in 3D, then Let it rip."],
    examples: ["clockwork-gallop", "the-leap", "unburning"],
    guide: "blocked-shot",
    status: "on-fake",
    usedIn: ["video", "planner", "editor"],
  },
  {
    kind: "feature",
    id: "formats",
    deploymentTool: "planner",
    name: "Formats",
    what: "Pick a UGC ad, influencer clip, explainer, music video, product demo or short story, bring a photo to life, turn photos into a film, or cut and mix your clips and photos.",
    goodFor: "An ad that keeps the product exactly as pictured, a presenter who looks the same in every shot, a video cut to a track, or your own photo set in motion.",
    owner: "planner.formats",
    href: "/planner",
    how: ["Choose a format in Plan options, or bring photos and clips on Home and pick from the formats that fit them.", "Plan the shots. Each person it invents joins the cast with one look line.", "Make pictures. Each person gets one picture first, so every shot uses the same face and clothes."],
    examples: ["the-empty-jar", "off-the-lighthouse", "the-patient-heron"],
    guide: "planner#formats",
    status: "on-fake",
    usedIn: ["planner"],
  },
  {
    kind: "feature",
    id: "voice-track",
    deploymentTool: "planner",
    name: "Voice track and mix",
    what: "Make each spoken line into a voice, lay it on the cut with music under it, and lip sync the HD clips.",
    goodFor: "Talking to camera, narration over an explainer, or music that goes quiet while someone speaks.",
    owner: "planner.voice",
    href: "/planner?view=watch",
    how: ["Write lines in quotes, or let a format plan them. Each person keeps one voice.", "After the draft clips, Make voices, then Join the cut: voices on top, music lowered under them.", "After Make it HD, Lip sync matches each talking shot's mouth to its line."],
    examples: ["the-empty-jar"],
    guide: "planner#voice",
    status: "on-fake",
    usedIn: ["planner"],
  },
  {
    kind: "feature",
    id: "chaining",
    deploymentTool: "planner",
    name: "Chaining",
    what: "Start the next shot from the last frame of the last one, unless you mark a hard cut.",
    goodFor: "A continue move, a hard cut to a new beat, or keeping a face across shots.",
    owner: "planner.chain",
    href: "/planner?step=storyboard",
    how: ["Give each hard cut its picture.", "Leave a shot as continue to start it from the end of the one before.", "Render in order; a join that jumps is listed."],
    examples: ["off-the-lighthouse", "the-last-strand"],
    guide: "planner#render",
    status: "on-fake",
    usedIn: ["planner"],
  },
  {
    kind: "feature",
    id: "stitch",
    deploymentTool: "planner",
    name: "Stitch",
    what: "Join finished draft clips into one cut, and keep the original sound on each shot.",
    goodFor: "A draft cut, mixed silent and sounding clips, or one HD pass for the project.",
    owner: "planner.stitch",
    href: "/planner?step=render",
    how: ["Generate the reviewed draft videos.", "Join draft clips.", "Review HD generation and let it rip."],
    examples: ["the-last-strand", "off-the-lighthouse"],
    guide: "planner#render",
    status: "on-fake",
    usedIn: ["planner"],
  },
  {
    kind: "feature",
    id: "projects",
    name: "Projects",
    what: "Keep the stills, clips, and characters together so later shots can reuse them.",
    goodFor: "Saved references, locked avatars, and clips you want to open again.",
    owner: "projects",
    href: "/library",
    how: ["Open Assets.", "Keep references and avatars.", "Reuse them in Create."],
    examples: ["platform-of-water", "unboxing-a-storm", "the-leap"],
    guide: "library",
    status: "on-fake",
    usedIn: ["video", "image", "avatars", "planner"],
  },
  {
    kind: "feature",
    id: "qa",
    name: "QA",
    what: "Score every draft against your photos and what the shot asked for. Free checks flag dead time, blank frames and missed cuts.",
    goodFor: "A face that drifted, a take that freezes at the end, or a shot that needs another pass.",
    owner: "qa",
    href: "/generate?section=review",
    how: ["A draft finishes.", "Scores show on Review.", "Reshoot stops at the cap."],
    examples: ["the-storm-wakes", "storm-on-the-beach", "water-train"],
    guide: "quality#qa",
    status: "on-fake",
    usedIn: ["video", "planner", "editor", "recast"],
  },
  {
    kind: "feature",
    id: "reshoot",
    name: "Reshoot",
    what: "Run the same shot again with the stored photos, even when the last take already passed.",
    goodFor: "A second take, a camera change, or a prompt tweak on the same refs.",
    owner: "reshoot",
    href: "/generate?section=review",
    how: ["Open Review.", "Tap Reshoot, or press R.", "The new take keeps the same photos."],
    examples: ["storm-on-the-beach", "the-storm-wakes", "water-train"],
    guide: "quality#reshoot",
    status: "on-fake",
    usedIn: ["video", "editor", "recast"],
  },
  {
    kind: "feature",
    id: "auto-tags",
    name: "Auto-tags",
    what: "Tag a still or a clip with short labels so you can find it later.",
    goodFor: "A rainy scene, a product still, or finding clips by label.",
    owner: "library.tags",
    href: "/library",
    how: ["A still or clip lands.", "Labels appear as quiet chips.", "Search Assets by a tag."],
    examples: ["the-storm-wakes", "rooftops-above-the-flood", "platform-of-water"],
    guide: "quality#tags",
    status: "on-fake",
    usedIn: ["image", "video"],
  },
  {
    kind: "feature", id: "sequence-edit", name: "Sequence edit",
    what: "Edit clips in a saved sequence while keeping their source media intact.",
    goodFor: "Building a cut from imported clips or generated takes.",
    owner: "editor.sequence", href: "/editor",
    how: ["Import clips or add them from Project media.", "Split, duplicate, remove, reorder and trim with Undo and Redo.", "Review the saved sequence, then Export."],
    examples: ["water-train", "the-leap", "the-storm-wakes"], guide: "editor#sequence", status: "on-fake", usedIn: ["editor"],
  },
  {
    kind: "feature",
    id: "trim",
    name: "Trim",
    what: "Trim a clip to In and Out points, then save the range to Library.",
    goodFor: "A shorter beat, a leftover head, or a clip Match this motion can pick.",
    owner: "editor.trim",
    href: "/editor",
    how: ["Select a clip in the timeline.", "Drag its edges or enter exact In and Out milliseconds.", "Open Clip controls and save the trimmed clip to Assets."],
    examples: ["the-leap", "water-train", "salt-rider"],
    guide: "editor#trim",
    status: "on-fake",
    usedIn: ["editor"],
  },
  {
    kind: "feature",
    id: "mark-up",
    name: "Mark-up",
    what: "Mark a frame with arrows and notes, then Reshoot from that overlay.",
    goodFor: "A pose note, a missed look, or a camera beat you want again.",
    owner: "editor.markup",
    href: "/editor",
    how: ["Tap Mark up.", "Add an arrow or a note.", "Reshoot uses this mark-up."],
    examples: ["rooftops-above-the-flood", "storm-on-the-beach", "water-train"],
    guide: "editor#markup",
    status: "on-fake",
    usedIn: ["editor"],
  },
  {
    kind: "feature",
    id: "compare",
    name: "Compare",
    what: "Compare two or more takes side by side, then pick the keeper.",
    goodFor: "Planner variants, a second take, or choosing which clip stays.",
    owner: "editor.compare",
    href: "/editor?review=side",
    how: ["Shoot two takes.", "Tap Compare.", "Pick the take that stays."],
    examples: ["the-storm-wakes", "water-train", "storm-on-the-beach"],
    guide: "editor#compare",
    status: "on-fake",
    usedIn: ["editor"],
  },
  {
    kind: "feature",
    id: "rates",
    name: "Pricing",
    what: "Open a listed rate on every spend button before you run.",
    goodFor: "A draft clip, a still, a recast, or Make it HD.",
    owner: "usage.rates",
    href: "/usage",
    how: ["Watch the listed rate on Let it rip.", "Turn automatic retries on to raise the cap.", "Read Spent in the header after a run."],
    examples: ["platform-of-water", "the-leap", "rooftops-above-the-flood", "water-train"],
    guide: "pricing",
    status: "on-fake",
    usedIn: ["video", "image", "avatars", "planner", "editor", "recast"],
  },
  {
    kind: "feature",
    id: "finish",
    name: "Finish",
    what: "Turn on loudness, colour match, grade and grain once at export, with a plain note if a step is dropped.",
    goodFor: "Clips from different models that need to sit together.",
    owner: "editor.finish",
    href: "/editor",
    how: ["Open the Finish control in Editor.", "Pick Natural, or turn single steps on.", "Export; a step that would hurt the picture is dropped."],
    examples: ["water-train", "the-storm-wakes", "the-leap"],
    guide: "editor#play",
    status: "on-fake",
    usedIn: ["editor"],
  },
  {
    kind: "feature",
    id: "model-choice",
    name: "Model and Quality",
    what: "Pick a model or a Low, Medium or High tier for one job without changing Settings.",
    goodFor: "A trial on another model, or a cheaper draft for one shot.",
    owner: "generate.model",
    href: "/generate",
    how: ["Open the prompt step on Create.", "Pick a Model or a Quality tier.", "The price follows the pick; Let it rip."],
    examples: ["the-leap", "rooftops-above-the-flood", "clockwork-gallop"],
    guide: "quality#qa",
    status: "on-fake",
    usedIn: ["video", "image", "planner"],
  },
  {
    kind: "feature",
    id: "auto-routing",
    name: "Choose models for me",
    what: "Start a draft and let Riff pick the model from start frames, faces and a listed price.",
    goodFor: "Planner shots that mix continue cuts, faces and plain shots.",
    owner: "router",
    href: "/settings/models",
    how: ["Turn on Choose models for me in Settings, Models.", "Create or plan as usual.", "The card says which model was picked, or why not."],
    examples: ["the-leap", "unburning", "rooftops-above-the-flood"],
    guide: "quality#qa",
    status: "on-fake",
    usedIn: ["video", "planner"],
  },
  {
    kind: "feature",
    id: "look-presets",
    name: "Look",
    what: "Pick lens, light and texture words, such as Natural film, to add after the camera move.",
    goodFor: "A realistic feel without writing lens terms.",
    owner: "generate.look",
    href: "/generate?section=motion",
    how: ["Open Motion on a video.", "Pick a Look.", "A reshoot and Make it HD keep it."],
    examples: ["clockwork-gallop", "ink-and-gold", "one-match"],
    guide: "quality#qa",
    status: "on-fake",
    usedIn: ["video"],
  },
  {
    kind: "feature",
    id: "pick-better",
    name: "Make two and pick the better",
    what: "Make two stills from one prompt and keep the one a vision check says matches best.",
    goodFor: "A still where one try is often off.",
    owner: "images.pick",
    href: "/generate?section=look",
    how: ["Open Look on a still.", "Turn on Make two and pick the better.", "The pick comes first; See the other keeps the second."],
    examples: ["rooftops-above-the-flood", "the-storm-wakes", "over-the-shoulder"],
    guide: "quality#qa",
    status: "on-fake",
    usedIn: ["image"],
  },
  {
    kind: "feature",
    id: "audio-assets",
    name: "Audio",
    what: "Keep MP3, WAV or M4A sounds in Assets, then use them on the Editor sound track.",
    goodFor: "A voice-over, a beat or a sound bed for an edit.",
    owner: "library.audio",
    href: "/library/audio",
    how: ["Open Assets, then Audio.", "Add a sound; play, rename or delete it.", "Add it on the Editor sound track."],
    examples: ["water-train", "the-leap", "unboxing-a-storm"],
    guide: "library#preview",
    status: "on-fake",
    usedIn: ["editor"],
  },
  {
    kind: "feature",
    id: "extensions",
    deploymentTool: "extensions",
    name: "Extensions",
    what: "Run a tool from another app over MCP, see its price first, and keep the picture, sound or clip it makes.",
    goodFor: "A voice, a poster or a clip from a tool you already use.",
    owner: "extensions",
    href: "/settings/extensions",
    how: ["List a tool in extensions.json.", "Open Settings, then Extensions, and fill its inputs.", "Check the price, then Let it rip."],
    examples: ["the-leap", "water-train", "unboxing-a-storm"],
    guide: "editor#play",
    status: "on-fake",
    usedIn: ["video", "image"],
  },
  {
    kind: "feature",
    id: "project-memory",
    name: "Project memory",
    what: "Keep the cast, look and world rules once for the project, so every tool uses the same people and the same rules.",
    goodFor: "The same person looking the same across Create, Planner and the Editor.",
    owner: "harness.memory",
    href: "/generate",
    how: ["Open the project pane with the bracket key.", "Add a person from Assets, then pin them.", "Make a clip and see them kept the same."],
    examples: ["platform-of-water", "unboxing-a-storm", "unburning"],
    guide: "memory#project",
    status: "on-fake",
    usedIn: ["video", "image", "planner"],
  },
  {
    kind: "feature",
    id: "whats-sent",
    name: "What's sent",
    what: "Open Sent to read your words beside what Riff added for the model, and send them as written if you prefer.",
    goodFor: "Knowing why a take looks the way it does, and trying the same words with no additions.",
    owner: "harness.compile",
    href: "/generate",
    how: ["Write your prompt as usual.", "Open Sent to see what was added and why.", "Turn on Send my words as written to skip the additions."],
    examples: ["unboxing-a-storm", "clockwork-gallop", "ink-and-gold", "the-leap"],
    guide: "memory#sent",
    status: "on-fake",
    usedIn: ["video", "image"],
  },
  {
    kind: "feature",
    id: "generative-edits",
    name: "Generative edits",
    what: "Open the ✦ menu on a clip to fix an area, extend, bridge, reframe, add sound, speak or sharpen it.",
    goodFor: "A small fix, a few more seconds, or a voiceover without leaving the timeline.",
    owner: "editor.generative",
    href: "/editor",
    how: ["Select a clip on the timeline.", "Open the ✦ menu and choose an edit.", "Check the price, then Let it rip."],
    examples: ["the-landing", "water-train", "the-leap"],
    guide: "editor#generative",
    status: "on-fake",
    usedIn: ["editor"],
  },
  {
    kind: "feature",
    id: "transfer",
    name: "Transfer",
    what: "Keep the motion, camera, and timing, then rebuild mapped subjects from stills or an avatar.",
    goodFor: "A talking-head swap, a dance recast, or a walk cycle with a new lead.",
    owner: "recast.transfer",
    href: "/recast",
    how: ["Add a source clip.", "Attach the new cast.", "Review the model notice and cost, then Let it rip."],
    examples: ["the-leap-recast", "augustin", "wren"],
    guide: "recast#transfer",
    status: "on-fake",
    usedIn: ["recast"],
  },
  {
    kind: "feature",
    id: "swap",
    deploymentTool: "recast-guided",
    name: "Swap",
    what: "Change one character, outfit, or product in a source clip while the rest stays.",
    goodFor: "A face swap, a wardrobe change, or a product drop-in.",
    owner: "recast.swap",
    href: "/recast",
    how: ["Pick Swap.", "Choose who to replace.", "Let it rip."],
    examples: ["augustin", "wren", "rooftops-above-the-flood"],
    guide: "recast#swap",
    status: "on-fake",
    usedIn: ["recast"],
  },
  {
    kind: "feature",
    id: "restyle",
    deploymentTool: "recast-guided",
    name: "Restyle",
    what: "Change the look of a source clip while the motion stays the same.",
    goodFor: "A night pass, a comic look, or matching a clip to a pack.",
    owner: "recast.restyle",
    href: "/recast",
    how: ["Pick Restyle.", "Attach the look.", "Let it rip."],
    examples: ["augustin", "ink-and-gold", "the-leap"],
    guide: "recast#restyle",
    status: "on-fake",
    usedIn: ["recast"],
  },
  {
    kind: "feature",
    id: "motion-guide",
    deploymentTool: "recast-guided",
    name: "Motion guide",
    what: "Pick Fast, Advanced, or Advanced + face so Recast follows a prepared guide, not the raw source.",
    goodFor: "A talking head, a dance, or a close-up with lip sync.",
    owner: "recast.motion",
    href: "/recast",
    how: ["Add a source clip.", "Keep or override Suggested.", "Let it rip."],
    examples: ["the-leap-recast", "augustin", "the-leap"],
    guide: "recast#motion",
    status: "on-fake",
    usedIn: ["recast"],
  },
];

export const TOOLS: readonly ToolEntry[] = CATALOG.filter((row): row is ToolEntry => row.kind === "tool");
export const FEATURES: readonly FeatureEntry[] = CATALOG.filter((row): row is FeatureEntry => row.kind === "feature");

/** Whether an entry is part of this deployment or left out of it. */
export function catalogState(row: CatalogEntry, deployment: Deployment): ToolState {
  return row.deploymentTool ? deployment.tools[row.deploymentTool] : "on";
}

export function catalogShown(row: CatalogEntry, deployment: Deployment): boolean {
  return catalogState(row, deployment) !== "hidden";
}

const OPENING_VERB = /^(Turn|Pick|Attach|Change|Start|Join|Keep|Score|Run|Build|Play|Edit|Tag|Open|Write|Make|Reuse|Trim|Mark|Compare)\b/;

export function oneLinerOk(text: string): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length >= 8 && OPENING_VERB.test(text.trim());
}

export function usedInLabel(ids: readonly string[]): string {
  const names = ids.map((id) => toolById(id)?.name ?? id);
  if (names.length === 0) return "";
  if (names.length === 1) return `Used in ${names[0]}`;
  if (names.length === 2) return `Used in ${names[0]}, ${names[1]}`;
  const last = names[names.length - 1];
  return `Used in ${names.slice(0, -1).join(", ")}, ${last}`;
}

export function catalogById(id: string): CatalogEntry | null {
  if (id === "still") return toolById("image");
  return CATALOG.find((row) => row.id === id) ?? null;
}

export function toolById(id: string): ToolEntry | null {
  if (id === "still") return TOOLS.find((row) => row.id === "image") ?? null;
  return TOOLS.find((row) => row.id === id) ?? null;
}

export function featureById(id: string): FeatureEntry | null {
  return FEATURES.find((row) => row.id === id) ?? null;
}

export function isTool(row: CatalogEntry): row is ToolEntry {
  return row.kind === "tool";
}

export function isFeature(row: CatalogEntry): row is FeatureEntry {
  return row.kind === "feature";
}

export function catalogPageHref(id: string): string {
  const row = catalogById(id);
  if (row?.kind === "feature") return `/features/${row.id}`;
  if (row?.kind === "tool") return `/tools/${row.id}`;
  return `/tools/${id}`;
}

/** The works that show an entry off, hero first. */
export function catalogWorks(row: CatalogEntry): Work[] {
  return row.examples.map(workById).filter((work): work is Work => work !== null);
}

/** Every work Explore shows in this deployment, each once, in the order the works list keeps. */
export function worksShown(deployment: Deployment): Work[] {
  const shown = new Set(CATALOG.filter((row) => catalogShown(row, deployment)).map((row) => row.id));
  return WORKS.filter((work) => shown.has(work.entry));
}

export function featuresForTool(toolId: string): FeatureEntry[] {
  return FEATURES.filter((row) => row.usedIn.includes(toolId));
}

export function featuresGroupedByTool(): Array<{ tool: ToolEntry; items: FeatureEntry[] }> {
  return TOOLS.map((tool) => ({
    tool,
    items: FEATURES.filter((row) => row.usedIn[0] === tool.id),
  })).filter((group) => group.items.length > 0);
}

export function launcherLabel(href: string): string {
  if (href.startsWith("/generate")) return "Open Create";
  if (href.startsWith("/planner")) return "Open Planner";
  if (href.startsWith("/library/avatars")) return "Open Avatars";
  if (href.startsWith("/library")) return "Open Assets";
  if (href.startsWith("/editor")) return "Open Editor";
  if (href.startsWith("/recast")) return "Open Recast";
  if (href.startsWith("/usage")) return "Open History";
  if (href.startsWith("/settings")) return "Open Settings";
  return "Open";
}

export function deepLinkFor(feature: FeatureEntry, toolId: string): string {
  if (toolId === "avatars") return "/library/avatars";
  if (toolId === "editor") {
    if (feature.id === "compare") return "/editor?review=side";
    return "/editor";
  }
  if (toolId === "recast") return "/recast";
  // The Planner's own parts open where they are in it; anything it shares with another tool opens the Planner itself.
  if (toolId === "planner") return feature.deploymentTool === "planner" ? feature.href : "/planner";
  if (toolId === "image" && feature.href.startsWith("/generate") && !feature.href.includes("output=")) {
    return `${feature.href}${feature.href.includes("?") ? "&" : "?"}output=still`;
  }
  return feature.href;
}
