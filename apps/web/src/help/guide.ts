import { billingRouteHidden, catalogById, catalogPageHref, catalogShown, DEFAULT_BUDGET, EDIT_PROMPT_MAX, SPEECH_TEXT_MAX, VIDEO_IMPORT_MAX_SEC, keyRouteHidden, linkState, toolShown, type Deployment, type DeploymentTool, budgetRouteHidden, ownSettingsRouteHidden } from "@riff/core";
import { deployment } from "@/brand";
import { CONTRACT_ROWS, MODEL_SCHEMA_ROWS, PROVIDER_MANIFEST_ROWS, THEME_TOKEN_ROWS, TOOL_ROWS, referenceLines } from "./extension-reference";

/** A body line that starts with ```json is shown as a formatted code block. */
export function code(value: unknown): string {
  return "```json\n" + JSON.stringify(value, null, 2) + "\n```";
}

export type GuideLink = { href: string; label: string };

function toolLink(id: string): GuideLink {
  const row = catalogById(id);
  return { href: catalogPageHref(id), label: row ? `Open ${row.name} page` : id };
}

export type GuideSection = {
  id: string;
  title: string;
  summary: string;
  body: string[];
  related?: GuideLink[];
  image?: { src: string; alt: string };
  /** The tool this section explains, when a deployment may leave it out (`deployment.ts`). */
  part?: DeploymentTool;
  /**
   * About running Riff yourself: your own provider keys, files in your data folder. Left out where the service holds the
   * keys and sets things up (`deployment.secrets`, `deployment.settings`), with the provider names these sections carry.
   */
  ownSetup?: true;
  /** About paying Riff from a balance (credit, plans): shown only where people do (`deployment.credits`). */
  balance?: true;
};

export type GuideTopic = {
  id: string;
  title: string;
  summary: string;
  sections: GuideSection[];
  /** The tool this topic explains, when a deployment may leave it out (`deployment.ts`). */
  part?: DeploymentTool;
  /** About running Riff yourself, as for a section: the whole topic is left out where the service sets Riff up. */
  ownSetup?: true;
  /** About AI apps reaching Riff over the internet: shown only where the web process serves MCP (`deployment.mcpHttp`). */
  mcpHttp?: true;
  /** About the caps a person sets on Settings, Budget: shown only where the budget is a setting (`deployment.budget`). */
  budget?: true;
};

/** A body line as written: text, or text that depends on the deployment, such as caps a person sets or the service fixes. */
type SourceLine = string | ((ed: Deployment) => string | null);
type SourceSection = Omit<GuideSection, "body"> & { body: SourceLine[] };
type SourceTopic = Omit<GuideTopic, "sections"> & { sections: SourceSection[] };

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Where work without a model runs: on the person's own computer, or, where a service runs Riff, nowhere they need to think of. */
const here = (ed: Deployment) => (ed.settings === "person" ? " on this computer" : "");
/** A line for someone who brings their own keys and storage; nobody else can act on it. */
const own = (text: string): SourceLine => (ed) => (ed.secrets === "saved" ? text : null);
/** What each kind of build says of the same thing: where people bring their own keys, and where the service holds them. */
const by = (ownKeys: string, service: string): SourceLine => (ed) => (ed.secrets === "saved" ? ownKeys : service);

/** Where other apps meet Riff: Extensions and apps where the build has extensions, else AI apps where it serves MCP. */
function otherAppsLine(ed: Deployment): string | null {
  if (toolShown(ed, "extensions")) return "Other apps can use Riff through its MCP server, and Riff can run tools from other apps. Both are in Extensions and apps, in this guide.";
  return ed.mcpHttp === "on" ? "AI apps can use Riff through its MCP server. AI apps, in this guide, explains how to connect one." : null;
}

/** The call caps: the defaults and where to change them where the budget is a setting, else the caps the deployment fixes. */
function capsLine(ed: Deployment): string {
  const caps = ed.budget === "settings" ? DEFAULT_BUDGET : ed.budget;
  const stops = `A job stops at ${plural(caps.perJobCalls, "call")} and ${plural(caps.perJobRetries, "retry")}; a project at ${plural(caps.perProjectCalls, "call")} and ${plural(caps.perProjectRetries, "retry")}.`;
  return `${stops}${ed.budget === "settings" ? " These are the defaults; change them in Settings, Budget." : ""} A 20-shot short with Make it HD uses about 100.`;
}

const ALL_GUIDE_TOPICS: readonly SourceTopic[] = [
  {
    id: "start",
    title: "Getting started",
    summary: "Find your way around, add a key, and choose where files go.",
    sections: [
      {
        id: "tour",
        title: "Find your way around",
        summary: "One prompt box, the tools on the rail, and your project at the top.",
        body: [
          "Home asks What are we making? Describe it and press Let it rip. Create opens and makes the take. The price shows beside the button before anything is spent.",
          "The rail on the left holds Home, Explore, Create, Recast, Planner, Editor, Assets and History. The tool you are in has a soft tile and a pink icon.",
          "The top bar holds the project you are in, search, Activity, the Guide and Settings. Everything you make belongs to the project named there. Open its menu to switch, rename, copy or delete a project, or to start a new one.",
          by("Activity shows whether your keys are saved, how many providers are connected and what you have spent. Open it to see what is running and what finished.", "Activity shows what is running, what finished and what you have spent."),
          "Create, Recast, Planner and Editor share one layout: the work in the middle, the project pane on the left and the inspector on the right. Open or close a pane with the button at its top corner of the canvas, or with the [ and ] keys. Each tool remembers what you chose. On a narrow screen the panes open as sheets.",
        ],
        related: [{ href: "/", label: "Open Home" }, { href: "/explore", label: "Open Explore" }],
        image: { src: "/guide/home.webp", alt: "Home with the prompt box and recent projects." },
      },
      {
        id: "keys",
        title: "Add a key",
        summary: "Riff makes pictures and clips with your own provider keys.",
        ownSetup: true,
        body: [
          "Open Settings, then Keys. Paste the keys you have and press Test key once. It checks and saves every filled field, and a Saved badge with the last four characters means it stuck.",
          "A Fal key is optional. Open Optional Fal key if you have one. You can continue with either key. Keys for providers you add as extensions are under Other providers.",
          "Riff only uses keys you save here. Nothing is imported from the environment on start, and the keys stay on this computer.",
          "If the test fails you will see: The key was rejected. Check the key and test again. If the model list is busy, wait a moment and test again.",
          "Each model role needs a connected pick before setup is done. Quality and checks, in this guide, covers which roles take pictures of real people.",
        ],
        related: [{ href: "/settings/keys", label: "Open Keys" }, { href: "/guide/quality#faces", label: "Face references" }],
        image: { src: "/guide/settings-keys.webp", alt: "Settings, Keys with the key fields and one Test key button." },
      },
      {
        id: "files",
        title: "Where files are stored",
        summary: "On this computer, or in a bucket you set.",
        ownSetup: true,
        body: [
          "Open Settings, then Storage. Local is the default: files stay in the data folder on this computer.",
          "Making pictures and clips with a provider needs a bucket, because a model loads your pictures from a link and a folder on this computer cannot make one. We recommend Cloudflare R2; other S3-compatible buckets also work. Test the bucket before you save.",
          "Until a bucket is set, Home and Create show a storage card instead of starting paid work. Editing, exporting and uploads work without one.",
        ],
        related: [{ href: "/settings/storage", label: "Open Storage" }, { href: "/guide/r2", label: "Set up Cloudflare R2" }],
        image: { src: "/guide/settings-storage.webp", alt: "Settings, Storage with Local and the bucket fields." },
      },
    ],
  },
  {
    id: "explore",
    title: "Home and search",
    summary: "Start from a prompt, find any screen, and browse what each tool does.",
    sections: [
      {
        id: "home",
        title: "Home",
        summary: "One prompt box and your recent projects.",
        body: [
          "Describe what you want and press Let it rip. Create opens and starts the take, with the same checks as in Create. The price shows beside the button first.",
          "The chip under the prompt opens the output options: Video, Still or Sequence, then the shape, the length, and Quality with a model of that quality for this take. Shape and length list only what that model makes. Sequence opens Planner with your brief instead of making one take.",
          (ed) => `The paperclip attaches pictures or cast to this take.${toolShown(ed, "blocking") ? " Block the shot with a 3D layout, in the output options, opens Create with stand-ins and a camera to place." : ""}`,
          "Recent shows your latest projects. All projects opens the project menu, where you can search, switch and start a new one.",
        ],
        related: [{ href: "/", label: "Open Home" }],
      },
      {
        id: "formats",
        title: "Start from a format",
        summary: "Shapes of film to start from, suited to the photos and clips you bring.",
        part: "planner",
        body: [
          "Start from, on Home, lists the formats: UGC ad, Influencer, Explainer, Music video, Product demo and Short story. Each opens Planner with its shape, a starting idea and what it needs, such as a product picture or a track.",
          "Bring photos with the paperclip, or clips with the film strip beside it, and Start from lists only the starts that suit them, the best first. One photo leads with Bring a photo to life, several photos with Turn photos into a film, clips with Cut my clips into a film, and clips with photos with Mix my clips and photos. One line under the list says how the start you point at uses them. When they are all wide, all tall or all square, the shape in the output options follows them. The cross on each one takes it away.",
          "Photos go into the plan, so who and what is in them keep their look in every shot that shows them. Bring a photo to life moves your photo itself: the first shot starts from it as it is, so no picture is made or paid for that shot. Product demo and UGC ad make the first photo the product. Clips open in the Editor on a new project, on the timeline in the order you added them, with each photo held for 3 seconds between them. While clips are attached, Let it rip waits: clips start a film, not a single take.",
        ],
        related: [{ href: "/planner", label: "Open Planner" }],
      },
      {
        id: "search",
        title: "Search",
        summary: "Find a screen, a setting or a file, or start from a sentence.",
        body: [
          "Press Command K or Control K, or click the search box in the top bar. Type a tool, a setting or the name of a file. Arrow keys move, Enter opens, Escape closes.",
          "Type a sentence and press Enter to start Create with those words. Start with /plan, /edit or /recast to open Planner, Editor or Recast instead.",
        ],
      },
      {
        id: "pages",
        title: "Explore",
        summary: "Works made in Riff, and a page for each tool.",
        body: [
          "Explore, on the rail, shows the tools, then works made in Riff. Point at a work to play it, or click it to see it full size with the prompt that made it. Details shows the model, the settings and what it cost.",
          "Try this opens the tool with that prompt and those settings filled in. Nothing runs until you press Let it rip, and the price shows first.",
          "A tool's page shows what it makes, how it works and the features inside it. A feature's page opens its tool on the right step. Each one links back to this guide.",
        ],
        related: [{ href: "/explore", label: "Open Explore" }, toolLink("video"), toolLink("planner"), toolLink("avatars"), toolLink("editor"), toolLink("recast")],
      },
    ],
  },
  {
    id: "generate",
    title: "Create",
    summary: "Describe a shot, make takes, and keep the one you want.",
    sections: [
      {
        id: "shot",
        title: "Prompt and output",
        summary: "Write the prompt under the stage, then choose what to make.",
        body: [
          "The selected take fills the stage. The prompt card floats under it, and your takes sit in a strip along the bottom.",
          "Write what you want to see. Type @ to name someone from the project cast. The paperclip attaches pictures or cast to this take only.",
          "The chip in the prompt card, for example Video · 16:9 · 4 s · Auto, opens the output options: Video or Image, shape, length and size, and Quality, then a model of that quality, for this job. Shape, length and size list only what the chosen model makes.",
          "✦ Improve rewrites your prompt before anything is made. It keeps the people, product and place your project already has, writes a picture prompt for a still and a motion prompt for a clip, and stays within the model's length. Nothing changes until you Accept.",
          "The price sits beside Let it rip. Spent so far in Create is what the takes listed here have cost, their checks included.",
          "Open the inspector with the button at the top right, or the ] key. Its Settings tab holds Shot (shot type, camera, viewpoint and lens), Cast & references, Frames, Look and Advanced, and remembers which sections you left open. Advanced holds Seed, Native sound and Send my words as written.",
        ],
        related: [{ href: "/generate", label: "Open Create" }, toolLink("video"), toolLink("image"), toolLink("style")],
        image: { src: "/guide/create.webp", alt: "Create with a take on the stage, the prompt card under it and the inspector open." },
      },
      {
        id: "look",
        title: "Cast, frames and look",
        summary: "Use the project's cast and look, or change them for one take.",
        body: [
          "Cast & references shows the project cast and what you attached to this take. Look uses the project's style, preset and Photoreal setting unless you choose Override for this take.",
          "Choose avatars and pictures together: a setting, objects or other people. Style packs and style pictures are hidden with avatars, which keep their own look. When a Planner shot carries more pictures than the model takes, every character keeps its face first, then its full body, then one setting picture.",
          "Frames sets a start frame or an end frame for a video, and a clip under Match this motion. Use a PNG, JPEG or WebP under 20 MB.",
          "Image task shows only for an image. Single image creates a standalone still. Edit with references is offered when pictures are attached. Character sheet asks for four stills in one run when the model allows it. First and last frame tasks make stills for video; they do not make video. Angle appears only when editing a Character, Product or Outfit reference.",
          "The picture picker shows the model's limit and your count. Uploads are selected as they arrive; Remove undoes a selection, Cancel leaves the attached pictures unchanged, and Use applies the list. A model that takes one picture replaces the selection when you choose another.",
        ],
        related: [{ href: "/generate?section=look", label: "Open Look" }, toolLink("view")],
      },
      {
        id: "review",
        title: "Sent and Review",
        summary: "See exactly what was sent, then judge the take.",
        body: [
          "The inspector has three tabs. Settings holds everything above. Sent shows your words and what Riff added for the selected take. Review shows its scores and the decisions you can make.",
          "Let it rip becomes available when your prompt and any required inputs are ready. The newest take is selected, and the arrow keys move between takes.",
          "The take's menu holds Rename, More like this, Improve this take, Compare models, Edit inputs, Download and Add to edit. A still can also become the project look, join the cast or be used as a scene.",
          "Improve this take changes a finished take. Describe a change, or Mark an area: drag over the part to change and, for a clip, choose From and To seconds. Only the take itself is sent; who and what it shows are kept by name. A picture comes back as a new take in the same shape; a clip comes back as a new take with only the marked seconds changed.",
          "Compare models makes one more take with the same words and seed on another model, so you can flip between the two.",
          "Reload keeps the prompt and options, and jobs keep running. Command or Control plus R reloads and does not reshoot.",
        ],
        related: [{ href: "/generate?section=review", label: "Open Review" }],
      },
      {
        id: "still",
        title: "What a still is",
        summary: "A still is a picture, not a clip.",
        body: [
          "Use a still when you want a keyframe, a character sheet, or a first or last frame.",
          "Choose Image in the output options and an Image task in the inspector's Shot section. Frames and motion apply to video.",
          "In Assets, Make a still opens Create with that reference attached, and Make a view opens Edit with references.",
        ],
        related: [{ href: "/generate?output=still", label: "Open a still" }, toolLink("image"), toolLink("view")],
        image: { src: "/guide/create-still.webp", alt: "Create set to make an image." },
      },
      {
        id: "draft",
        title: "Drafts and Make it HD",
        summary: "A first pass, then a sharper run on the same inputs.",
        body: [
          "Let it rip makes a draft and selects it in the takes strip.",
          "Use this take, in Review, approves the draft. Make it HD then shows two ways with their prices. Finish this take enlarges the exact draft you approved. Re-render in HD makes the clip again on the final model. Score again checks the same clip without making a new one.",
          "If a finished take already has the same inputs, Let it rip says so before it spends: Reuse it opens that take, and Make a new take renders another.",
          "Add to edit, in the take's menu, appends the clip to the project's edit and opens the Editor.",
        ],
        related: [{ href: "/guide/quality#qa", label: "Scores and checks" }],
      },
    ],
  },
  {
    id: "cameras",
    title: "Camera moves",
    summary: "One camera move per shot.",
    sections: [
      {
        id: "chips",
        title: "Choose a camera move",
        summary: "Choose Camera in the inspector's Shot section. No camera move is selected at first.",
        body: [
          "The phrase is added after your prompt. The counter includes it.",
          "Choose No camera move to clear it.",
          "If Camera or Style will not fit, Create says Shorten the prompt to fit Camera and Style, before you spend.",
        ],
        related: [{ href: "/generate?section=motion", label: "Open Frames" }, toolLink("cameras")],
      },
      {
        id: "moves",
        title: "The moves",
        summary: "What each move does, in one line.",
        body: [
          "Static: the camera holds still.",
          "Push in: the camera moves slowly toward the subject.",
          "Pull out: the camera moves slowly away.",
          "Orbit left: the camera circles left around the subject.",
          "Orbit right: the camera circles right around the subject.",
          "Crane up: the camera rises.",
          "Crane down: the camera drops.",
          "Tilt up: the camera tips up in place.",
          "Pan left: the camera turns left in place.",
          "Pan right: the camera turns right in place.",
          "Handheld: a slight handheld shake.",
          "Handheld, subtle: a gentle natural drift.",
          "Phone, vertical: casual upright framing, held at arm's length.",
          "Dolly zoom: the camera pushes in while the view widens.",
          "Top down: the camera looks straight down.",
        ],
      },
    ],
  },
  {
    id: "styles",
    title: "Style packs",
    summary: "A named look for stills and clips.",
    sections: [
      {
        id: "what",
        title: "What a pack does",
        summary: "One pack changes the still and the shot the same way.",
        body: [
          "Choose a pack in the project pane's Look tab to use it in every shot, or in Create's Look section, under Override for this take, for one take. Packs are hidden when avatars are attached. The built-in packs are: Cel, Anime, Watercolor, Clay, Comic, Pixel, Painterly, Caricature, Realistic 3D, and Realistic.",
          "Each pack has a short phrase. The phrase is added after your prompt, after a camera move if you picked one.",
          "A pack moves as well as looks its part. The Planner stages and paces each shot the way that kind of animation is made, and a clip in a drawn, painted, pixel or clay pack holds each picture for as long as that style does while the camera is still.",
          "None is selected at first. Tap the selected pack to clear it.",
        ],
        related: [
          { href: "/generate?section=look", label: "Open Look" },
          toolLink("style"),
        ],
      },
      {
        id: "mix",
        title: "Mix with pictures",
        summary: "Your pictures go first. The pack fills what is left. Avatars keep their saved look.",
        body: [
          "Character images stay together first, followed by style images and the other roles. A short legend tells the model what each image is for.",
          "Built-in tiles show the full pack cover. Your own pictures and previews take priority as model references. A built-in cover is optional: if it cannot fit the selected model, the phrase still applies. Style images guide the look without copying their content.",
          "A start frame is sent with your references when the model has both fields. A last-frame still is sent on the model's last-frame field.",
        ],
      },
      {
        id: "previews",
        title: "Make previews",
        summary: "Pack images are made only when you tap Make previews.",
        body: [
          "Until then each pack shows its cover, name, and phrase.",
          by("Make previews uses the image-role key and counts against the call caps.", "Make previews shows its price first."),
          "Packs that already have images are skipped. It does not run on its own.",
        ],
      },
    ],
  },
  {
    id: "motion",
    title: "Match this motion",
    summary: "Guide a clip with a source video.",
    sections: [
      {
        id: "guide",
        title: "Motion guide",
        summary: "Optional. With no clip, nothing changes.",
        body: [
          "In Frames, pick a source clip under Match this motion. Then choose a Motion guide.",
          "The clip is sent to the model as the motion guide. A clip from Assets uses the same path. Create uses a single native model request: output and motion clips follow each model's documented lengths; Riff allows up to 30 seconds only when a model publishes none. Input motion duration does not extend output duration, and clips are never silently trimmed or automatically stitched in Create.",
          "Fast tracks a face locally. Advanced uses depth. Advanced + face does both.",
          "Native sound is off unless you turn it on. It only shows when the model can write sound.",
          "Frames and motion are available for Video.",
        ],
        related: [{ href: "/generate?section=motion", label: "Open Frames" }],
      },
    ],
  },
  {
    id: "blocked-shot",
    part: "blocking",
    title: "Blocked shot",
    summary: "Place stand-ins and a camera in 3D. The clip follows the layout.",
    sections: [
      {
        id: "what",
        title: "What blocking does",
        summary: "A layout sets the camera, positions and timing. The model makes the rest.",
        body: [
          "A blocked shot starts from a simple 3D layout: coloured stand-ins and a camera path. Riff draws it as a plain grey clip and sends it to a video model as the guide.",
          "The layout sets where the camera is, where each person or thing stands, and when it moves. The model supplies the picture: who they look like, the materials, the light, the motion detail and the sound.",
          "Your words stay yours. They go first, followed by one sentence that says what the layout is for, a line that says which stand-in is whom (the red figure is Alex), and a timeline that spans the whole clip, such as 0–6 s, one continuous take, with who moves which way. The camera move is not added to your words, because the layout carries it.",
          "For the best result keep the camera move simple, give each stand-in a clearly different shape and colour, and attach your own pictures of the people, product or place. Pictures set how things look; the layout never does, so do not attach a frame from the layout as a picture.",
          "Blocking is a feature of Video, Planner shots and the Editor. Recast does not use it: Recast keeps the motion of a clip you give it.",
        ],
        related: [{ href: "/generate", label: "Open Create" }, toolLink("blocked-shot")],
      },
      {
        id: "figures",
        title: "Figures, props and actions",
        summary: "People are jointed clay mannequins with ready-made actions; vehicles, buildings and nature are clay models; the rest are plain blocks.",
        body: [
          "In the layout's Stand-ins section, What it is picks a person, a dog, cat or horse, or a thing: about 80 clay models of cars, vans, trucks, shops, apartment blocks, towers, trees, rocks, fences and more, plus simple props such as a chair, sword or phone. Each one is drawn at its real size in plain clay in its one colour, with no texture, so the video model reads it as a guide and not as the look.",
          "Something Riff has no model for stays a plain block sized like the real thing: a vehicle is a long flat box, a tree or tower a tall one.",
          "Figures walk or run on their own when their keyframes move them, with steps matched to their speed, and stand still when they stop. Add an action to play from a time: more than 100, such as wave, talk on a phone, fold arms, sit, crouch, jump, punch, kick, dance, dig, fish, aim or swing a sword. The legs keep walking underneath when the action only moves the arms.",
          "The models and actions ship with Riff and are drawn on this computer; the 3D view loads them once when it opens.",
          "When the model drafts the scene it picks the figures, props and actions, and can pose single bones, put a hand or foot on a point or another subject, turn a head toward something, put a prop in a hand, and fill a crowd. All of it is data that is checked before you see it; nothing in it runs as code.",
          "The layout checks the scene as you edit: a camera inside something, a subject under the ground or never in the picture, and subjects that pass through each other. These are notes; you decide what to change.",
          "Check the draft can also look at the draft's own frames: Riff draws a few frames, a picture-reading model looks for mistakes and returns a fixed scene, up to twice. It is off unless you tick it, and its price is shown before you start.",
        ],
        related: [{ href: "/generate", label: "Open Create" }],
      },
      {
        id: "blocking-moments",
        title: "Moments: blows, shoves, catches and throws",
        summary: "Say when two stand-ins meet; Riff times the move, closes the distance, lands the contact and plays the reaction.",
        body: [
          "A moment is the instant something happens between two stand-ins: a strike lands (with a hand, a foot or something held), a push, a grab, a collision, a pass or a throw. You give the time of the contact, not when the move starts.",
          "Riff starts the move early enough that it lands on that time, walks or runs the figure in to the right distance, turns both toward each other, and puts the fist, foot or prop exactly on the head, chest, hips or feet. If the target is just out of reach, the body leans into it.",
          "The one who is hit reacts from the force, or as you choose: flinch, stagger, knockback, fall, block, dodge or brace. The body snaps along the blow and settles, a hard hit pushes them back and they stay there, and a big hit gives the camera a short jolt. A dodge makes the blow miss for real.",
          "A pass or a throw flies the prop on an arc from the hand, to the other figure's hand or to the part it hits.",
          "When the model drafts a scene it writes moments too, and can make its own moves from the built-in ones: the other side, part of a move, faster or slower, or with extra bone keys. Moves from scenes you make takes from are kept in this computer's move library and offered to later drafts.",
          "The checks name what cannot work, such as a move with too little time before its contact or a figure that would have to run impossibly fast to arrive. With Check the draft ticked, the frames are taken around each moment.",
        ],
        related: [{ href: "/generate", label: "Open Create" }],
      },
      {
        id: "modes",
        title: "Block the shot",
        summary: "One switch under your words; one Let it rip.",
        body: [
          "Block the shot sits under the prompt in Create when you make a video. Off is the default: the shot is made from your words and camera choice.",
          "Model drafts it: Let it rip asks the planner model for the figures, props, moments and camera path, then makes the take with that layout, in one action. Its one text call is included in the price beside Let it rip. Tick Show me the layout first to stop after the draft and look at it; Let it rip again makes the take. Check the draft looks at its own frames and fixes mistakes, with up to two more calls.",
          "A drafted layout can be changed in its settings: move stand-ins, change the length or the camera, and Undo. Draft it again replaces it with a new draft on the next Let it rip.",
          "In the Planner shot inspector, under Fix this shot, and in the Editor's Fix section, the same switch is saved on the shot. Rendering or reshooting a shot on Model drafts it drafts its layout first, in the same action; Draft the layout now does it ahead so you can look. On Home, turn on Block the shot with a 3D layout in the output options to open Create with it on.",
        ],
      },
      {
        id: "view",
        title: "The layout",
        summary: "It plays where the take will appear; its settings are in the inspector.",
        body: [
          "With blocking on, the canvas switches between Layout and Takes. Layout shows the 3D view through the shot's camera, or a free view you can orbit; orbiting never changes the layout. In the Planner and the Editor it sits at the top of the shot's Blocking section.",
          "Play and the time slider show the move, with a mark at each moment and each cut. Cut here marks a hard cut at that moment. Select a stand-in from the chips under the view to edit it.",
          "The inspector holds the layout's settings in sections: Scene, Stand-ins, Moments and Camera path. Every change applies at once, and Undo steps back.",
          "Stand-ins have a name, shape, colour and size, and a list of keyframes: when, where and which way they face. The camera has a lens, a path of keyframes and an option for hand-held shake. Camera move rebuilds the path around your stand-ins.",
          "Every control is a number or a button, so it works with a keyboard and on a phone. A change that does not fit says why and leaves the layout as it was. Start again from the shot settings resets it.",
        ],
        related: [{ href: "/guide/cameras", label: "Camera moves" }],
      },
      {
        id: "models",
        title: "Which models take a layout",
        summary: "Riff picks one that takes a guide video.",
        body: [
          "A blocked shot is routed to a model that takes a guide video, and the choice is shown on the card before you spend. H3 Max 3D to Video is built for this. Others that take a guide video, such as Seedance, Wan and Kling Omni, can be used too.",
          "The clip sets the length and picture shape, so it needs no separate length or size. Some models take no seed, so a take cannot be repeated by seed.",
          "A layout cannot be combined with a start frame, an end frame or a motion clip yet. Remove one, or turn blocking off.",
          "Cuts inside the layout only go to a model that follows them. Otherwise the reason is shown, and you can remove the cuts.",
        ],
        related: [{ href: "/guide/memory#sent", label: "What is sent" }],
      },
      {
        id: "faces",
        title: "Real faces",
        summary: "A warning, not a block.",
        body: [
          "With real faces, Riff prefers a model that has taken them. When another model has to make it, Riff tells you before you spend, and if that model turns the faces down, Riff won't spend on it again.",
        ],
      },
      {
        id: "cost",
        title: "Cost",
        summary: "A request fee, a minimum per shot, and sometimes a picture.",
        body: [
          "The price shown before you spend includes the model's rate for the clip, its request fee, and the model's minimum length for each shot. A cut starts a new shot.",
          "When you attach no pictures, some models make one for you, and that is priced as its own line. Attach your own pictures to avoid it.",
          "Make it HD reuses the same layout clip. It is not drawn again.",
          "A model with no listed terms for the layout clip says the full price is unknown instead of guessing. Some models also charge a small amount for very long inputs, which is not included in the price shown.",
        ],
        related: [{ href: "/guide/pricing", label: "Pricing" }],
      },
      {
        id: "not-covered",
        title: "What blocking does not do",
        summary: "Where a layout stops.",
        body: [
          "The finished clip is not checked against the layout's camera or the order of its subjects, and it cannot be played side by side with its layout.",
          "A layout cannot go with a start frame, an end frame, a motion clip, or a voice or sound reference.",
          "Another angle for a Planner shot is a paid picture; it is not drawn from the layout.",
          "A layout with cuts is not split into separate shots for a model that does not follow cuts.",
        ],
      },
    ],
  },
  {
    id: "recast",
    title: "Recast",
    summary: "Keep the motion. Swap the cast.",
    sections: [
      {
        id: "setup",
        title: "Source and draft",
        summary: "Two players, one playhead.",
        body: [
          "Open Recast from the rail. Source and Draft sit side by side. The card under them holds the motion guide, the cast, an optional prompt, the price and Let it rip. Mode, what to replace, the source trim and audio are under Settings in the inspector; scores, Make it HD, Export and Download are under Review.",
          "Add a source clip (MP4, WebM or MOV) as long as the Recast model takes: the Source section shows its shortest and longest, 3 to 30 seconds where the model states none. Its motion and timing drive the recast. Add cast, products or outfits with +, then describe what should change, or leave the prompt blank to use a description of the source.",
          "Trim sets In and Out on the reference video. Use this range cuts a new clip of a length the model takes and makes it the source; the original stays in Assets and nothing is spent. Motion guide sits under the reference video.",
          "Each cast item says whether it is a Character, Product or Outfit. + opens the picker. Play runs Source and Draft together; Space plays and pauses. A draft only shows beside the source it was made from. R asks before it makes another draft, with the price.",
          "The prompt guidance follows Motion transfer, Object swap, or Restyle and the replacement target. Leaving the field never starts a job. Let it rip or Cmd or Ctrl plus Enter submits. Space plays both; if they drift, the draft snaps to the source.",
          own("Without a bucket, Recast shows Use a bucket for paid work."),
        ],
        related: [{ href: "/recast", label: "Open Recast" }, toolLink("recast")],
        image: { src: "/guide/recast.webp", alt: "Recast with the source and the draft side by side." },
      },
      {
        id: "transfer",
        title: "Transfer",
        summary: "Replace mapped subjects. Keep the move.",
        body: [
          "Motion transfer is the default mode. Let it rip stays disabled until a source clip and at least one reference or avatar are attached.",
          "Mapped subjects take the motion, camera, and timing from the source clip. A subject can be a person or another form.",
          "The model receives a prepared guide clip with pitched vocals, plus the cast stills. Recast uses a model that can take both. A pick that cannot take the guide is swapped before spend.",
          "Each bound still replaces one subject throughout the clip. Every piece keeps those bindings, including when subjects move or leave the frame. Extra stills add nobody; unbound subjects keep their appearance. The model must accept every bound subject.",
        ],
        related: [toolLink("transfer")],
      },
      {
        id: "swap",
        part: "recast-guided",
        title: "Swap",
        summary: "Replace one character, outfit, or product.",
        body: [
          "Pick Object swap, then choose what to replace: The character, The outfit or The product.",
        ],
        related: [toolLink("swap")],
      },
      {
        id: "restyle",
        part: "recast-guided",
        title: "Restyle",
        summary: "Change the look. Keep the move.",
        body: ["Pick Restyle and attach the look. Let it rip stays disabled until a source and reference are attached. Motion and timing stay with the source. Restyle is hidden with avatars; remove them to use it."],
        related: [toolLink("restyle")],
      },
      {
        id: "motion",
        part: "recast-guided",
        title: "Motion guide",
        summary: "Fast, Advanced, or Advanced + face.",
        body: [
          "Fast: One person talking to camera. Face tracking runs locally and draws a mesh on the depth clip. If its model or browser is missing, open Settings and run setup.",
          "Advanced: Full-body motion or several people. People become coloured depth; a video mask follows their movement while the background stays original.",
          "Advanced + face: Full body plus facial expressions, with the mesh drawn on the depth composite.",
          "Limits by mode. Fast: built for one person on screen, and suggested only for a portrait clip of 12 seconds or less with exactly one face; for two or more people use Advanced. Advanced: several people and full-body motion, no face mesh. Advanced + face: full body plus a face mesh for up to eight faces. In every mode the source clip is as long as the Recast model takes (3 to 30 seconds where it states none) and up to 200 MB, and the cast holds up to four stills (the picker shows the exact count for the selected model).",
          "After intake a Suggested tag marks one mode: Fast for one face in a short portrait clip, Advanced + face for one face in anything else, and Advanced for several faces or none. You can override it. It does not switch on its own after that.",
        ],
        related: [toolLink("motion-guide")],
      },
      {
        id: "draft",
        title: "Draft and HD",
        summary: "Draft first. Make it HD is bound to that draft.",
        body: [
          "Let it rip makes a draft at the lowest listed resolution. Editing the prompt queues a new draft.",
          "Make it HD includes upscale when the final model needs it. If the draft changed: This draft changed. Run a new draft, then try HD again.",
          "Export drops generated audio and remuxes the original voice by default. Full original audio is the other mix. A 0.25 to 0.5 second picture gap holds the last frame; a larger gap fails. Download saves the clip. Reload keeps the source clip and cast.",
          "Let it rip prepares the guide and makes a draft in one run. Use this take approves a held draft and opens Make it HD.",
          "Finished drafts appear in Assets. Interrupted work resumes from saved files and predictions. Reshoot is an explicit new take of a failed piece.",
          "A partial take shows its source time range and compares against that range, with one audio mix. Partial takes are named as partial in Assets. Missing source timing leaves the partial player independent. New splits prefer detected source cuts within the model's length limits; continuous shots keep their action order.",
          "Recast accepts sources and makes drafts as long as its model takes (up to 30 seconds where the model states no limit), splitting only into windows the model supports. The one-step recast takes 5 to 30 seconds with no single shot over 15 seconds; it checks the shots itself, and a clip it refuses for that costs nothing and offers Trim it in the Editor. Each cast piece is checked before continuing: below 50 out of 100, or an unreadable replacement check, stops with the paid piece and its chosen source audio. A recognizable but imperfect replacement can finish the draft with a QA warning. Use this take accepts a completed warned draft before HD.",
          by("Replacement checks use the QA model and count toward the call cap. A plan that needs more calls than the configured cap stops before provider work. Nothing is remade for you unless Careful is chosen in Settings, Quality. New clips have cover images; older missing covers are repaired in bounded background passes when the app starts.", "Nothing is remade for you. New clips have cover images."),
          "After identity is accepted, QA scores the whole look. Make it HD waits for a passing appearance score or Use this take.",
        ],
        related: [{ href: "/recast", label: "Open Recast" }, { href: "/guide/pricing", label: "Open Pricing" }],
      },
      {
        id: "video-model",
        title: "Recast's video model",
        summary: "Chosen in Settings, Models.",
        ownSetup: true,
        body: [
          "Recast uses the Recast video model chosen in Settings, Models: Riff's own Recast on Kling Omni (the default), the same steps on Kling O3 edit, or a one-step recast where the model works from your clip and one photo for each person in one pass, for drafts and HD. The other video model settings do not change Recast, and a take keeps the model it started on.",
        ],
        related: [{ href: "/settings/models", label: "Open Models" }],
      },
    ],
  },
  {
    id: "planner",
    part: "planner",
    title: "Planner",
    summary: "Turn a brief or a script into shots, pictures, and one continuous cut.",
    sections: [
      {
        id: "idea",
        title: "Script",
        summary: "Choose what AI text to generate, then review and start.",
        body: [
          "Script is optional: choose Skip, add shots myself to start on Board with an empty list. Script still holds the brief. Once there are shots, Brief at the top of Script and Board opens the full text beside them with two ways on: Update only what changed plans the changed scenes again and leaves every other shot alone, and Start again plans the whole film in a new project with the same cast, product, look, sound and scenes, and leaves this plan as it is. Your shots stay until the new plan is ready, and a plan that fails leaves them as they were. Brief or script takes a sentence or a whole script. The more you give, the more each shot keeps.",
          (ed) => `A script with numbered scenes, scene headings, timestamps such as 0:04–0:09, or OPEN / ACTION / CAMERA / END parts is split${here(ed)} first. The planner films each scene in one shot or several and keeps its wording; a script written shot by shot (Shot 1, Shot 2) keeps one shot for each. The reader accepts many layouts: numbered or headed scenes (Scene 1, Part 2, 01 ·), bold or plain labels, time ranges or a single time at the start of a scene. Text with no markers at all is split by paragraph: the model only says where each shot starts, and every paragraph is kept as you wrote it. Timestamps set each shot's length; a length the draft model cannot make is moved to the nearest one it can, and that shot says so. The model only fills what the scene leaves out: camera, mood, lighting, framing and lens.`,
          "A new scene heading starts on a cut. End it with CONTINUOUS (EXT. ROOFTOP - CONTINUOUS), in the same place as the scene before, and no time passes, so its first shot can carry on from that scene's last frame. A fight, a chase, a match and a story carry on where it helps, for up to two shots in a row; a song, an ad and an explainer cut every time. An arrow on Board shows which shots carry on, and you can change it there.",
          "When someone takes another form, changes clothes or puts on a disguise, say so in the script where it happens. Their pictures from then on show the new look, with only the face taken from their Cast picture, until the script changes them back. On Board, a shot's Cast says Usual look or Different beside each name: press it to read how they look there, change it, add what they turn into partway, or put them back to usual. Shots that carry on from that one follow. A picture that is already made stays as it is until you make it again.",
          "Planning output offers Shot plan, Story and shot plan, or Three alternative plans. A pasted script hides Story and shot plan. Choosing an output or format does not start a request. The summary states what will be made. Let it rip starts the reviewed generation.",
          "Plan options, the chip in the header, holds aspect ratio, genre, planning output, format and what to make next. A format suggests a ratio only until you choose one.",
          "The project pane owns Cast and Look. Add reusable people or objects there; its pictures go to planning and generation. Name them in the text, or say Image 1, Image 2. A shot that names nobody uses all of them.",
          "Project pane World owns the setting, scene pictures, places and rules. Attach pictures of the places, made in Create or Home or uploaded. Planning looks at each one and finds the places in it, such as a landmark. Each shot is set in one scene, part of one, or none, and can leave a landmark out of frame or cut to another scene. A scene or place named in a shot's own text wins. On Board, a shot's Cast section has Scene and Place to set it by hand.",
          "A new idea creates a separate project. Switch projects in the top bar, in every tool. Planning never starts video. When a step you started finishes, the next view opens: planning opens Board, and a joined cut opens in Watch. A shot with an avatar keeps its scene picture but no style, so the avatar keeps its own look.",
          "A format fills a starting idea when the brief is empty and shapes the plan (see Formats). Three alternative plans requires a format and starts three planning jobs only after Let it rip. Open Alternatives in Plan tools, and choose Use this set without generating media.",
        ],
        related: [{ href: "/planner", label: "Open Script" }, toolLink("planner")],
        image: { src: "/guide/planner-script.webp", alt: "Planner, Script with the brief beside its shots." },
      },
      {
        id: "shots",
        title: "Board",
        summary: "Edit prompt, camera, mood, lighting, and cut.",
        body: [
          "Shot edits show their save state. Paid actions and project switches wait for acknowledgement. Save again recovers a failed save without discarding the entered values.",
          (ed) => `Board always shows shot pictures. A missing picture has Make. Select a card to open Prompt, Frames, Cast and Look in the shared inspector. Fix this shot, closed until you open it, holds Camera, ${toolShown(ed, "blocking") ? "Blocking, " : ""}More pictures (an end picture, another angle, two models) and Length & join, where one shot can have its own model and Use it for every shot puts the whole film on it. Shift or Command picks several shots: their settings change together, and Let it rip makes only those. The card menu has Duplicate, Move, Remove, Another angle and Try 2 models; drag or Option+Left/Right also reorders. Add shot starts an unpaid manual plan. Plan tools, the menu in the header, holds Variants, Duplicate plan, Make the missing pictures, Join clips, Alternatives, the generated story, recipes, Open in Editor, Download the cut and Delete plan. Duplicate plan and Apply project cast and look ask before they run. Deleting a plan keeps its media in Assets.`,
          (ed) => `The button beside Let it rip names the quality and model this film is made on. It opens Quality (Low, Medium or High) with a model for the clips and one for the pictures, and every price follows it. The choice stays with the film${ed.settings === "person" ? "; Settings, Models, holds what a new film starts on" : ""}. Choose it before you plan, and the shots are planned to the lengths that model makes: with longer clips, a conversation or another scene that stays in one place is kept in one shot, while a fight, a song or an ad is still cut into shorter ones. No shot is planned longer than its HD model makes. If you change to a model with shorter clips later, the bar offers to split the shots that no longer fit, where they already cut. A shot given its own model keeps it.`,
          "Project Cast and Look are the defaults; an individual shot can override them. Camera has shot size, motion, lens and viewpoint. Frames holds the start picture; More pictures, under Fix this shot, holds the end picture. Without a cast picture, a new shot picture keeps the people from the shot's current picture, or else from the nearest shot that has one. A continue shot starts on the true last frame before it, and its optional preview is never sent as that start frame. Choosing its own start picture asks before switching to a hard cut. Every generated picture and clip goes through Let it rip and its estimate. The dock shows the count and total length once; the confirm holds scope, the price and rerender warnings. The call limit is named only when a project is near it. Ambience and effects, and end pictures, are paid extras: each shows as its own price line, with Turn off beside it.",
          "Script is a document beside linked thumbnails, each scene aligned with the shots made from it. Click a scene to pick all of its shots, or one shot to open it. A changed scene opens a diff before replanning. With the same scene count, only the changed scenes are replanned, whether each took one shot or several; other shots and takes stay unchanged. Adding or removing a scene plans the whole film again. Open in Editor is under the menu and keeps the current project and shot.",
          "Every shot needs a prompt before rendering or making a picture. The bar names a shot that has none; press it to open that shot. Unknown cameras are dropped.",
          "Editing, saving recipes and choosing alternatives do not start AI work. Load asks before it replaces shots.",
        ],
        related: [{ href: "/planner?view=board", label: "Open Board" }],
        image: { src: "/guide/planner-board.webp", alt: "Planner, Board with a picture for each shot and the film summary above." },
      },
      {
        id: "storyboard",
        title: "Pictures",
        summary: "Every shot in order, before any video.",
        body: [
          "Board is the single picture view. Shots stand under their scenes where a scene took several, and the scenes stand side by side. Start, End, and Start and end choose which picture every shot shows; a shot with an end picture can also be turned over by itself. An arrow between two shots means the second carries on from the last frame of the first, and a short bar means a cut: press it to change one to the other. Riff asks first where a finished clip would no longer match. Show cast, under View in Plan tools, adds who is in each shot.",
          "Select a card and open Frames to change its picture. Merely opening a shot never generates.",
        ],
        related: [{ href: "/planner?view=board&pictures=1", label: "Open Board" }, toolLink("chaining")],
      },
      {
        id: "render",
        title: "Watch",
        summary: "Chain the shots, then let it rip.",
        body: [
          (ed) => `Watch plays the film from whatever each shot has so far: its picture, ${toolShown(ed, "blocking") ? "its layout, " : ""}its draft or the joined cut. Approve the film first, in Plan options, makes Watch ask you to watch it through and approve it before any picture or draft is made; watching costs nothing.`,
          "Watch keeps only the player and a thumbnail scrubber in the canvas. Above it, choose what to watch: Pictures plays the stills in turn, Clips plays each shot's own clip, and Full film plays the joined cut. The dock follows the next action; What to make next, in Plan options, can choose another output. Press a shot in the strip to play from it and select it, and Shift to pick more. Let it rip starts with pictures; its dialog can make draft clips straight away instead, for every shot, the selected ones, or from the selected one on. HD, reshoot, resume and scoring each show their own scope and estimate. Cast, look, seed policy, mood and lighting carry through later shots and reshoots.",
          "Resume, Score again, Reshoot and Use this take live in the shared inspector Review tab. R prepares a reshoot; Cmd/Ctrl+Enter opens its confirm. Let it rip starts only the reviewed generation. Required frames and prompts must be ready.",
          "Stop, beside the button while work runs, ends the run. What has not started is cancelled and costs nothing, the clip being made finishes and is paid for, and nothing after it starts. Let it rip then carries on with what is left.",
          (ed) => `Join the cut combines the reviewed drafts${here(ed)} and keeps their sound. Use this take approves that joined cut without starting work. Make it HD then makes each of its shots in HD and joins them, and the button offers the finished film to download. Make a shot again after that, or choose another version of it, and Riff joins the cut again first; HD is then made only for the shots that are not in HD yet.`,
          "Native sound is on for each clip when the film speaks with its video model's own sound, which is every film whose model can speak. On a film whose model cannot, it stays off and the voices come from a voice track.",
          "Some video models take a first frame or pictures of people, not both. On one of those, Riff looks at the last frame before it makes the next shot from it. If it does not show everyone that shot needs, near enough to recognise, the run stops there and the shot starts on a cut instead, so its own picture shows your cast. The look is in the price as Checking the last frame, and costs what it uses.",
          "Continue joins are made to run on: each continue shot starts from the true last frame of the shot before, carries on its end and camera move, and stays on the same model. The join drops the repeated frame and softens the sound for a moment. After joining, each continue join is measured; a dot on the scrubber opens the shot Review tab with Reshoot and Keep it.",
        ],
        related: [{ href: "/planner?view=watch", label: "Open Watch" }, toolLink("stitch")],
        image: { src: "/guide/planner-watch.webp", alt: "Planner, Watch with the player and the shot strip." },
      },
      {
        id: "join-shots",
        title: "Join two shots cleanly",
        summary: "A short shot in between, so faces and places hold from one clip to the next.",
        body: [
          "A clip that carries on copies the last frame of the clip before it. When that frame does not show your people near and clear, the next clip has nobody to copy and makes up its own. A picture made for a cut shows them right, but not always from where the last clip ended. One short shot in between covers the gap, and there are two kinds.",
          "The surest is to cut away. For 3 to 5 seconds, show something else that happens at the same moment: one person's face, their hands, or what they are about to do. The shots on either side are no longer next to each other, so nobody compares them.",
          "On the earlier shot's menu, choose Add a shot after. Open Length & join and choose Hard cut. Write the shot, make its picture, then its clip.",
          "It is also the place to show a change. When somebody looks one way in the earlier shot and another way in the later one, let them change in the short shot: open on the first look, and say how it becomes the second.",
          "The other kind is one camera move. It suits two shots of the same place, in the same light, with the same people, seen from another side. Choose Add a shot after and leave it carrying on. In its prompt, say how the view gets from one side to the other as one move with no cuts. Open Fix this shot, then More pictures, and press Use shot 7's picture, whichever number the later shot has. The short shot then ends on the picture the later one starts from. The video model has to take a last frame, and a shot on one that does not says so before anything is spent.",
          "When the two are too far apart for one move, the clip fades one into the other, or gets there early and stands still. Open the Editor, drag the end of the short shot back to before that, and it cuts straight to the later shot.",
          "Write the later shot's opening to match its picture, so nobody jumps to another spot as it begins.",
        ],
        related: [{ href: "/planner?view=board", label: "Open Board" }, toolLink("chaining")],
      },
      {
        id: "keep-faces",
        title: "Keep faces right",
        summary: "Save each face for the moment that is about it.",
        body: [
          "A video model holds a face best when it is near, alone and nearly still. So in a fight, a chase, a match or a story, most of a shot is planned without one: a back, a pair of hands, a dark shape against the light, the thing that was thrown and what it hits. Then a face gets a view of its own, just as something changes in it.",
          "In a shot's prompt those views say no face seen. Take the words out to let the face show.",
          "A face that is seen anywhere in a shot is turned towards you in its start picture too, because that picture is where the video model learns it.",
          "Give everyone one or two plain marks that are nothing like anybody else's: a white coat, a red scarf, a yellow umbrella. That is how each of them is known in every view without a face.",
          "Someone who talks to the viewer, and the people in your own photos, keep their faces in view all the way through.",
        ],
        related: [{ href: "/planner?view=board", label: "Open Board" }],
      },
      {
        id: "formats",
        title: "Formats",
        summary: "Starting points that shape the shots, the cast, the voice and the music.",
        body: [
          "Plan options lists UGC ad, Influencer, Explainer, Music video, Product demo and Short story. When photos came with the brief from Home, it lists the formats that suit them instead, the best first, with Bring a photo to life and Turn photos into a film; Cut my clips into a film and Mix my clips and photos start on Home and open in the Editor. Script shows the photos with one line on how the plan uses them; Leave them out plans without them. Bring a photo to life starts the first shot from your photo as it is, so Make pictures makes no picture for it and its price leaves that shot out. Choosing one shows only what that format asks for. UGC ad and Product demo need a product picture, which is kept exactly as pictured in every shot. Music video needs a track from Assets, and its shots fill the track's length. Other formats can add music. A missing one is marked Needed, and planning waits for it.",
          "UGC ad and Product demo look at the product picture once before planning, name it and note its size, so the plan shows it as what it is. Shots that show the product get its picture; a shot of the product with nobody in it is made as an edit of the product picture, so its shape, colours and markings stay exact. The quality score checks the product in each take against its picture and says Missed the product when it changed.",
          (ed) => `A short that moves between places gives each shot its own place and light, so a rooftop shot is never told it is in the kitchen. A music video reads its track${here(ed)}: the planner hears its quiet and loud parts, and each shot is made at a length the model takes and trimmed to end on a beat.`,
          "Each format sends its own planner rules: a 2 second hook and talking to camera for a UGC ad, walk and talk with quick cuts for an influencer clip, one idea per shot with a narrator for an explainer, beginning, turn and end for a short story.",
          "Genre, in Plan options, sets the pacing, shot sizes, camera and light: Drama, Comedy, Action, Thriller or horror, Romance, Documentary, Sci-fi or fantasy, or Commercial. Leave it on Planner picks and the planner chooses the one that fits the brief. A feed format such as UGC ad opens on its biggest moment; a story builds to it.",
          "Every person the plan invents joins the project cast with one look line (age, hair, clothes). Each shot that shows them sends that line, so the same person is described the same way. Edit the line in the project pane's Cast tab. Make pictures first makes one picture of each person without a photo, in the project's look, then the shot pictures from it. After that, every picture and clip of that person sends it, and the take's identity score checks it.",
        ],
        related: [{ href: "/planner", label: "Open Script" }, toolLink("formats")],
      },
      {
        id: "voice",
        title: "Voice track and mix",
        summary: "Spoken lines, music under them, and lip sync on the HD cut.",
        body: [
          "Lines in quotes, or lines a format plans, stay on their shot exactly as written. A shot with a line lasts at least as long as the line takes to say. A film speaks one way from start to finish. When its video model makes sound, the model speaks the lines itself. When it cannot, Riff makes a voice track and lip syncs it. Riff decides this once from the model the talking shots go to and keeps it once a clip is made, so one person never has two voices in one film. A film made while this was a choice keeps what was chosen.",
          "Each person in the cast keeps a saved voice. The first line of theirs you approve (a take you keep or use, or the cut you join) is cut to its speech and kept with them in Assets, so they sound the same in every plan and project. The Cast tab plays it, takes a line on how they sound, replaces it with a sound from Assets, and removes it. A script can say it too: write above the first scene that Frida has a soft, high voice, and she speaks with it. Every later talking shot sends it: as the sample to a model that takes reference sounds, as a voice bound to their character where the model binds one (made once from the sample, which is a small paid call), and otherwise as the same description on every line.",
          "On a film that uses a voice track, Watch offers Make voices after the draft clips. It asks you to confirm the voices may be used, shows one estimate, and makes one voice per line. Each person keeps the voice chosen in the project pane's Cast tab; a narrator uses the narrator voice. Watch plays each shot's voice and the music with the pictures or drafts.",
          "Captions are off until you turn them on in Plan options, for any format with spoken lines: each line then appears on screen in short pieces while it is said. UGC ad, Explainer and Product demo can end on a written line (End card), shown over the last few seconds. Both are added as text when the cut is joined, never drawn by the video model.",
          "A line longer than the longest clip the model makes is split across a continue shot, so the voice never runs over a different picture. A person's lines in a row are one voice take. On a film with a voice track, people who talk together each get shots of their own, so a talking shot has one speaker and can be lip synced.",
          (ed) => `Make music, in Plan options, makes an instrumental bed for the short when you choose no track. It is off until you turn it on${ed.settings === "person" ? ", shows its price before it is made, and uses the Music model in Settings" : " and shows its price before it is made"}. A track you choose always wins.`,
          "Join the cut lays each voice where its line is said in its shot and the music under the whole cut, lowered while anyone speaks. A music video's track plays as it is. After Make it HD, Lip sync matches the mouth to the line on each shot where one person on screen says one line, then joins the HD cut again. Drafts never pay for lip sync.",
        ],
        related: [{ href: "/planner?view=watch", label: "Open Watch" }, toolLink("voice-track")],
      },
      {
        id: "recipes",
        title: "Recipes",
        summary: "Keep a plan's world to start another short from.",
        body: [
          "A recipe keeps this plan's world, cast, look and sound. Save or load one from Plan tools; Load asks before it replaces shots.",
          "Variants copy the list and change one setting: format, hook, or length.",
        ],
      },
    ],
  },
  {
    id: "editor",
    title: "Editor",
    summary: "Arrange clips, review takes and export a saved cut.",
    sections: [
      {
        id: "generative",
        title: "Generative edits",
        summary: "Fix, extend, bridge, reframe, add sound, speak or sharpen a clip.",
        body: [
          "Select a clip, then open the ✦ button on the timeline toolbar (or press G). Each edit asks first with its price. Fix an area changes one marked part of the picture. Extend adds seconds that carry on from the last frame. Bridge makes a short clip from one clip into another. Reframe changes the shape and fills the new edges.",
          "Sound effects make a sound from a few words. Voiceover turns words into speech. Lip sync makes a face speak a sound you choose. Voiceover and lip sync ask you to confirm the voice is yours, a voice the provider lists for anyone, or used with permission. Upscale makes the clip sharper at a larger size. For music, import a track of your own and add it as sound.",
          (ed) => `The result arrives as a new clip after the others, or a new sound on the sound track. Nothing already on the timeline changes. One edit works at a time. Quality and Model, above the price, choose what this edit runs on; an edit with one model to use shows no choice.${ed.settings === "person" ? " Until you pick, it is the one in Settings, Models: Video edit, Sound effects, Speech, Lip sync or Upscale." : ""}`,
          "Part to edit: Fix an area, Lip sync, Sound effects, Upscale and Reframe work on the seconds you choose with From and To. It starts on the part kept on the timeline, cut to the longest clip the edit's model takes, and the note under it says what goes to the model. Only that part is sent and priced. Fix and Lip sync put the changed part back into the whole clip; a sound lands under the part it was made for; Upscale and Reframe add the part as a new clip.",
          `Words: as long as the edit's model takes. When a model lists no limit, Riff allows ${EDIT_PROMPT_MAX.toLocaleString("en")} characters for an edit and ${SPEECH_TEXT_MAX.toLocaleString("en")} for a voiceover. The count shows as you near it, and Let it rip waits while the words are over. Nothing you type is cut.`,
        ],
        related: [toolLink("editor"), toolLink("audio-assets")],
      },
      {
        id: "play",
        title: "Player and timeline",
        summary: "The timeline is the source of what plays and exports.",
        body: [
          "The monitor sits above the timeline. The project pane’s Assets tab holds source clips, stills and sound. Open the inspector for Clip, Look, Fix and Tracks settings, then switch to Sent or Review for the saved take. On narrow screens both panes open as sheets.",
          "Edits show Saving, Saved or Save failed. Export, project changes and reshoots wait for your edits to save. After a failure, your values stay visible. Reload edit reads the latest saved sequence without losing them; then choose Save again, or confirm Discard unsaved changes.",
          "Open Editor from the rail. Add clips or photos asks first: Upload from this device, or pick from what is already in your Assets. The plus in the project pane’s Assets tab goes straight to this device. While a file comes in, the Editor names it: a photo, clips, or clips and photos. Drag a clip, photo or sound onto the timeline, or select its card to add it. Create takes can arrive through Add to edit. Removing a clip from the timeline keeps its source in Assets.",
          "Drag a clip to change its order, press Option and an arrow key, or choose Move earlier or Move later from its actions menu. An export keeps the clips and trims selected when you started it.",
          "Open Export to choose Video or Picture. Video has the delivery size, each drawn as its frame shape, and the finish. The monitor shows the chosen frame shape. When a clip differs, choose Pad with bars or Crop to fill. Picture shows when the edit has a photo: see Photos in the edit. When an export, a saved clip or a scored take finishes, one line at the top of the monitor says so, with Download or See it in Assets. Look has a Clip finish setting for a gentle grade on that clip.",
          "Space plays or pauses. Play continues into the next shot. J jumps to the next shot and pauses. The playhead is a green line with a small triangle.",
          "Format, in the Planner header, sets the project’s picture shape (16:9, 9:16 and so on) for new takes. Takes already made keep the shape they were made in. Once you choose one, a model that cannot make that shape is refused before anything is spent, and the Editor delivers in that shape until you pick another Delivery size.",
          otherAppsLine,
          "Remove background for a clip is under Clip tools, in the Clip section, and in the clip's ⋯ menu. Its price shows first, and nothing starts until Let it rip; close the sheet and it keeps going. The transparent clip takes the clip's place on the timeline, and Undo brings the original back. A transparent clip from Assets can sit on the main track too. Behind a transparent clip, in Look, picks the colour it sits on in the monitor and at export: black unless you choose another.",
          "Finish is Off by default, so an export is exactly the edit you built. Natural runs four steps once, at export: it evens out loudness to about -14 LUFS, matches colour between clips to the first clip, applies one gentle grade, and adds fine grain that is the same every time for the same project. Smooth flicker also runs on a clip, but only when that clip’s brightness is flickering. Advanced turns each step on or off. If a picture step would make the edit softer, flickery or off-colour, it is dropped and the export says so in one line; the sound step stays. A step that cannot run shows as not available. Finishing costs nothing.",
          "Cmd or Ctrl plus Enter opens Export, and Download appears when the file is ready. While it exports, the monitor says Exporting your video. R opens Review and focuses Reshoot. Let it rip confirms the new take with its estimate.",
        ],
        related: [{ href: "/editor", label: "Open Editor" }, toolLink("editor")],
        image: { src: "/guide/editor.webp", alt: "The Editor with the monitor above the timeline." },
      },
      {
        id: "sequence",
        title: "Edit a sequence",
        summary: "Change the cut while keeping each source intact.",
        body: [
          "Select a clip, scrub the ruler, then choose Split at playhead, Duplicate clip or Remove from timeline. Remove from timeline only takes that use off the sequence; the source stays in Project media and Assets, where Delete is a separate action. Editing does not make a model call. Each use has its own In and Out range.",
          "Drag clips into order, or use Move earlier and Move later. Gaps close when a clip is removed or shortened. Undo and Redo cover sequence edits; prompt and camera changes belong to the shot.",
          "Select, Razor and Trim use V, C and T. The clip menu holds Split at playhead, Duplicate and Remove. Undo and Redo sit in the header. Timeline options holds Zoom, Fit timeline and Height. Zoom, height and snapping are remembered in this browser. The playhead follows the selected source frame after reorder, trim and history changes.",
          "Space plays or pauses outside a control. Focus the ruler and use arrows for 10-millisecond moves or Shift plus an arrow for 100; Home and End go to the ends. Snapping does not trap keyboard scrubbing. J selects the next clip. Escape closes a popup first, then clears mark-up or Compare, then clears the selection. Buttons and exact fields provide alternatives to dragging.",
        ],
        related: [{ href: "/editor", label: "Open Editor" }, toolLink("sequence-edit")],
      },
      {
        id: "photos",
        title: "Photos in the edit",
        summary: "Hold a photo between clips, change it with picture tools, or save it as a picture.",
        body: [
          "Import a photo with the plus in Assets, or drag or select one from Assets, and it goes on the video track like a clip, and into Assets under its file's name. It holds for three seconds; change Holds for under Photo, or drag its edge on the timeline. Crop, zoom, text and transitions work on it as on a clip, and the export makes it part of the film.",
          "Select a photo to see its own tools in place of a clip's. Tap something on the picture to open its settings: the photo opens Photo, a text opens its Text settings, and an overlay opens its place under Tracks. Improve this picture changes it in words; Remove background takes its backdrop off. The new picture takes the photo's place on the timeline, and Undo brings the old one back. Generative edits, Recast and Reshoot are for clips, so they are off for a photo.",
          "Export as a picture, under Save as a picture, opens Export on Picture; Export opens there by itself when the edit is only photos. It saves the photo as you see it: its crop and zoom, and every text on it in its font and style, with any transparency kept. Choose its type (PNG keeps transparency, JPEG is smaller, WebP is small and sharp) and its size: its own, Square, Portrait 4:5, Story 9:16 or Landscape, cropped to fill or fitted with bars. Save picture puts it beside the original in Assets, with Download and See it in Assets; nothing is spent.",
          "A photo can also sit over the edit, over another photo or over a clip: under Tracks, choose it in Clip or photo (the photos in this edit come first, then the pictures in Assets) and press Add as overlay. It starts at the playhead, in the centre, and holds for three seconds; change Holds for under its overlay settings. A cutout keeps its clear background, so only the subject shows.",
        ],
        related: [{ href: "/editor", label: "Open Editor" }, { href: "/library", label: "Open Assets" }],
      },
      {
        id: "clip-effects",
        title: "Effects and tracks",
        summary: "Speed, volume, crop, text, transitions, an overlay track and a sound track, all applied on export.",
        body: [
          "Clip holds speed from 0.25x to 4x and volume from muted to 200%. Speed changes the clip’s length. In Look, Zoom crops into the picture and Across and Down choose which part stays. Text adds up to eight lines to a clip, each with its own start, end, size, colour and position. Drag a text on the picture to place it, or focus it and nudge it with the arrow keys; it stays wholly on the picture. Each text has a font (Riff Sans, Display or Mono) and a style (Outline, Shadow, a dark Box behind it, or Plain), and the export draws it exactly as the preview shows it.",
          "Transition in blends a clip from the one before it with a fade, dissolve, wipe or slide. The two clips overlap, so the edit gets shorter by the transition’s length. The first clip has nothing to blend from. The preview plays it as the export makes it. On the timeline a transition is a small bar over the two clips it joins: select it to see it halfway and open its settings, press Play transition to watch it, or press Delete to remove it and keep both clips. The preview also shows speed, volume, crop, text and the sound track; overlay sound is mixed in when you export.",
          "Use + Track or open Tracks to add an overlay or a sound track. Choose a clip or photo, or an uploaded sound, first: the lists ask rather than picking for you. An overlay is a clip or a photo placed on top of the edit with its own start, size, corner, opacity and, for a clip, sound level. The overlay shows on the picture where the export puts it: drag it to move it, drag its corner to resize it, or focus it and use the arrow keys, plus and minus. Tap it to open its settings. A sound clip uses another clip’s audio, placed at a start time, with its own volume and a Mute button. Each track holds up to six clips, and anything past the end of the edit is cut off. Undo and Redo cover every one of these changes, and Export freezes them with the rest of the sequence.",
        ],
        related: [{ href: "/editor", label: "Open Editor" }],
      },
      {
        id: "trim",
        title: "Trim",
        summary: "In and Out belong to each use of a clip in the sequence.",
        body: [
          "Drag the selected clip’s edges, or enter exact In and Out milliseconds in the inspector’s Clip section. Remove trim brings back the whole source clip, and Undo puts the trim back. Arrow keys move a focused edge by 10 milliseconds; Shift plus an arrow moves it by 100. Home and End stay inside the source. Escape cancels an unfinished drag.",
          "Open Clip actions, choose Save trimmed clip to Assets, and enter a name. Match this motion can pick it. An unfinished drag or invalid range blocks export; release the handle or correct the fields first.",
          "Trim changes the selected timeline use and leaves its source media and authored shot intact. Export freezes the saved sequence revision, clip bytes, ranges, order and original sound. Editing afterward leaves that export unchanged.",
        ],
        related: [{ href: "/editor", label: "Open Editor" }, toolLink("trim")],
      },
      {
        id: "markup",
        title: "Mark-up",
        summary: "Arrows and notes ride the existing Reshoot path.",
        body: [
          "Open the inspector’s Review tab and choose Mark up. Tools are Arrow and Note. On small screens, close the inspector to mark the frame, then reopen Review to save. Save mark-up stores the overlay on the selected take.",
          "Reshoot uses this mark-up as a start frame plus a short note. It does not open a second generate form.",
        ],
        related: [{ href: "/editor", label: "Open Editor" }, toolLink("mark-up"), toolLink("reshoot")],
      },
      {
        id: "compare",
        title: "Compare",
        summary: "Side-by-side takes when two or more exist.",
        body: [
          "Review shows Compare when the selected shot has two finished takes. Choose a take there without making a new job. Compare opens the same side-by-side link as before.",
          "Play both. Select one as the take. Hide Compare when there is only one variant.",
        ],
        related: [{ href: "/editor?review=side", label: "Open Compare" }, toolLink("compare")],
      },
    ],
  },
  {
    id: "library",
    title: "Assets",
    summary: "Everything you upload and make, in one place.",
    sections: [
      {
        id: "generated",
        title: "Find your media",
        summary: "One card for each project, then everything else, with tabs for each kind.",
        body: [
          "Assets, on the rail, holds everything. All opens on your projects, one card each, with what you made in Create or uploaded under Not in a project. The tabs show one kind of file from everywhere: Video, Stills, Audio, References and Cast. Search finds an item by name or tag, in a project or not.",
          "Open a project to see its joined film and cast pictures, then one card for each shot. Select a shot and it opens in place with its clips, start pictures and end pictures. In the film and In use mark the ones the shot uses now. Clips, Start pictures and End pictures at the top show one kind for the whole project. Open in Planner goes back to its shots.",
          "Video and Stills hold what you made and what you uploaded. References holds the pictures you keep to guide a look: a character, a place, a product or a style pack. Cast holds the people you made from a photo. Pictures uploaded through a picker are saved in References.",
          "Upload adds files. Select an item to see its details on the right: where it is used, and what you can do with it.",
          "Rename an item here or in its tool. The name belongs to the file and does not change the prompt that made it. Delete asks first, and takes that used a deleted item keep their saved inputs.",
        ],
        related: [{ href: "/library", label: "Open Assets" }],
        image: { src: "/guide/assets.webp", alt: "Assets with its tabs, search and the Upload button." },
      },
      {
        id: "preview", title: "Preview and actions", summary: "Open pictures and clips over the whole screen, and reuse them.",
        body: ["Open Preview on a reference, a still or a clip. Pictures keep their full shape; videos have playback controls. Close preview or press Escape to return to the tool.",
          "Audio holds sounds you add: MP3, WAV or M4A, up to 30 MB and 10 minutes. Play, rename, download or delete them there.",
          (ed) => `Each item has actions: Use in Create, Remove background (pictures and clips), Export and resize, and Download. Remove background waits for you: choose a way, press Remove background, and the cutout appears beside the original while it says what it is doing; then Save cutout. After the first cutout, changing Strength or the edge updates it. Remove background works on pictures with a plain or studio backdrop, even one lit unevenly, with a soft shadow on it, or with the subject running off the frame. It ${ed.settings === "person" ? "runs on this computer, " : ""}costs nothing and saves a new transparent PNG; Gentle keeps soft shadows and Standard and Strong take them out. A busy background is refused with a reason. The same tool is in the Editor, on a photo's picture tools. Use the model instead sends the picture to a model and shows the price first. On a clip it saves a transparent WebM, billed per second, that you can add as an overlay in the Editor. In the Editor, Clip tools does the same for a clip on the timeline, and the result takes the clip's place.`,
          (ed) => `Export offers YouTube, Reel, Square, Story and Feed sizes for images. Resizing ${ed.settings === "person" ? "happens on this computer and " : ""}costs nothing. A video downloads as made; resize a video with Delivery size in the Editor. Export says when the download has started, and Download again repeats it.`,
          "Add to edit says which project received the clip, and Open Editor follows that project. Removing media from Assets is a separate action."],
        related: [{ href: "/library", label: "Open Assets" }],
      },
      {
        id: "roles",
        title: "Roles",
        summary: "Each attached picture has a role and a strength.",
        body: [
          "Character is a face or a person. Product is an object. Pose is a body position or motion. The other roles are Style, Outfit, Scene and Colour.",
          "Strength is 0 to 100 on the slider.",
          "The default role follows the kind you saved. You can change it before Use. In a dropdown, use arrows or Home and End to move, type to find a label, Enter to choose and Escape to cancel.",
        ],
        related: [{ href: "/library", label: "Open Assets" }, toolLink("references"), toolLink("projects")],
      },
      {
        id: "packs",
        title: "Style packs and stills",
        summary: "A style pack needs 3 to 7 images.",
        body: [
          "Other kinds of reference need at least one image, and at most 12.",
          "Make a still opens Create set to an image with that reference attached. Make a view opens Edit with references and an angle.",
          "A character sheet is one run when the model can return four images.",
          "Stills and clips stay listed even when tagging is off or a tag job fails. Download saves the file. Add to edit puts a clip on the current project's edit.",
        ],
        related: [toolLink("view")],
      },
      {
        id: "avatars",
        title: "Cast members",
        summary: "A person you make once from a photo and reuse in every shot.",
        body: [
          (ed) => `Open Assets, then Cast. New cast member walks Photo, Style, Body, Features and Review. It needs a name and one face photo; a style is optional. Create, Make the sheet and Reshoot show a price before they spend${ed.secrets === "saved" ? ", and need an image key" : ""}.`,
          "Create makes one sheet: close-up on the left, full body on the right. Later shots send that sheet as the character. They do not send the original photo or the style words.",
          "With a photo and no style, or the Realistic or Realistic 3D style, one cheap check compares the sheet with your photo and shows Likeness from 0 to 100. Under 70 it suggests Reshoot. It never reshoots on its own.",
          "Lock keeps a cast member from changing. If the sheet is missing, Make the sheet makes it again.",
          "The picture picker has a Cast tab. Choosing someone adds them as Character at strength 100, and you can lower it. Add them to the project pane's Cast tab to use them in every shot.",
        ],
        related: [{ href: "/library/avatars", label: "Open Cast" }, toolLink("avatars"), toolLink("view")],
        image: { src: "/guide/cast.webp", alt: "Assets, Cast with the steps for a new cast member." },
      },
    ],
  },
  {
    id: "memory",
    title: "Project memory",
    summary: "One cast, look and set of world rules for the whole project.",
    sections: [
      {
        id: "project",
        title: "The project pane",
        summary: "Cast, Look, World and Assets, the same in every tool.",
        body: [
          "The project pane and the inspector start closed. Open or close them with the buttons at the top corners of the canvas, or with the [ and ] keys; each tool remembers what you chose. Selecting a shot or a take never opens or closes them. When a closed pane has something new, such as a finished take to review, its toggle shows a dot. On a narrow screen they open as sheets when you ask for them.",
          "Cast holds the people, products and creatures you add from Assets. Look holds lens, grain and notes. World holds short rules such as no visible logos. Each item is either Always used or Used when named. At most eight items can be Always used.",
          "If two tabs change the project at once, the second one reloads the latest and tells you, so nothing is overwritten. A cast member whose picture was deleted shows as missing, and clips already made keep their pictures.",
        ],
        related: [toolLink("references"), toolLink("projects")],
      },
      {
        id: "sent",
        title: "What's sent",
        summary: "Your words, plus anything Riff added, and the choice to send them as written.",
        body: [
          "Your words are always kept and always shown. Riff may add a shot type, a camera move, a realism line or a world rule when you set one. Each addition says why, and the inspector's Sent tab marks additions with an underline. See what's sent, under the prompt, opens it.",
          "A model with no sound gets spoken lines on the Voice track instead of in the picture. A model with no negative field never receives your avoid list inside the prompt. Real brand and person names are flagged, never removed.",
          "Send my words as written skips every addition. Camera, look and style that you chose still apply. A take you already made, its HD version and a reshoot of it never change when a model profile is updated.",
        ],
        related: [toolLink("cameras"), toolLink("style")],
      },
    ],
  },
  {
    id: "usage",
    title: "History",
    summary: "Every take you made and what each one cost.",
    sections: [
      {
        id: "ledger",
        title: "Your takes",
        summary: "One row for each take or call, grouped by day.",
        body: [
          "Open History on the rail. Each row shows its picture, its name, whether it is Ready, the model that made it and what it cost.",
          "Select a row to review it on the right: the saved request, the recorded calls and Download.",
          "The header shows the total for the range, how many takes it covers and how many failed. Choose 7 days, 30 days or All time.",
          "Before you make anything it says No takes yet, with a link to make one.",
        ],
        related: [{ href: "/usage", label: "Open History" }],
        image: { src: "/guide/history.webp", alt: "History with takes grouped by day, their models and costs." },
      },
      {
        id: "header",
        title: "Spent and the chart",
        summary: "The running total, and spend by day.",
        body: [
          "Spent, in the top bar, is the running total. Open Activity to see what is running now and what finished today and this week.",
          "Chart, in History, shows spend by day across the whole range. Days are in UTC, and days with no calls are left out. Chart data lists the exact amounts.",
          (ed) => `A finished call uses the cost its provider reported. When none is reported the listed estimate is used and marked est.; a call with neither says Not reported. ${ed.settings === "person" ? "Work done on this computer, such as trims, joins and exports, costs nothing." : "Trims, joins and exports cost nothing."}`,
          "Estimate accuracy compares listed prices with reported costs for each model.",
        ],
        related: [{ href: "/usage", label: "Open History" }, { href: "/settings/budget", label: "Open Budget" }, { href: "/guide/pricing", label: "Open Pricing" }],
      },
    ],
  },
  {
    id: "pricing",
    title: "Pricing",
    summary: "The price is shown before every paid step.",
    sections: [
      {
        id: "about",
        title: "The price before you spend",
        summary: "Every button that spends shows what it will cost first.",
        body: [
          (ed) => `The price sits beside the button, for example ~${ed.prices === "credits" ? "20 credits" : "$0.20"}. It is one take of what you are about to make, at the listed rate of the model that will make it. Hover it to see each line.`,
          (ed) => `Where there is room it reads ${ed.prices === "credits" ? "About 20 credits · up to 45 credits" : "About $0.20 · up to $0.45"}. Up to adds Make it HD${ed.autoReshoots ? ", and extra takes when Careful is chosen in Settings, Quality" : ""}.`,
          "A plus sign after the price means part of the work has no listed price; the hover names it. No price listed means the model publishes no rate, so Riff does not guess. Full price unknown means part of the cost cannot be worked out ahead, such as a charge for long inputs. What a call really costs is still recorded under Spent.",
          "The numbers update when you change the length, the number of shots, the quality or the model.",
          "Planner shows the same thing for a whole film: Drafts to finish, Then HD for the final cut, and Spent so far.",
        ],
        related: [{ href: "/generate", label: "Open Create" }, toolLink("rates")],
      },
      {
        id: "auto",
        title: "Checks and retakes",
        summary: "Careful pays for checks; Fast never does.",
        body: [
          (ed) => `Settings, Quality decides it. Careful checks each picture and take${ed.autoReshoots ? " and remakes one that fails" : ""}, and every check is in the price before you start. ${ed.autoReshoots ? "Fast makes no checks and never remakes anything unless you ask." : "Fast makes no checks. Nothing is remade unless you ask."}`,
          (ed) => `With Fast, up to is one take plus HD. With Careful, up to ${ed.autoReshoots ? "follows the most retakes allowed and the call caps" : "adds the checks"}.`,
        ],
        related: [{ href: "/settings/quality", label: "Open Quality settings" }, { href: "/guide/quality", label: "Open Quality and checks" }],
      },
      {
        id: "spent",
        title: "Spent",
        summary: "The top bar updates after every finished call.",
        body: [
          "Spent uses the cost the provider reported. Until a call finishes it shows the estimate, marked est.",
          "When a paid call finishes, its reported cost replaces the estimate. If none is reported, the row in History says Not reported.",
        ],
        related: [{ href: "/usage", label: "Open History" }],
      },
      {
        id: "refunds",
        title: "Refunds",
        summary: "Credit comes back to your balance when a job fails. Payments aren't refunded to a card.",
        balance: true,
        body: [
          "A job that fails or is cancelled gives its credit back to your balance, or is never charged.",
          "A free generation that fails isn't used up.",
          "Credit that comes back goes to the top-up it came from and keeps that top-up's expiry date, so credit that has already expired stays expired.",
          "Top-ups, fees and plans aren't refunded to a card. A cancelled plan runs to the end of the time you paid for.",
          "The one refund to a card is for a payment that should never have been taken, such as one from a country where Riff Online isn't offered.",
        ],
        related: [{ href: "/settings/plan", label: "Open Plan" }],
      },
    ],
  },
  {
    id: "spending",
    title: "Spending limits",
    budget: true,
    summary: "Caps that stop a job or a project before it runs away.",
    sections: [
      {
        id: "estimates",
        title: "Prices",
        summary: "A listed price sits on every button that spends.",
        body: [
          "Pricing, in this guide, explains how the price is worked out and what Careful adds.",
        ],
        related: [{ href: "/guide/pricing", label: "Open Pricing" }],
      },
      {
        id: "caps",
        title: "Call caps",
        summary: `${DEFAULT_BUDGET.perJobCalls} calls and ${DEFAULT_BUDGET.perJobRetries} retries per job. ${DEFAULT_BUDGET.perProjectCalls} calls and ${DEFAULT_BUDGET.perProjectRetries} retries per project.`,
        body: [
          "A call is one paid run. A retry is an extra attempt after a failure the app can retry.",
          "When a cap is hit, the job stops and says whether the job or the project reached it. Raise the cap in Settings, Budget, or choose Fast in Settings, Quality, so nothing is remade for you.",
          "A Planner confirm shows the price, not these numbers. It names the project's limit only when few calls are left.",
          "A job that was interrupted keeps its place against the cap when the app resumes it.",
        ],
        related: [{ href: "/settings/budget", label: "Open Budget" }, { href: "/usage", label: "Open History" }],
      },
    ],
  },
  {
    id: "quality",
    title: "Quality and checks",
    summary: "Careful or Fast, the quality presets, real faces and scores.",
    sections: [
      {
        id: "careful-or-fast",
        title: "Careful or Fast",
        summary: "One choice sets every check.",
        body: [
          (ed) => `Open Settings, then Quality. Careful plans in steps, reviews each plan${ed.autoReshoots ? ", checks every picture and take, and remakes one that fails." : " and checks every picture and take. A take that fails is remade only when you ask."} Each check is a paid call, and each shows in the price before anything is made.`,
          "Fast makes one planning call and no checks. Nothing is remade unless you ask.",
          "Settings you saved before this choice existed keep working until you pick one. A still start or end is always cut from the Planner cut: it is free.",
          "A Planner cut always has a quiet room tone under it and lets a shot's first line start just before its cut. Neither is a setting.",
        ],
        related: [{ href: "/settings/quality", label: "Open Quality settings" }],
      },
      {
        id: "presets",
        title: "Quality presets",
        summary: "Medium is the default. It sets every role.",
        body: [
          "Open Settings, then Models. Onboarding Models has the same Quality control.",
          "Low, Medium, and High set every role at once. Models lists the model name, provider and id for each role without editable controls.",
          "Custom has a provider pick and a searchable model input with a dropdown of checked models for that provider and role. You can also paste a model id. Use owner/name or owner/name:version.",
          "Change one role and the preset becomes Custom.",
          own("With no key, each role shows the default name and Add a key to change models."),
        ],
        related: [{ href: "/settings/models", label: "Open Models" }],
        image: { src: "/guide/settings-models.webp", alt: "Settings, Models with the Quality choice and the model for each role." },
      },
      {
        id: "faces",
        title: "Face references",
        summary: "Which roles can take supplied photos.",
        body: [
          "Supplied photos and avatar views need a model that accepts face references. Input review checks start frames, end frames, and Recast source clips locally before Let it rip. A selected start frame uploads first so the model notice and cost can update.",
          "A real face is not the same as any image input. Seedance cannot take real-looking faces. Face jobs prefer proven support before a nearby quality tier, and the swap is shown before spend.",
          "Veo 3.1 keeps supplied reference images and uses eight seconds. Video accepts four, six or eight seconds and 720p or 1080p. Review the updated cost before Let it rip, Reshoot or Make it HD.",
          own("Planner, Image, Image edit, Video preview, Video final, QA vision, and Describe list face-capable picks when a key is connected."),
          "Depth, Segment, Stem split, and Upscale do not take face references.",
          by("If a role has no model that can take real faces, the shot stops before spend so you can pick another in Settings or edit the inputs.", "If no model can take a real face with those inputs, the shot stops before anything is spent, so you can pick another model or change what goes with it."),
          "After a likeness rejection, Create and Recast offer a different eligible model or Edit inputs. Rejected models are not repeated; when none remain, only Edit inputs is offered. Recast also needs a motion-guide video field, so a face-only pick is not used for Recast.",
          "Onboarding Models lets you set Quality and roles. This page is where the face-reference detail lives.",
        ],
        related: [{ href: "/settings/models", label: "Open Models" }],
      },
      {
        id: "qa",
        title: "QA",
        summary: "Draft scores against your photos. Reshoots wait for you unless you turn them on.",
        body: [
          "After a draft clip with photos, Review shows Identity and Style as two digits. Motion is shown and does not gate.",
          (ed) => `${ed.autoReshoots ? "With Fast chosen in Settings, Quality, nothing is remade for you." : "Nothing is remade for you."} A miss shows Identity 62, under 70. with Reshoot and Keep this take.`,
          (ed) => (ed.autoReshoots ? "Choose Careful to remake a failed take up to the cap without waiting. The same why line stays on screen, plus Reshooting · take 2 of 3. Keep this take stops the loop." : null),
          "Quality and Model are in Create's output options. They change this job only: Quality sets the Low, Medium or High pick for the role, and Model lists the models of that quality you can use. Settings stay as they are, the price follows the pick, and Make it HD and Reshoot of that take reuse it.",
          // Advanced is the person's own settings; where the service owns them there is no such page (`OWN_SETTINGS_ROUTES`).
          (ed) => (ed.settings === "person" ? "Choose models for me, in Settings, Advanced, lets Create and Planner pick a model for each shot. How Riff picks a model, in this guide, explains the rules." : null),
          "Make it HD has two ways. Finish this take enlarges the exact draft you approved and costs a fraction of a re-render; it is the default for a draft of 720 lines or more. Re-render in HD makes the clip again on the final model; it is the default for a smaller draft, where an enlarged picture would look soft. Both show their price, and the one you pick is frozen in the job.",
          "Look can add lens, light and texture words, such as Natural film. The take saves its effective Look for reshoot and HD.",
          "In Advanced for a still, Make two and pick the better makes two stills and runs one check that picks the closer match. The picked still comes first; the other is kept and linked as See the other. It costs two stills and one check, both in the price shown before you start.",
          "If a finished take already has the same inputs, Let it rip says so before it spends: Reuse it opens that take, Make a new take renders another. Setting a seed counts as different inputs.",
          "A video take with weak motion shows a warning line and still passes. With Careful chosen in Settings, Quality, motion counts against the score. A shot that asks for someone talking in place is judged on the face and hands, not on how far things travel, and a take that is one held frame always fails. A reshoot adds one line for the weakest score and changes the seed unless the project fixes it.",
          "At the limit, or after Keep this take, Use this take marks the take and opens Make it HD.",
          "If the score could not be read, Score again scores the same clip. It does not run a new draft.",
          "On Recast, identity also covers body, wardrobe, materials and proportions. Replacement appearance and source-motion fidelity are checked on each piece: either below 50 stops; 50–69 needs review at the default floor of 70. Face similarity and appearance scores are different measures. Placement warnings on a completed draft keep Make it HD off until Use this take.",
          "No photos on the shot means no QA block and no extra call.",
        ],
        related: [{ href: "/generate?section=review", label: "Open Review" }, { href: "/editor", label: "Open Editor" }, { href: "/guide/models", label: "How Riff picks a model" }, toolLink("qa")],
      },
      {
        id: "reshoot",
        title: "Reshoot",
        summary: "Run the same shot again with the stored photos.",
        body: [
          "On Review, tap Reshoot or press R. It works even when the last take passed. Command or Control plus R reloads and does not reshoot.",
          "The new take keeps the stored photos. It counts as a manual take and does not reset the automatic cap.",
        ],
        related: [{ href: "/generate?section=review", label: "Open Review" }, { href: "/editor", label: "Open Editor" }, toolLink("reshoot")],
      },
      {
        id: "tags",
        title: "Auto-tags",
        summary: "Short labels on a still or a clip after it lands.",
        body: [
          "When a still or clip lands, Riff asks for short lowercase labels and stores them on the asset.",
          "Assets shows them as quiet chips. Search finds an item by a tag.",
          // Advanced is the person's own settings; where the service owns them there is no such page (`OWN_SETTINGS_ROUTES`).
          (ed) => (ed.settings === "person" ? "Turn Auto-tag new items off in Settings, Advanced, if you do not want labels." : null),
        ],
        related: [{ href: "/library", label: "Open Assets" }, toolLink("auto-tags")],
      },
    ],
  },
  {
    id: "models",
    title: "How Riff picks a model",
    summary: "Roles, what each model can take, the limits that follow, and automatic routing.",
    sections: [
      {
        id: "roles",
        title: "One model for each job",
        summary: "Riff splits the work into roles, and each role has a model.",
        body: [
          "Making a film is several different jobs: planning the shots, making pictures, editing pictures, making draft clips, making final clips, checking results, describing pictures, and making sound. Riff calls each one a role and uses one model for it.",
          by("Settings, Models sets them. Low, Medium and High choose every role at once. Custom lets you choose the model for one role from any provider with a saved key, or paste a model id.", "Settings, Models sets them. Low, Medium and High choose every role at once."),
          "Quality and Model, in Create's output options, change the pick for one job only. Your Settings stay as they are, the price follows the pick, and Make it HD and Reshoot of that take reuse it.",
          "Recast has its own choice, Recast video model, on the same page.",
        ],
        related: [{ href: "/settings/models", label: "Open Models" }, { href: "/guide/quality#presets", label: "Quality presets" }],
      },
      {
        id: "capacity",
        title: "What a model can take",
        summary: "Riff reads each model's own description and offers only what it can do.",
        body: [
          (ed) => `Every model publishes a list of its inputs. ${ed.secrets === "saved" ? "When you save a key, and again when you press Refresh model list, " : ""}Riff reads that list for each model and records its capacity: how long a prompt it takes, which lengths, shapes and sizes it makes, how many pictures it takes, whether it takes a start frame, an end frame, a guide clip or sound, and what it charges.`,
          "The screens follow what was read. Length, shape and size list only what the chosen model makes. The picture picker shows the model's limit beside your count. Native sound appears only for a model that makes sound. A model whose inputs do not fit a role is not offered for it.",
          "When the inputs say nothing about a limit, Riff uses the model's own documentation where it has it, and a stated fallback only when there is nothing else. It does not add a tighter limit of its own.",
          "Some limits are written nowhere. When a model refuses a request and says why, such as pictures of people sent together with an end frame, Riff treats the refusal as the limit and fits the next clip for that model to it.",
        ],
        related: [{ href: "/settings/models", label: "Open Models" }, { href: "/guide/connect#model-schema", label: "What a model reports" }],
      },
      {
        id: "limits",
        title: "Limits follow the model",
        summary: "Characters, seconds, pictures and shots come from the model in use.",
        body: [
          "Prompt length. Your words go first and are never cut. Riff adds camera, look and style words after them where there is room, and drops its own additions in a fixed order when the model is short. A clip is never refused for lines Riff added. The count in Advanced shows what will be sent.",
          "Clip length. A clip is made at a length the model offers. A Planner shot whose length the model cannot make moves to the nearest one it can, and the shot says so. A spoken line longer than the model's longest clip is split across a continue shot.",
          "Pictures. When a shot carries more pictures than the model takes, every character keeps its face first, then its full body, then one picture of the place.",
          (ed) => (toolShown(ed, "blocking") ? "Cuts. A layout with cuts goes only to a model that follows cuts. Otherwise the reason is shown and you can remove them." : null),
          "Change the model and these limits change with it. Limits, in this guide, lists the numbers that are Riff's own, such as file sizes and the shots in one plan.",
        ],
        related: [{ href: "/guide/limits", label: "Open Limits" }, { href: "/guide/memory#sent", label: "What's sent" }],
      },
      {
        id: "swaps",
        title: "Swaps that always apply",
        summary: "When your pick cannot take a shot, Riff says so before anything is spent.",
        body: [
          "A few shots need something not every model has. For these Riff picks a model that can take the shot, shows the pick and the reason on the card, and prices that model. Nothing is spent until you press Let it rip.",
          "Real faces. Photos of real people go only to models that have taken them. If one refuses a face anyway, Riff offers a different model or Edit inputs and does not repeat the one that refused.",
          (ed) => (toolShown(ed, "blocking") ? "A blocked shot. A 3D layout goes to a model that takes a guide video." : null),
          "Recast. The source clip and the cast pictures go to a model that takes both.",
          "A model you choose in Create's output options always wins. Riff then only notes a problem it can see beside your pick.",
        ],
        related: [{ href: "/guide/quality#faces", label: "Face references" }, { href: "/guide/blocked-shot#models", label: "Which models take a layout" }],
      },
      {
        id: "routing",
        title: "Choose models for me",
        ownSetup: true,
        summary: "Automatic routing picks the model for each shot. It is off until you turn it on.",
        body: [
          "Turn on Choose models for me in Settings, Advanced. Create and Planner then pick a model for each new draft. Recast always uses your saved picks.",
          "Riff looks at the shot: whether it shows real faces, starts from a picture or continues the shot before, carries a layout, how long it is, and how hard it is. A shot is harder with more than four pictures, two or more people, a difficult camera move such as an orbit or a dolly zoom, a clip longer than 8 seconds, or native sound.",
          "It then takes the first rule that fits. Real faces go to a model proven on them, the same one for the draft and the final. A start picture or a continue cut goes to a model with a start frame. A clip longer than your Settings model allows goes to one that covers it. Any other shot keeps your Settings pick.",
          "A preference changes the rest. Economy sends short simple shots to the cheapest listed model and may skip the draft. Quality drafts a hard shot on a cheap model and finishes it on a premium one. The default, balanced, does neither. A shot or project set to Photoreal prefers the models listed for real-looking footage.",
          "A model is never picked without a saved key for its provider, without a listed price, or when the final clip would cost more than the policy's cap. If no model qualifies, the card says Auto could not pick a model and why, and your Settings model is used.",
          "The card says what was picked and the reason. The pick is frozen with the draft, so Make it HD, Reshoot and a resumed job never change model halfway.",
        ],
        related: [{ href: "/settings/advanced", label: "Open Advanced" }, { href: "/settings/models", label: "Open Models" }],
        image: { src: "/guide/settings-advanced.webp", alt: "Settings, Advanced with Choose models for me." },
      },
      {
        id: "routing-file",
        title: "Change the routing rules",
        summary: "A file in your data folder adds models and sets the preference.",
        ownSetup: true,
        body: [
          "Riff ships with a routing policy. To change it, put a routing.json in your data folder. What you write is laid over the built-in policy, so you only list what you change. A file that cannot be read is ignored with a warning, and the built-in policy is used.",
          code({ preference: "economy", maxFinalUsd: 3, models: { "fal:example/video-pro": { tier: "premium", realFaces: "unknown", startFrame: true, durationSec: [4, 10], resolutions: ["720p", "1080p"], usdPerSec: { "720p": 0.08, "1080p": 0.12 } } }, chains: { premium: ["fal:example/video-pro"] } }),
          "preference is economy, balanced, quality or realism. maxFinalUsd is the most one final clip may cost. requirePriceListed, true by default, keeps out a model with no price.",
          "models describes each model by provider:id: its tier (economy, standard or premium), realFaces (yes, sometimes, unknown or no), whether it takes a startFrame, its durationSec range, its resolutions from draft to final, and usdPerSec for each. A price the provider lists wins over the file. realFaces can only be stricter than what Riff has verified.",
          "chains are the ordered lists the rules walk: faces, startFrame, noStartFrame, premium, realism and layout. The first model in a list that can take the shot is picked. A list you write replaces the built-in list of that name.",
        ],
        related: [{ href: "/settings/advanced", label: "Open Advanced" }],
      },
    ],
  },
  {
    id: "connect",
    part: "extensions",
    title: "Extensions and apps",
    summary: "Add models, themes and tools, and use Riff from other apps.",
    sections: [
      {
        id: "kinds",
        title: "Kinds of extension",
        summary: "Providers, themes and tools. Each adds something without changing Riff.",
        body: [
          "There are three kinds. A provider is where models come from and what they cost. A theme is a set of colours. A tool is one action from another app.",
          "Settings, Extensions has four parts. Providers lists Replicate and Fal, your local models and any provider you install. Themes chooses the colours. Tools adds and runs tools from other apps. Connect apps gives another app what it needs to use Riff.",
          "Replicate, Fal, Riff Dark and Riff Light are extensions too. Riff installs them the first time it runs, in the same shape as any you add. They cannot be removed. Turn a provider off to hide its models; its saved key stays. Restore defaults repairs a missing one.",
          "Providers and themes are folders under extensions in your data folder, each with a riff-extension.json that says what it is. Tools are listed in extensions.json beside them. The forms in Settings write these files for you, and you can also write them by hand.",
          "Replicate and Fal run inside Riff, because their code ships with it. Local models have no code at all. A provider with code from anywhere else runs in a process of its own.",
        ],
        related: [{ href: "/settings/extensions", label: "Open Extensions" }],
        image: { src: "/guide/settings-extensions.webp", alt: "Settings, Extensions with the providers and Add local models." },
      },
      {
        id: "local",
        title: "Local models",
        summary: "Use models that run on this computer. Nothing is sent to a provider and nothing is paid for.",
        body: [
          "A local model runs on this computer or your network, behind a model server. Riff talks to that server directly.",
          "Open Settings, Extensions, Providers and choose Add local models. Type the address your model server shows, press Find models, tick the ones to use and say what each does: Writes text, Reads pictures, Makes pictures or Makes clips. Add and turn on saves them. No key is needed unless your server asks for one.",
          "Then open Settings, Models, choose Custom and pick your provider for a role. A model that writes text can be the Planner. One that reads pictures can also be QA vision and Describe. One that makes pictures can be Image, and one that makes clips can be Video preview and Video final. The other roles stay on your other providers.",
          "Riff uses the request shapes most local model servers offer, under the address you gave: chat/completions for text and for reading pictures, images/generations for pictures, and videos for clips. Pictures you attach are sent inline, so the server does not have to reach your files.",
          "For a clip, Riff posts model, prompt, seconds, aspect_ratio, resolution and image to videos. The server answers with the finished clip as url or b64_json, or with an id and a status. Riff then asks videos/<id> every two seconds until the status is completed, and loads the clip from videos/<id>/content.",
          "A local model's price is zero. Its takes show in History at no cost and count toward your call caps like any other. A call may run for up to 15 minutes. One that is cut short when Riff restarts fails and asks you to run it again.",
          "Local models follow the storage rule: while files are kept on this computer only, Home and Create show the storage card. Picture edits, sound, upscaling and Recast are not offered for local models.",
          "Edit models changes the list later. It is saved as one file, with no code beside it:",
          code({ id: "my-computer", name: "My computer", version: "1.0.0", kind: "provider", main: "builtin:local", permissions: { net: ["127.0.0.1"] }, contributes: { key: { label: "My computer key" }, local: { address: "http://127.0.0.1:8080/v1", models: [{ id: "my-writer", name: "My writer", does: "text" }, { id: "my-clips", does: "video", seconds: [4, 6], shapes: ["16:9", "9:16"], sizes: ["480p", "720p"], startPicture: true }] } } }),
          "does is text, vision, image or video. promptChars is the longest prompt it takes. shapes lists the shapes it makes. For video, seconds lists the clip lengths, sizes the sizes, and startPicture says it takes a picture to start from. Riff treats these as the model's limits, the same way it reads a provider's own description.",
        ],
        related: [{ href: "/settings/extensions", label: "Open Extensions" }, { href: "/settings/models", label: "Open Models" }, { href: "/guide/models#capacity", label: "What a model can take" }],
      },
      {
        id: "use-riff",
        title: "Use Riff from another app",
        summary: "Riff speaks MCP over stdin and stdout. No port opens.",
        body: [
          "Any app that can launch an MCP server can use Riff. Open Settings, Extensions, Connect apps, pick your app (Claude Code, Claude Desktop, Cursor, Codex, VS Code or Antigravity) and copy its entry. It already holds this install's own paths. A command goes in a terminal. A file entry goes under mcpServers in the file named above it; keep the other servers there.",
          "The entry runs node with scripts/mcp.mjs from your Riff folder, and RIFF_DATA_DIR names your data folder:",
          code({"mcpServers": {"riff": {"command": "/path/to/node", "args": ["/path/to/riff/scripts/mcp.mjs"], "env": {"RIFF_DATA_DIR": "/path/to/riff/data"}}}}),
          "Node is named by its full path, because apps opened from the Dock or the Start menu do not get your terminal's PATH. Use node directly, not npm run, which prints a banner that breaks the protocol. The packaged build does not include this launcher.",
          "From a terminal in your Riff folder, node scripts/mcp.mjs --print shows every app's entry, and node scripts/mcp.mjs --check starts the server once and lists its tools.",
          "Reading is always on: list_assets, get_asset, estimate and job_status. Starting paid work is off until you turn on Let other apps start paid jobs in Settings, Advanced. Then create_job (pictures and clips), edit_clip (the Editor's edits on a whole clip or a part of it, except Voiceover and Lip sync), recast_video, remove_background, improve_take (how it looks, how it moves, or a free cut or hold) and reshoot need maxUsd and an idempotencyKey, and a job priced above maxUsd, or with no listed price, does not start. recast_video runs when Recast uses the one-step model in Settings. cancel_job stops a job you started. Your call caps still apply.",
          "The app still has to be running for queued work to render: the launcher only queues jobs, it does not start the worker. Open Riff with npm start and the jobs run.",
        ],
        related: [{ href: "/settings/extensions?section=connect", label: "Open Connect apps" }, { href: "/settings/advanced", label: "Open Advanced" }],
      },
      {
        id: "extensions",
        title: "Add a tool from another app",
        summary: "Paste the server's entry, tick its tools, and run them from Settings.",
        body: [
          "Open Settings, Extensions, Tools and choose Add a tool. Paste the server entry from the tool's instructions: the mcpServers block other apps use, one server's command, args and env, or the command line itself.",
          "Find tools starts the server once and lists what it offers. No tool is run. Tick the tools you want, say what each makes (text, a picture, a sound or a clip) and add them.",
          "Each tool then has a form built from the inputs it publishes. Fill it, read the price and press Let it rip. A picture, sound or clip it returns is saved to Assets. Remove this tool takes it out again.",
          "The tools are kept in extensions.json in your data folder. Edit it to set a price, or to let an input take a picture, sound or clip from your library:",
          code({"extensions": [{"id": "poster-maker", "label": "Poster maker", "tool": "make_poster", "produces": "image", "inputs": {"prompt": {"type": "string", "required": true}, "style": {"type": "string", "options": ["flat", "photo"], "default": "flat"}, "logo": {"type": "asset", "accept": "image"}}, "cost": {"kind": "per-call", "usd": 0.05}, "server": {"command": "node", "args": ["/path/to/server.js"], "env": {"API_TOKEN": "..."}}}]}),
          "id is lowercase letters, numbers and dashes. tool is the tool name on the MCP server. produces is text, image, audio or video. Inputs may be string, number, boolean, asset (with accept: image, video or audio), list or json, and may list options (shown as a menu), a default and a description. cost is per-call or per-second with usd; leave it out and Riff shows No price listed and asks for a yes each run.",
          "Riff starts the server for each run and stops it afterwards. MCP has no video block of its own, so a clip must come back as an embedded resource with a video mime type (video/mp4, video/webm or video/quicktime), up to 60 MB; pictures and sounds up to 20 MB.",
          "A bad entry is skipped with a warning on the Tools page, so one typo does not hide the rest. The server command is read from the file when the job runs and is never stored with the job.",
        ],
        related: [{ href: "/settings/extensions?section=tools", label: "Open Tools" }],
      },
      {
        id: "providers",
        title: "Add a provider with code",
        summary: "A folder with a manifest and a module. For a service that needs its own code.",
        body: [
          "Local models need no code. For a service that needs its own, write a provider extension. This is the manifest Riff installs for Replicate, and the shape every provider extension has:",
          code({"id": "replicate", "name": "Replicate", "version": "1.0.0", "kind": "provider", "main": "builtin:replicate", "permissions": {"net": ["api.replicate.com", "replicate.com", "replicate.delivery"]}, "contributes": {"key": {"label": "Replicate API token", "url": "https://replicate.com/account/api-tokens"}}}),
          "A main that starts with builtin: names a module that ships with Riff (builtin:local is the one behind local models); any other main is a file in the folder that Riff runs in a process of its own.",
          "A provider extension is a folder under extensions in your data folder, named for its id, with a riff-extension.json manifest and the module the manifest names. Open Settings, Extensions, Providers, and turn it on. Its card then shows whether a key is saved. Add or change the key in Settings, Keys, under Other providers, and pick its models in Settings, Models: they are listed there once the key is saved and tested, in the roles their schema fits. Each field of the manifest, and what Riff reads from a model's schema, is explained in the next sections of this topic.",
          "The manifest declares: id, name, version, kind provider, main (the file to run), permissions.net (the hosts it says it reaches) and contributes: the key field and the models it offers per role and tier.",
          "The module runs in a process of its own, started on the first call. It may read its own folder and nothing else, and it cannot start other programs. Riff does not block its network, so the hosts it lists are shown to you, and Riff downloads results only from those hosts. Turn on only what you trust.",
          "Your key stays in Riff, saved with the other keys, and is handed to the extension once when its process starts. What the extension needs to keep between calls it asks Riff to store: storage.get, storage.set, storage.delete and storage.list, each with a collection and a key, answered from Riff's own database and only ever under the extension's own id. It has no database connection and writes no SQL. Each extension may store 5 MB, 10,000 items and 64 KB a value; removing the extension deletes what it stored.",
          "The extension answers a fixed set of calls over newline-delimited JSON on stdin and stdout: initialize, countModels, listModels, searchModels, getModel, listPrices, getVersion, submit, getPrediction and cancelPrediction. The same calls Replicate and Fal answer.",
          "Prices use these tariff keys, in dollars as text: usd_per_image, usd_per_run, usd_per_second, and usd_per_second_480p, usd_per_second_720p, usd_per_second_1080p, usd_per_second_4k or usd_per_second_audio for sized or sound-on seconds. A model with no tariff shows No price listed.",
          "Low, Medium and High stay on the models that ship with Riff. Choose an added provider's models under Custom.",
        ],
        related: [{ href: "/settings/extensions", label: "Open Extensions" }, { href: "/settings/keys", label: "Open Keys" }],
      },
      {
        id: "themes",
        title: "Themes",
        summary: "Riff Dark and Riff Light are theme extensions. Use them, or your own.",
        body: [
          "Choose a theme in Settings, Extensions, Themes. It applies at once and is kept. Riff Dark and Riff Light are theme extensions that Riff installs in the extensions folder; they stay installed, and you can also add your own. With no theme installed, Riff uses its dark colours.",
          "A theme extension is a folder under extensions in your data folder with a riff-extension.json whose kind is theme and whose contributes.themes lists themes: id, label, scheme (dark or light) and tokens. It has no code.",
          "Tokens are colours only: --bg, --surface, --surface-2, --surface-3, --hairline, --line, --text, --muted, --volt, --hot, --steel, --amber, --peach, --blood, --steel-text, --blood-text, --on-accent, --on-hot, --scrim, --shadow, and --chrome as a gradient. Anything left out comes from Riff Dark or Riff Light, by scheme.",
          "Riff checks text on every surface (4.5 to 1), borders (3 to 1) and button text on its fill, and refuses a theme that fails, naming the pair. The RIFF wordmark and the fonts do not change.",
        ],
        related: [{ href: "/settings/extensions", label: "Open Extensions" }],
      },
      {
        id: "provider-fields",
        title: "Provider manifest, field by field",
        summary: "What each key in riff-extension.json is for.",
        body: referenceLines(PROVIDER_MANIFEST_ROWS),
        related: [{ href: "/settings/extensions", label: "Open Extensions" }],
      },
      {
        id: "model-schema",
        title: "What a model reports",
        summary: "The fields a provider sends for each model, and what Riff does with them.",
        body: referenceLines(MODEL_SCHEMA_ROWS),
      },
      {
        id: "provider-calls",
        title: "Calls a provider module answers",
        summary: "The messages Riff sends a provider extension, and the ones it may send back.",
        body: referenceLines(CONTRACT_ROWS),
      },
      {
        id: "theme-fields",
        title: "Theme fields and colours",
        summary: "What each token in a theme is for.",
        body: referenceLines(THEME_TOKEN_ROWS),
      },
      {
        id: "tool-fields",
        title: "Tool fields",
        summary: "What each key of an extensions.json entry is for.",
        body: referenceLines(TOOL_ROWS),
      },
      {
        id: "limits",
        title: "What to expect",
        summary: "Prices, limits and what is not covered.",
        body: [
          "A per-second price is charged on the length of the sound or clip that came back. A call with no price still shows in History, with no cost.",
          "A run lasts up to 4 minutes and then fails; stopping the job stops the tool. A tool can report progress, and the message it sends shows as the progress line. A tool can ask you a question while it runs: the question appears on the Tools page with its choices, and Skip declines it. An unanswered question is declined after five minutes.",
          "Inputs can be text, numbers, switches, a list (one item per line), JSON, or a picture, sound or clip from your library (sent to the tool as a data URL, up to 20 MB, or as a short-lived HTTPS link when the input is set to `as: \"url\"`, which needs a bucket). A tool can return several pictures, sounds or clips, which are all saved, and a page it drew, which Riff shows in a box with no network and no access to the app.",
          "Set keepAlive to true on an entry to keep its server running between calls; it is closed after a minute without one. Otherwise Riff starts the server fresh for each run.",
          "Not covered: a tool that needs a live back-and-forth screen, or results that are not text, a picture, a sound, a clip or a page.",
        ],
      },
    ],
  },
  {
    id: "ai-apps",
    mcpHttp: true,
    title: "AI apps",
    summary: "Use Riff from Claude, Cursor, Codex and other AI apps.",
    sections: [
      {
        id: "connect",
        title: "Connect an AI app",
        summary: "Add Riff's address to your app, then sign in once.",
        body: [
          "Open Settings, Connect apps, pick your app by its mark and copy what it shows. Most apps add Riff with a command or a few lines of settings; Claude adds it as a custom connector.",
          "The first time the app uses Riff, it asks you to sign in. Riff then asks whether the app may see your library and prices, and whether it may start jobs with your credit, up to a daily limit you set.",
          "Every job an app starts is held on your credit first, like one you start yourself. The app says the most it will spend on each job; Riff refuses a job above that, above the app's daily limit or above your own daily cap. A clip over 200 credits waits until you agree in the app.",
          "Settings, Connect apps lists the apps you allowed and when each last used Riff. Press Change limit to set how much one may spend in a day, or Disconnect to stop it at once.",
        ],
        related: [{ href: "/settings/connect", label: "Open Connect apps" }],
      },
      {
        id: "keys",
        title: "Keys for scripts",
        summary: "For a script or an app that cannot sign in.",
        body: [
          "Make a key in Settings, Connect apps, under Keys for scripts. Riff shows the key once, so copy it then. Send it with each request as Authorization: Bearer, then the key.",
          "A key may only read, or read and start jobs up to its own daily limit, which you can change at any time. Revoke a key to stop it at once.",
          "The tools are list_assets, get_asset, estimate and job_status, and, where allowed, create_job, edit_clip, recast_video, remove_background, improve_take, reshoot and cancel_job. Prices are in credits; each job needs maxCredits and an idempotencyKey, and job_status says what a job has cost.",
        ],
        related: [{ href: "/settings/connect", label: "Open Connect apps" }],
      },
      {
        id: "jobs",
        title: "What an app can make",
        summary: "Pictures and clips, the Editor's edits, and Recast.",
        body: [
          "An app you allowed to start jobs can make pictures and clips, change a clip the way the Editor does (fix an area, extend, bridge two clips, reframe, make it sharper, add sound effects) and make an instrumental track, which the Editor itself does not make. Each edit makes a new item in Assets; the clip it started from stays as it was.",
          "It can also recast a clip: give it the clip and one picture for each person, and say who becomes whom. The draft it makes lands in Assets.",
          "Voiceover and Lip sync stay in the Editor, because they need your own word that the voice or face is yours or used with permission.",
          "Each job is priced and held on your credit before it starts, and counts against the app's daily limit.",
        ],
        related: [{ href: "/library", label: "Open Assets" }],
      },
    ],
  },
  {
    id: "r2", title: "Set up Cloudflare R2", summary: "A bucket for live generation.", ownSetup: true,
    sections: [
      { id: "bucket", title: "Create a bucket and key", summary: "Keep your bucket private; Riff signs temporary links.", body: [
        "In the Cloudflare dashboard, open R2 Object Storage and create a bucket. Copy its name.",
        "Open Manage R2 API Tokens and create an Object Read & Write token scoped to this bucket. Copy the Access Key ID and Secret Access Key once; save them only in Riff Settings, Storage.",
        "Copy the S3 API endpoint from the bucket settings. Use the host only, for example https://<ACCOUNT_ID>.r2.cloudflarestorage.com. Do not put the bucket name on the end; that goes in Bucket.",
        "In Riff Storage, choose S3. Endpoint, Region (use auto for R2), Bucket, Access key, and Secret are required. Path-style is optional and stays on for R2. Test connection, then save. Riff verifies a signed download link; no public bucket is needed.",
        "Other S3-compatible buckets work too. Use their endpoint and region. Local storage remains available for editing and saving files on this computer.",
      ], related: [{ href: "https://developers.cloudflare.com/r2/api/tokens/", label: "Cloudflare R2 API tokens" }, { href: "/settings/storage", label: "Open Storage" }] },
    ],
  },
  {
    id: "limits",
    title: "Limits",
    summary: "The numbers that are Riff's own. Everything else follows the model.",
    sections: [
      {
        id: "create-limits",
        title: "Create",
        summary: "Prompt, start frame, references and length.",
        body: [
          "Prompt: as long as the model takes. When a model lists no limit, Riff allows 1,000 characters for a clip in Create and 4,000 for an image or a Planner shot. The count in Advanced shows what will be sent.",
          "Start frame: one PNG, JPEG or WebP, up to 20 MB, Video only, and not with avatars.",
          "Avatars can go with a setting, objects and other people in one take. Style packs and style pictures work with text and pictures, not avatars. How many pictures go depends on the model: some take one, others up to 14. References shows the limit and your count; a setting picture is told to give only the place, so its people are not taken for your cast.",
          "Length, shape and size list only what the selected model renders. Seed is a whole number from 0 up to 2,147,483,646. Native sound is off until you turn it on in Advanced, and only models that list audio accept it.",
          "Match this motion takes one clip, from an upload (up to 200 MB) or Assets. Real faces only go to models that have accepted them; Riff swaps the model before spending if yours cannot.",
          capsLine,
        ],
        related: [{ href: "/generate", label: "Open Create" }, toolLink("video"), toolLink("image")],
      },
      {
        id: "recast-limits",
        title: "Recast",
        summary: "Clip length, cast size and what each mode can track.",
        body: [
          "Source clip: as long as the Recast model takes (3 to 30 seconds where it states none), up to 200 MB. Use Trim to cut a longer clip to a range, or Trim it in the Editor; nothing is spent.",
          "Cast: up to four stills as Character, Product or Outfit. Each bound still replaces one subject. Unbound subjects keep their look.",
          "With two or more characters, Recast shows who becomes whom before it starts: each person from your clip beside their character. Swap them there if it is wrong; nothing is spent until you say it looks right.",
          "Prompt: up to 4,000 characters, optional.",
          "Fast: one person talking to camera. Advanced: several people or full-body motion. Advanced + face: full body with face mesh for up to eight faces.",
          "Restyle is hidden with avatars. Swap needs the target (character, outfit or product) chosen first.",
          "Each cast piece is scored out of 100. Under 50, or unreadable, stops the draft with the held piece. 50 to 69 finishes with a QA warning.",
          "A picture gap of 0.25 to 0.5 seconds holds the last frame on export; a larger gap fails. Make it HD needs a passing appearance score or Use this take.",
        ],
        related: [{ href: "/recast", label: "Open Recast" }, { href: "/guide/recast", label: "Open the Recast guide" }],
      },
      {
        id: "planner-limits",
        part: "planner",
        title: "Planner",
        summary: "Shots, plans and formats.",
        body: [
          "A plan has as many shots as its film holds: the length in the brief, or the format's own, sets it.",
          "Every shot needs a prompt before a picture or render. Unknown camera moves are dropped.",
          "Three alternative plans needs a format and runs three planning jobs. Planning output never starts video.",
          "Make it HD makes the shots of the joined cut that are not in HD yet, and joins the film after the last of them.",
        ],
        related: [{ href: "/planner", label: "Open Planner" }],
      },
      {
        id: "editor-limits",
        title: "Editor",
        summary: "Clips, text, tracks and effects.",
        body: [
          "Text: up to 8 lines per clip, 80 characters each. Drag a text bar on the Text lane to change when it shows; drag the text on the picture to change where.",
          "Photos: each holds from half a second to 60 seconds, 3 seconds when added. A photo saved as a picture keeps its own size.",
          "Overlay track: up to 6 clips. Sound track: up to 6 clips. Drag a bar to change its start. Anything past the end of the edit is cut off on export.",
          "Speed 0.25x to 4x. Volume 0 to 200%. Zoom 1x to 4x. Transitions last 0.2 to 2 seconds and cannot be on the first clip.",
          "Clip name: up to 80 characters. Trim In and Out stay inside the source, with Out after In.",
          `Import uploads are up to 200 MB each, and a video up to ${VIDEO_IMPORT_MAX_SEC} seconds. Marked frames and mark-up ride the Reshoot path.`,
        ],
        related: [{ href: "/editor", label: "Open Editor" }],
      },
      {
        id: "library-limits",
        title: "Assets and cast",
        summary: "Images per reference and per cast member.",
        body: [
          "A style pack needs 3 to 7 images. Other reference kinds take 1 to 12.",
          "Pictures are up to 30 MB each.",
          "A cast member needs a name and one photo; a style is optional. It keeps one sheet: close-up on the left, full body on the right. With Realistic or Realistic 3D, a likeness under 70 out of 100 suggests Reshoot.",
          "Extension tools accept pictures, sounds or clips up to 20 MB each.",
        ],
        related: [{ href: "/library", label: "Open Assets" }],
      },
    ],
  },
  {
    id: "troubleshooting",
    title: "Troubleshooting",
    summary: "Keys, storage, caps, and a job that resumes.",
    sections: [
      {
        id: "rejected-key",
        title: "Rejected key",
        summary: "The key was rejected.",
        ownSetup: true,
        body: [
          "Check the key in Settings and test again.",
          "A Saved badge with the last four characters means a key is on file. Paste a new one to replace it.",
        ],
        related: [{ href: "/settings/keys", label: "Open Keys" }],
      },
      {
        id: "setup-card",
        title: "Storage setup card",
        summary: "Making pictures and clips needs a bucket.",
        ownSetup: true,
        body: [
          "The storage card replaces the prompt on Home and Create while files are kept on this computer only.",
          "Local keeps media on this computer. A model loads your pictures from a link, which needs an S3-compatible bucket.",
          "Open Storage, test a bucket, then save.",
        ],
        related: [{ href: "/settings/storage", label: "Open Storage" }, { href: "/guide/r2", label: "Set up Cloudflare R2" }],
      },
      {
        id: "cap-hit",
        title: "A cap was reached",
        summary: "The job stops and asks.",
        body: [
          (ed) => (ed.budget === "settings" ? "Raise the cap in Settings, or wait and run fewer jobs." : "Try again, or ask for less in one run. A project that reached its cap can be duplicated from Plan tools: the copy starts fresh."),
          "The message names the job cap or the project cap.",
        ],
        related: [{ href: "/settings/budget", label: "Open Budget" }],
      },
      {
        id: "resume",
        title: "A job was interrupted",
        summary: "A restart resumes queued and running jobs.",
        body: [
          "The card stays Working. Riff collects the same run. It does not submit again.",
          "Leave the app open until Ready, or come back after a restart. The job is still there.",
        ],
      },
    ],
  },
];

/** The Settings pages a line can name as "Settings, Models"; the Guide shows each name as a link to its page. */
export const GUIDE_SETTINGS_PAGES: Readonly<Record<string, string>> = { Keys: "/settings/keys", Storage: "/settings/storage", Models: "/settings/models", Quality: "/settings/quality", Budget: "/settings/budget", Extensions: "/settings/extensions", Advanced: "/settings/advanced" };

/** A link a deployment can follow: not a hidden tool's page, nor the catalog page of an entry the deployment leaves out. */
export function linkShown(ed: Deployment, href: string): boolean {
  if (linkState(ed, href) === "hidden" || keyRouteHidden(ed, href) || billingRouteHidden(ed, href) || budgetRouteHidden(ed, href) || ownSettingsRouteHidden(ed, href)) return false;
  const catalog = /^\/(?:features|tools)\/([^/?#]+)/.exec(href);
  const row = catalog ? catalogById(catalog[1]!) : null;
  return !row || catalogShown(row, ed);
}

/**
 * The Guide a deployment shows: topics and sections about a tool it leaves out are dropped, and so are links to them. Where
 * the service runs Riff, the sections on running it yourself (keys, the data folder) are dropped too.
 */
export function guideTopicsFor(ed: Deployment): readonly GuideTopic[] {
  const ownSetup = ed.secrets === "saved" && ed.settings === "person";
  const topics = ALL_GUIDE_TOPICS.filter(topic => (!topic.part || toolShown(ed, topic.part)) && !(topic.ownSetup && !ownSetup) && !(topic.mcpHttp && ed.mcpHttp !== "on") && !(topic.budget && ed.budget !== "settings"));
  const shown = new Set(topics.map(topic => topic.id));
  // A link to a Guide topic this deployment leaves out goes too.
  const guideLinkShown = (href: string) => { const topic = /^\/guide\/([^/?#]+)/.exec(href)?.[1]; return !topic || shown.has(topic); };
  return topics.map(topic => ({
    ...topic,
    sections: topic.sections
      .filter(section => (!section.part || toolShown(ed, section.part)) && !(section.ownSetup && !ownSetup) && !(section.balance && ed.credits !== "prepaid"))
      .map(section => ({
        ...section,
        body: section.body.flatMap(line => (typeof line === "string" ? [line] : (line(ed) ?? []))),
        ...(section.related ? { related: section.related.filter(link => linkShown(ed, link.href) && guideLinkShown(link.href)) } : {}),
      })),
  }));
}

export const GUIDE_TOPICS: readonly GuideTopic[] = guideTopicsFor(deployment);

/** How the topics are grouped in the list, so a person can see where they are. Every topic belongs to one group. */
export const GUIDE_GROUPS: ReadonlyArray<{ label: string; ids: readonly string[] }> = [
  { label: "Start here", ids: ["start", "explore"] },
  { label: "Tools", ids: ["generate", "cameras", "styles", "motion", "blocked-shot", "recast", "planner", "editor"] },
  { label: "Your work", ids: ["library", "memory", "usage"] },
  { label: "Costs", ids: ["pricing", "spending"] },
  { label: "Models and extensions", ids: ["quality", "models", "connect", "ai-apps"] },
  { label: "Help", ids: ["r2", "limits", "troubleshooting"] },
];

export function topicHref(id: string): string {
  return id === "start" ? "/guide" : `/guide/${id}`;
}

export function guideTopic(id: string | undefined): GuideTopic | null {
  return GUIDE_TOPICS.find(row => row.id === (id ?? "start")) ?? null;
}

export function allGuideSections(): Array<{ topic: GuideTopic; section: GuideSection }> {
  const rows: Array<{ topic: GuideTopic; section: GuideSection }> = [];
  for (const topic of GUIDE_TOPICS) {
    for (const section of topic.sections) {
      rows.push({ topic, section });
    }
  }
  return rows;
}
