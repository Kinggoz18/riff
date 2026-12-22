import { planTemplate, workById, type ModelOverride, type NativeOutput, type ReferenceUse, type Work } from "@riff/core";

const FORM_KEY = "riff.generate.form";
export const START_KEY = "riff.generate.start";
const START_WINDOW_MS = 30_000;

/**
 * Home hands its prompt to Create through the saved Create form, so Create stays the one place that checks inputs,
 * shows the estimate and starts work. `run` asks Create to start once, as soon as its own checks pass.
 */
export type HandoffRef = { use: ReferenceUse; name: string; thumb: string | null };

/** Puts only the words into Create's saved form, so the person reviews the settings before anything is spent. */
export function queuePromptOnly(prompt: string) {
  try {
    const raw = sessionStorage.getItem(FORM_KEY);
    const saved = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    sessionStorage.setItem(FORM_KEY, JSON.stringify({ ...saved, prompt, mode: "text", step: "shot" }));
    sessionStorage.removeItem(START_KEY);
  } catch {
    /* storage blocked: Create opens with an empty form */
  }
}

/**
 * "Try this" on a work in Explore opens its tool with `?try=<work id>`. The choice travels in the address, not in the browser's
 * storage, so it survives signing in (which clears that storage) and leaves nothing behind: Create looks the work up in the
 * public works list and fills its form from it.
 */
export function tryThisHref(work: Work): string {
  if (!work.try.create) return work.try.href;
  const [path, query = ""] = work.try.href.split("?");
  const params = new URLSearchParams(query);
  params.set("try", work.id);
  return `${path}?${params}`;
}

/** Create, as it opens: takes `?try=` off the address and puts that work's words, output and shape into the saved form. */
export function takeTryThis() {
  try {
    const url = new URL(window.location.href);
    const id = url.searchParams.get("try");
    if (id === null) return;
    url.searchParams.delete("try");
    window.history.replaceState(window.history.state, "", url);
    const work = workById(id);
    if (work?.try.create) queueTryThis(work.prompt, work.try.create);
  } catch {
    /* Create opens with its current form */
  }
}

/** The work's words, output and the shape, size, length and style it used go into Create's saved form, to be checked before anything is spent. */
function queueTryThis(prompt: string, create: NonNullable<Work["try"]["create"]>) {
  try {
    const raw = sessionStorage.getItem(FORM_KEY);
    const saved = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const formats = saved.formats && typeof saved.formats === "object" ? (saved.formats as Record<string, Record<string, unknown>>) : {};
    const { output, stylePresetId, ...shape } = create;
    const format = { ...formats[output], ...shape };
    // Create keeps a saved format only when it is whole, so a partial one is left for Create's own default to fill.
    const whole = typeof format.aspectRatio === "string" && typeof format.resolution === "string";
    sessionStorage.setItem(FORM_KEY, JSON.stringify({ ...saved, prompt, output, mode: "text", step: "shot", ...(stylePresetId ? { stylePresetId, overrideLook: true } : {}), ...(whole ? { formats: { ...formats, [output]: format } } : {}) }));
    sessionStorage.removeItem(START_KEY);
  } catch {
    /* storage blocked: Create opens with its current form */
  }
}

export function queueMotionOnly(assetId: string, name: string) {
  try {
    const raw = sessionStorage.getItem(FORM_KEY);
    const saved = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    sessionStorage.setItem(FORM_KEY, JSON.stringify({ ...saved, output: "video", mode: "text", step: "motion", motionClip: { assetId, name }, blocking: { mode: "off", scene: null } }));
    sessionStorage.removeItem(START_KEY);
  } catch { /* Create opens with its current motion settings. */ }
}

/** The idea typed after /plan, kept for Planner to read when it opens. */
export const PLANNER_IDEA_KEY = "riff.planner.idea";
const PLANNER_TEMPLATE_KEY = "riff.planner.template";

export function queueIdea(text: string, templateId?: string) {
  try {
    sessionStorage.setItem(PLANNER_IDEA_KEY, text);
    if (templateId) sessionStorage.setItem(PLANNER_TEMPLATE_KEY, templateId);
    else sessionStorage.removeItem(PLANNER_TEMPLATE_KEY);
  } catch { /* Planner opens empty */ }
}

export function takePlannerIdea() {
  try {
    const idea = sessionStorage.getItem(PLANNER_IDEA_KEY);
    const template = planTemplate(sessionStorage.getItem(PLANNER_TEMPLATE_KEY));
    sessionStorage.removeItem(PLANNER_IDEA_KEY);
    sessionStorage.removeItem(PLANNER_TEMPLATE_KEY);
    return idea ? { idea, template } : null;
  } catch { return null; }
}

export function queueGenerateStart({ prompt, output, format, run, refs = [], blocking = false, picks = {} }: { prompt: string; output: "video" | "still"; format: NativeOutput; run: boolean; refs?: HandoffRef[]; blocking?: boolean; picks?: Partial<Record<"videoPreview" | "image" | "imageEdit", ModelOverride>> }) {
  try {
    const raw = sessionStorage.getItem(FORM_KEY);
    const saved = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const formats = saved.formats && typeof saved.formats === "object" ? (saved.formats as Record<string, unknown>) : {};
    // A start from Home runs at once, so it begins from a clean form: no earlier end frame, model pick, seed, cast or look
    // rides along unseen. Only each output's shape, length and size carry over, as preferences, with the model and quality
    // chosen on Home.
    const base = run ? {} : saved;
    sessionStorage.setItem(FORM_KEY, JSON.stringify({
      ...base,
      prompt,
      output,
      mode: "text",
      step: run ? "shot" : "look",
      formats: { ...formats, [output]: format },
      refs,
      stylePresetId: null,
      cameraPresetId: null,
      motionClip: null,
      // Blocking is chosen on Home and set up on Create, where the layout is reviewed before anything is spent.
      blocking: { mode: blocking && output === "video" ? "model" : "off", scene: null },
      useAs: output === "still" && refs.length > 0 ? "edit" : "keyframe",
      ...(Object.keys(picks).length ? { picks } : {}),
    }));
    if (run) sessionStorage.setItem(START_KEY, String(Date.now()));
    else sessionStorage.removeItem(START_KEY);
  } catch {
    /* storage blocked: Create opens with an empty form */
  }
}

/** Reads and clears a pending start. A start older than the window is dropped, so it never fires later by surprise. */
export function takeGenerateStart(now = Date.now()): number | null {
  try {
    const raw = sessionStorage.getItem(START_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(START_KEY);
    const at = Number(raw);
    return Number.isFinite(at) && now - at >= 0 && now - at < START_WINDOW_MS ? at : null;
  } catch {
    return null;
  }
}

export function startStillFresh(at: number | null, now = Date.now()): boolean {
  return at !== null && now - at < START_WINDOW_MS;
}
