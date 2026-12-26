import { LATEST_LIBRARY } from "../../blocking/library.js";
import { wordsToImprove } from "../../harness/improve.js";
import { REVIEW_OPENING } from "../../planner/passes.js";
import { LAST_FRAME_OPENING } from "../../planner/last-frame.js";
import { PLANNER_OPENING } from "../../planner/storyboard.js";
import type { Prediction, PredictionStatus } from "../models.js";

export const FAKE_SCENARIOS = ["success", "failure", "slow", "cancelled", "restart-mid-job"] as const;
const PLAN_SCENARIOS = ["invalid-json", "plan-ok", "plan-over", "plan-cast", "plan-product", "plan-places", "plan-long", "improve-ok", "improve-same", "scene-ok", "tailor-ok"] as const;
export type FakeScenario = (typeof FAKE_SCENARIOS)[number] | (typeof PLAN_SCENARIOS)[number];

export const FAKE_CLIP_URL = "https://files.example/fake/clip.mp4";
export const FAKE_HD_CLIP_URL = "https://files.example/fake/clip-hd.mp4";
export const FAKE_QA_JSON = '{"identity":86,"style":70,"motion":80}';
export const FAKE_CRITIC_JSON = '{"identity":86,"style":70,"motion":80,"adherence":{"shotType":true,"cast":null,"camera":true,"endState":null,"rules":null},"realism":72}';
export const FAKE_CRITIC_FAIL_JSON = '{"identity":86,"style":70,"motion":80,"adherence":{"shotType":false,"cast":null,"camera":true,"endState":null,"rules":null},"realism":72}';
export const FAKE_QA_FAIL_JSON = '{"identity":69,"style":69,"motion":50}';
export const FAKE_TAGS_JSON = '{"tags":["rain","boat","neon"]}';
/** A valid layout scene, for the fake planner when it is asked to stage a shot. */
export const FAKE_LAYOUT_SCENE_JSON = JSON.stringify({
  version: 2, library: LATEST_LIBRARY.version, aspect: "16:9", fps: 24, durationSec: 4,
  subjects: [{ id: "s1", label: "Subject", asset: "person", shape: "capsule", size: [0.5, 1.75, 0.3], color: "#ff3366", facing: "travel", keys: [{ t: 0, pos: [-2, 0.875, 0], yaw: 0 }, { t: 3, pos: [2, 0.875, 0], yaw: 0 }], clips: [{ t: 3.2, clip: "wave" }] }],
  camera: { lens: 35, ease: "smooth", keys: [{ t: 0, pos: [0, 1.6, 8], target: [0, 1, 0] }, { t: 4, pos: [0, 1.6, 5], target: [0, 1, 0] }] },
  cuts: [], notes: "A person crosses the frame.",
});
export const FAKE_SCENE_PLACES_JSON = '{"summary":"A harbour village at dusk.","places":[{"name":"lighthouse","what":"tall tower on the left"},{"name":"market square","what":"stalls in the centre"}]}';
export const FAKE_SCENE_JSON =
  '{"scene":"A figure stands on rain-wet asphalt.","camera":"eye level, medium","action":"The figure turns toward the light."}\nA figure in a dark coat turns on rain-wet asphalt and walks toward a street lamp.';

export const FAKE_TREATMENT = 'Notes: keep it to two places.\n{"logline":"A paper boat crosses a rainy city.","treatment":"A paper boat is set on a gutter stream and carried through the rain to the harbour.","tone":"Small and brave.","scenes":[{"name":"Street","purpose":"Launch the boat"},{"name":"Harbour","purpose":"It reaches the sea"}],"look":{"palette":"wet greys with one red boat","lens":"24mm low to the water","light":"street lamps in rain","texture":"glossy wet asphalt","grade":"cool, red kept bright"},"places":[{"name":"Harbour","dressing":"moored fishing boats, rope coils","time":"dusk","weather":"light rain"}],"wardrobe":[{"name":"Maya","clothes":"yellow raincoat"}],"props":[{"name":"paper boat","look":"folded from red newspaper"}]}';
export const FAKE_BEATS = 'Notes: three beats.\n{"beats":[{"scene":"Street","beat":"A child sets the boat on the stream","feeling":"hope"},{"scene":"Street","beat":"The boat spins past a drain","feeling":"danger"},{"scene":"Harbour","beat":"It floats out under the lights","feeling":"relief"}]}';
/** The review always moves shot 1 to a wide, so a test can see its edit land. */
export const FAKE_REVIEW = 'Notes: open wide.\n{"edits":[{"shot":1,"shotType":"wide","cameraMotion":"slow push in"}]}';

export function fakeTextOutput(scenario: FakeScenario, prompt: string): string {
  if (prompt.includes("[replacement-stop]")) return '{"identity":20,"style":20,"motion":80}';
  if (prompt.includes("[qa-fail]")) return FAKE_QA_FAIL_JSON;
  if (prompt.includes("[qa-weak-motion]")) return '{"identity":86,"style":80,"motion":40}';
  if (prompt.includes("[qa-unreadable]")) return "the identity looks fine";
  if (prompt.includes("\"adherence\"")) return prompt.includes("[qa-adherence-fail]") ? FAKE_CRITIC_FAIL_JSON : prompt.includes("[qa-gentle-motion]") ? FAKE_CRITIC_JSON.replace(/"motion":\s*\d+/, '"motion":60') : FAKE_CRITIC_JSON;
  if (prompt.includes("[tags]")) return FAKE_TAGS_JSON;
  // The look at a clip's last frame: everybody can always be made out in it here.
  if (prompt.startsWith(LAST_FRAME_OPENING)) return '{"characters":99}';
  // The look at a Planner still: clean unless the request carries "[check:duplicate,fused]" (those faults) or "[check-bad]".
  if (prompt.startsWith("You check one generated picture for faults")) {
    if (prompt.includes("[check-bad]")) return "I cannot say.";
    const found = (/\[check:([a-z,]+)\]/.exec(prompt)?.[1] ?? "").split(",").filter(Boolean);
    const keys = [...prompt.matchAll(/^\d+\. ([a-z]+): /gm)].map((m) => m[1]!);
    return `Here is my check.\n${JSON.stringify(Object.fromEntries(keys.map((key) => [key, found.includes(key) ? `yes: scripted ${key} fault, left of frame` : "no"])))}`;
  }
  // Planning in passes: each pass has its own scripted answer, with notes before the JSON as a real model may write.
  if (prompt.startsWith("Write the treatment for a short film")) return prompt.includes("[pass-bad]") ? "no treatment here" : FAKE_TREATMENT;
  if (prompt.startsWith("Break this treatment into beats")) return FAKE_BEATS;
  if (prompt.startsWith(REVIEW_OPENING)) return FAKE_REVIEW;
  if (prompt.includes('{"product":"what it is')) return '{"product":"light blue smartphone","look":"a light blue phone with three round rear cameras in a vertical row and a flat glass screen","use":"held in one hand, tapped and swiped"}';
  switch (scenario) {
    case "invalid-json":
      return "this is not a shot list";
    case "plan-ok":
      return VALID_PLAN_JSON;
    case "plan-over":
      return OVER_LIMIT_PLAN_JSON;
    case "plan-cast":
      return CAST_PLAN_JSON;
    case "plan-product":
      return PRODUCT_PLAN_JSON;
    case "plan-places":
      return PLACES_PLAN_JSON;
    case "plan-long":
      return LONG_LINE_PLAN_JSON;
    case "scene-ok":
      return FAKE_LAYOUT_SCENE_JSON;
    case "tailor-ok": {
      // Tailor: every sentence tagged [riff] is something the app already says and is taken out. "[tailor-long-once]" answers
      // with the whole direction first, so the retry is exercised.
      const direction = (prompt.split("\nDirection: ")[1] ?? "").trim();
      if (direction.includes("[tailor-long-once]") && !prompt.includes("The previous answer was too long")) return JSON.stringify({ prompt: direction });
      return JSON.stringify({ prompt: direction.split(/(?<=\.)\s+/).filter((sentence) => !sentence.includes("[riff]")).join(" ").replace("[tailor-long-once] ", "") });
    }
    case "improve-ok":
    case "improve-same": {
      const original = wordsToImprove(prompt);
      return JSON.stringify({ prompt: scenario === "improve-same" ? original : `Wide shot. ${original} Camera: static.` });
    }
    default:
      if (prompt.includes('"likeness"')) return '{"likeness":88}';
      if (prompt.includes('"pick":1')) return prompt.includes("[pick-2]") ? '{"pick":2,"reason":"Cleaner composition."}' : prompt.includes("[pick-bad]") ? "no idea" : '{"pick":1,"reason":"Closer to the prompt."}';
      if (prompt.includes('"identity":0')) return FAKE_QA_JSON;
      if (prompt.includes('"tags":["tag"]')) return FAKE_TAGS_JSON;
      if (prompt.includes('"places":[{"name"')) return FAKE_SCENE_PLACES_JSON;
      return FAKE_SCENE_JSON;
  }
}

const overShot = (i: number) => ({
  prompt: `Shot ${i} of the paper boat`,
  durationSec: 4,
  cameraPreset: "push-in",
  mood: "",
  lighting: "",
  cut: i === 1 ? "hard" : "continue",
  references: [],
});

export const OVER_LIMIT_PLAN_JSON = JSON.stringify({
  story: "",
  shots: Array.from({ length: 24 }, (_, i) => overShot(i + 1)),
});

export const VALID_PLAN_JSON = JSON.stringify({
  story: "A paper boat finds the sea.",
  shots: [
    {
      prompt: "A paper boat on rain-wet asphalt",
      durationSec: 4,
      cameraPreset: "push-in",
      mood: "quiet",
      lighting: "neon rain",
      framing: "establishing",
      cut: "hard",
      references: [],
    },
    {
      prompt: "The boat slips under a bridge",
      durationSec: 4,
      cameraPreset: "push-in",
      mood: "hopeful",
      lighting: "overcast",
      cut: "continue",
      references: [],
    },
  ],
});

/** A plan with an invented person and spoken lines, for the cast lock and the voice track. */
export const CAST_PLAN_JSON = JSON.stringify({
  story: "",
  characters: [{ name: "Maya", look: "30s, short black hair, green bomber jacket" }, { name: "Narrator", look: "" }],
  shots: [
    { prompt: "Maya holds the bottle up to the phone camera in a sunny kitchen", durationSec: 3, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Maya"], dialogue: [{ who: "Maya", line: "I have used this every single morning for a month and I am never going back" }] },
    { prompt: "Close on the bottle on the counter", durationSec: 4, cameraPreset: "push-in", mood: "", lighting: "", cut: "hard", references: [], cast: [] },
  ],
});

/** A product ad: one shot shows the product, one does not. */
export const PRODUCT_PLAN_JSON = JSON.stringify({
  story: "",
  characters: [{ name: "Maya", look: "30s, short black hair, green bomber jacket" }],
  shots: [
    { prompt: "Maya swipes through photos on the phone", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Maya", "the light blue smartphone"] },
    { prompt: "Maya laughs on a sunny street", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Maya"] },
  ],
});

/** A day that moves between two places. */
export const PLACES_PLAN_JSON = JSON.stringify({
  story: "",
  scene: { setting: "a sunny kitchen", lighting: "morning sun", props: "", colours: "", camera: "" },
  places: [{ name: "kitchen", setting: "a small sunny kitchen with pastel cupboards", lighting: "morning sun" }, { name: "rooftop", setting: "a city rooftop with string lights", lighting: "dusk" }],
  shots: [
    { prompt: "Maya makes coffee", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], location: "kitchen" },
    { prompt: "Maya dances", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], location: "rooftop" },
  ],
});

/** One spoken part far longer than any clip. */
export const LONG_LINE_PLAN_JSON = JSON.stringify({
  story: "",
  shots: [
    { prompt: "Maya talks to the phone camera", durationSec: 6, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Maya"], dialogue: [{ who: "Maya", line: "I tried every cold brew in the shop and none of them tasted like this one. It is smooth, it is not bitter, and it keeps me going through the whole morning. Honestly I buy two boxes every week now and my sister does too." }] },
  ],
});

export function isFakeScenario(value: string): value is FakeScenario {
  return (FAKE_SCENARIOS as readonly string[]).includes(value) || (PLAN_SCENARIOS as readonly string[]).includes(value);
}

export function scenarioFromInput(input: Record<string, unknown>): FakeScenario {
  const raw = input.scenario;
  if (typeof raw === "string" && isFakeScenario(raw)) return raw;
  const prompt = typeof input.prompt === "string" ? input.prompt : "";
  if (prompt.includes("[replacement-stop]")) return "success";
  // The planning steps answer with their own scripted replies, whatever tag the brief carries.
  if (/^(?:Write the treatment for a short film|Break this treatment into beats)/.test(prompt) || prompt.startsWith(REVIEW_OPENING)) return "success";
  if (prompt.includes("[qa-fail]")) return "success";
  if (prompt.includes("[qa-unreadable]")) return "success";
  if (prompt.includes("[fail]")) return "failure";
  if (prompt.includes("[slow]")) return "slow";
  if (prompt.includes("[cancel]")) return "cancelled";
  if (prompt.includes("[restart]")) return "restart-mid-job";
  if (prompt.includes("[json-bad-twice]")) return "invalid-json";
  if (prompt.includes("You stage a video shot as 3D clay figures")) return "scene-ok";
  if (prompt.includes("You shorten a person's direction for a video recast")) return "tailor-ok";
  if (prompt.includes("[improve-same]")) return "improve-same";
  if (prompt.includes("[improve]")) return "improve-ok";
  if (prompt.includes("Previous output was unreadable")) return "plan-ok";
  if (prompt.includes("[json-bad]")) return "invalid-json";
  if (prompt.includes("[over]")) return "plan-over";
  if (prompt.includes("[plan-cast]")) return "plan-cast";
  if (prompt.includes("[plan-product]")) return "plan-product";
  if (prompt.includes("[plan-places]")) return "plan-places";
  if (prompt.includes("[plan-long]")) return "plan-long";
  if (prompt.includes('"identity":0') && prompt.includes('"style":0')) return "success";
  if (prompt.includes('"tags":["tag"]') || prompt.includes("[tags]")) return "success";
  if (prompt.includes('{"likeness":0}') || prompt.includes('{"pick":1,')) return "success";
  if (prompt.includes("[plan]") || prompt.startsWith(PLANNER_OPENING) || prompt.includes("Return JSON only")) return "plan-ok";
  return "success";
}

function step(id: string, status: PredictionStatus, extra: Partial<Prediction> = {}): Prediction {
  return {
    id,
    status,
    output: extra.output ?? null,
    error: extra.error ?? null,
    costUsd: extra.costUsd ?? null,
    urls: extra.urls ?? { get: `https://files.example/fake/predictions/${id}`, cancel: null },
  };
}

export function pollSequence(
  id: string,
  scenario: FakeScenario,
  output?: Prediction["output"],
  failMessage = "The model could not make this clip.",
): Prediction[] {
  const done: Prediction = step(id, "succeeded", { output: output ?? FAKE_CLIP_URL });
  switch (scenario) {
    case "success":
      return [step(id, "starting"), step(id, "processing"), done];
    case "failure":
      return [
        step(id, "starting"),
        step(id, "failed", { error: failMessage }),
      ];
    case "slow":
      return [step(id, "starting"), step(id, "processing"), step(id, "processing"), step(id, "processing"), done];
    case "cancelled":
      return [step(id, "starting"), step(id, "processing")];
    case "restart-mid-job":
      return [step(id, "starting"), step(id, "processing"), step(id, "processing"), done];
    case "invalid-json":
      return [step(id, "starting"), step(id, "succeeded", { output: "this is not a shot list" })];
    case "plan-ok":
      return [step(id, "starting"), step(id, "succeeded", { output: VALID_PLAN_JSON })];
    case "plan-over":
      return [step(id, "starting"), step(id, "succeeded", { output: OVER_LIMIT_PLAN_JSON })];
    case "plan-cast":
      return [step(id, "starting"), step(id, "succeeded", { output: CAST_PLAN_JSON })];
    case "plan-product":
      return [step(id, "starting"), step(id, "succeeded", { output: PRODUCT_PLAN_JSON })];
    case "plan-places":
      return [step(id, "starting"), step(id, "succeeded", { output: PLACES_PLAN_JSON })];
    case "plan-long":
      return [step(id, "starting"), step(id, "succeeded", { output: LONG_LINE_PLAN_JSON })];
    case "scene-ok":
      return [step(id, "starting"), step(id, "succeeded", { output: FAKE_LAYOUT_SCENE_JSON })];
    case "improve-ok":
    case "improve-same":
    case "tailor-ok":
      return [step(id, "starting"), step(id, "succeeded", { output: output ?? "" })];
  }
}
