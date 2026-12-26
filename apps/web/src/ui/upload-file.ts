"use client";

import { deployment } from "@/brand";

const json = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

type UploadOptions = { reference?: boolean; recastSource?: boolean; signal?: AbortSignal };

/** The app's own upload: the file goes to the app, which checks and stores it. */
function viaApp(file: File, opts: UploadOptions): Promise<Response> {
  const form = new FormData();
  form.set("file", file);
  const url = opts.recastSource ? "/api/recast/source" : opts.reference ? "/api/uploads?reference=1" : "/api/uploads";
  return fetch(url, { method: "POST", body: form, signal: opts.signal });
}

/**
 * Sends a file the person added, and answers what the app's upload answers (the new asset, or a refusal in plain words).
 * Where the deployment sends uploads straight to storage (`deployment.uploads`), the file goes there on a signed link
 * and the app then checks it, so a large clip never passes through the app; anything that cannot go that way (a storage
 * that signs no links, a file of no known type, the link failing) goes to the app as before. `reference` also saves the
 * picture as a reference; `recastSource` saves a clip as Recast's source, with what Recast learns from it.
 */
export async function postUpload(file: File, opts: UploadOptions = {}): Promise<Response> {
  if (deployment.uploads !== "direct" || !file.type) return viaApp(file, opts);
  const start = await fetch("/api/uploads/direct", { ...json({ type: file.type, size: file.size }), signal: opts.signal });
  // Too big, or over the person's storage: the refusal is the answer.
  if (!start.ok) return start;
  const plan = (await start.json().catch(() => ({ direct: false }))) as { direct?: boolean; key?: string; url?: string; headers?: Record<string, string> };
  if (!plan.direct || !plan.key || !plan.url) return viaApp(file, opts);
  try {
    const put = await fetch(plan.url, { method: "PUT", body: file, headers: plan.headers ?? {}, signal: opts.signal });
    if (!put.ok) throw new Error(`storage answered ${put.status}`);
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    // The storage could not be reached from here: the app takes the file instead.
    return viaApp(file, opts);
  }
  return fetch("/api/uploads/direct/complete", { ...json({ key: plan.key, name: file.name, reference: opts.reference === true, recastSource: opts.recastSource === true }), signal: opts.signal });
}

/** Why the app would not keep a file, in the words it answered with. */
export class UploadRefused extends Error {}

/** The asset an upload saved. A refusal throws the app's own reason, so the person learns what to change. */
export async function uploadedAsset(response: Response): Promise<string> {
  const body = (await response.json().catch(() => ({}))) as { assetId?: string; message?: string; hint?: string };
  if (response.ok && body.assetId) return body.assetId;
  throw body.message ? new UploadRefused([body.message, body.hint].filter(Boolean).join(" ")) : new Error("upload");
}
