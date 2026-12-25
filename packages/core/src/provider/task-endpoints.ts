/** An id without the version or model named after it (`owner/name:version`). A provider named before it (`fal:owner/name`) stays. */
const bare = (id: string) => id.replace(/^([^:]*\/[^:]*):.*$/, "$1");

/**
 * The same model's endpoint for the other task, where a provider splits one model by what it starts from:
 * `…/text-to-video` and `…/image-to-video` are one model. Null for an id that names neither.
 */
export function taskTwin(id: string): string | null {
  const key = bare(id);
  if (/\/text-to-video$/.test(key)) return key.replace(/text-to-video$/, "image-to-video");
  if (/\/image-to-video$/.test(key)) return key.replace(/image-to-video$/, "text-to-video");
  return null;
}

/**
 * Models a provider splits into three endpoints: words alone, a start picture, and reference pictures. One entry in the list
 * is the whole model, and a clip goes to the endpoint that takes what it sends (`endpointForInputs`).
 */
const SPLIT_BY_TASK: ReadonlySet<string> = new Set(["alibaba/happy-wan", "bytedance/seedance-2.6", "bytedance/seedance-2.6/flash", "kling/v4.5-preview", "pixverse/v7"]);
const TASKS = ["text-to-video", "image-to-video", "reference-to-video"] as const;

/** The endpoint of the same model for a task, where its provider splits it three ways, with the provider named before it if it was. Null for every other model. */
export function taskEndpoint(id: string, task: (typeof TASKS)[number]): string | null {
  const hit = /^(.+)\/(?:text|image|reference)-to-video$/.exec(bare(id));
  return hit && SPLIT_BY_TASK.has(hit[1]!.replace(/^[a-z]+:/, "")) ? `${hit[1]}/${task}` : null;
}

/** The other endpoints of the same model, however its provider splits it. Empty for a model with one endpoint. */
export function taskSiblings(id: string): string[] {
  const key = bare(id), twin = taskTwin(key);
  const split = TASKS.flatMap((task) => taskEndpoint(key, task) ?? []);
  return split.length ? split.filter((other) => other !== key) : twin ? [twin] : [];
}
