/** A fixed set of prompts for checking the compiler and, only with approval, comparing raw against compiled output live. */
export type EvalKind = "person" | "product" | "creature" | "dialogue" | "camera" | "stylized" | "two-person" | "script";
export interface EvalPrompt { id: string; kind: EvalKind; photoreal: boolean; text: string; shotType?: string; dialogue?: { who: string; line: string } }

export const EVAL_PROMPTS: readonly EvalPrompt[] = [
  { id: "person-1", kind: "person", photoreal: true, text: "A woman in a green coat waits at a bus stop in light rain, 8k, ultra detailed.", shotType: "medium" },
  { id: "person-2", kind: "person", photoreal: true, text: "An older man laughs while he repairs a bicycle in his garage, hyperrealistic.", shotType: "close" },
  { id: "person-3", kind: "person", photoreal: false, text: "A child in a yellow raincoat jumps in a puddle.", shotType: "wide" },
  { id: "product-1", kind: "product", photoreal: true, text: "A glass bottle of olive oil on a wooden counter beside fresh bread, masterpiece.", shotType: "medium" },
  { id: "product-2", kind: "product", photoreal: false, text: "A pair of white sneakers rotates on a plain grey pedestal.", shotType: "medium" },
  { id: "creature-1", kind: "creature", photoreal: false, text: "A small red fox runs across a snowy field at dawn.", shotType: "wide" },
  { id: "creature-2", kind: "creature", photoreal: false, text: "A paper dragon unfolds and takes flight over a night market." },
  { id: "dialogue-1", kind: "dialogue", photoreal: false, text: "Mara looks into the camera and answers calmly.", shotType: "close", dialogue: { who: "Mara", line: "We leave at dawn." } },
  { id: "dialogue-2", kind: "dialogue", photoreal: false, text: "Ines laughs and answers in French.", shotType: "medium-close", dialogue: { who: "Ines", line: "Je suis prête." } },
  { id: "camera-1", kind: "camera", photoreal: false, text: "A lighthouse on a cliff as storm clouds gather.", shotType: "extreme-wide" },
  { id: "camera-2", kind: "camera", photoreal: false, text: "A cyclist rides through a tunnel of trees.", shotType: "medium" },
  { id: "camera-3", kind: "camera", photoreal: false, text: "A chef plates a dessert in a quiet kitchen.", shotType: "extreme-close" },
  { id: "stylized-1", kind: "stylized", photoreal: false, text: "A cel-shaded robot waters plants on a balcony." },
  { id: "stylized-2", kind: "stylized", photoreal: false, text: "A watercolour harbour at sunset with small boats." },
  { id: "stylized-3", kind: "stylized", photoreal: false, text: "A clay-animation bakery with a smiling cat behind the counter." },
  { id: "two-1", kind: "two-person", photoreal: false, text: "Two friends share an umbrella and argue about directions.", shotType: "medium" },
  { id: "two-2", kind: "two-person", photoreal: true, text: "Two coworkers review a drawing at a drafting table, highly detailed.", shotType: "medium" },
  { id: "two-3", kind: "two-person", photoreal: false, text: "A mother and daughter plant seeds in a window box.", shotType: "close" },
  { id: "script-1", kind: "script", photoreal: false, text: "INT. KITCHEN - MORNING. Sunlight crosses the table. A kettle starts to whistle." },
  { id: "script-2", kind: "script", photoreal: true, text: "EXT. STREET - NIGHT. Neon puddles reflect a passing taxi, 4k, masterpiece." },
  { id: "script-3", kind: "script", photoreal: false, text: "INT. LIBRARY - DAY. A student finds a note tucked inside an old book." },
  { id: "person-4", kind: "person", photoreal: true, text: "A street musician plays violin under a bridge, ultra detailed.", shotType: "medium-close" },
  { id: "product-3", kind: "product", photoreal: false, text: "A ceramic mug steams beside an open notebook." },
  { id: "creature-3", kind: "creature", photoreal: false, text: "A heron stands still in shallow water as ripples spread." },
];

export const PHOTOREAL_EVALS = EVAL_PROMPTS.filter((p) => p.photoreal);

/** Blocked-shot prompts. Kept apart from the 24 so their snapshots do not move; the compile checks run on the fake provider. */
export interface LayoutEvalPrompt { id: string; text: string; preset: string; subjects: Array<{ label: string; action: string }> }
export const LAYOUT_EVAL_PROMPTS: readonly LayoutEvalPrompt[] = [
  { id: "layout-crossing", text: "Two people cross paths on a busy street at dusk.", preset: "static", subjects: [{ label: "Alex", action: "walks left to right" }, { label: "Sam", action: "walks right to left" }] },
  { id: "layout-turntable", text: "A pair of white sneakers on a grey pedestal.", preset: "orbit-left", subjects: [{ label: "Sneakers", action: "stands still" }] },
  { id: "layout-chase", text: "A red car races past a parked van on a coastal road.", preset: "pan-left", subjects: [{ label: "Car", action: "drives fast" }, { label: "Van", action: "is parked" }] },
  { id: "layout-pushin", text: "A violinist plays alone on a stage.", preset: "push-in", subjects: [{ label: "Violinist", action: "plays" }] },
];
