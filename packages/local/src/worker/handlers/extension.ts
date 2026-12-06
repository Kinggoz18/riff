import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { assertExtensionPayload, extensionCallUsd, invalidInput, iso, newId, RiffError, usdToMicros, type ClaimedJob, type Clock, type ExtensionInput, type ExtensionResult, type Repository, type Storage, type UsageMeter } from "@riff/core";
import { writeFile } from "node:fs/promises";
import { assetLink } from "./input-urls.js";
import { checkExtensionCost } from "../../mcp/client.js";
import { askPerson } from "../../mcp/questions.js";
import { McpSession, pooledSession } from "../../mcp/session.js";
import { loadExtensions } from "../../mcp/extensions.js";
import { extractPoster, probeMedia } from "../../ffmpeg/poster.js";
import { assertImageOutput, assertVideoOutput } from "../../ffmpeg/validate.js";
import { jobTmpDir, putObjectFile, removeDir } from "../../ffmpeg/files.js";
import { recordCharge } from "../../usage/record.js";
import type { AgentLog } from "../../ledger/agent-log.js";
import type { JobHandler, WorkerCtx } from "../registry.js";

export type ExtensionHandlerDeps = { usage: UsageMeter; storage: Storage; repository: Repository; log: AgentLog; dataDir: string; clock: Clock };

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 60 * 1024 * 1024;
const EXT: Record<string, string> = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac" };


type Block = { type: "image" | "audio" | "video"; mimeType: string; data: string };

async function saveBlock(block: Block, label: string, job: ClaimedJob, deps: ExtensionHandlerDeps): Promise<{ id: string; durationSec: number | null }> {
  const bytes = Buffer.from(block.data, "base64");
  if (bytes.byteLength === 0 || bytes.byteLength > (block.type === "video" ? MAX_VIDEO_BYTES : MAX_BYTES)) throw new RiffError("payload_too_large", "The result is empty or too large.", "Use a smaller result.");
  const tmp = join(jobTmpDir(deps.dataDir, job.id), newId("asset", deps.clock));
  await mkdir(tmp, { recursive: true });
  try {
    const file = join(tmp, `result.${EXT[block.mimeType]}`);
    await writeFile(file, bytes);
    const probe = await probeMedia(file);
    if (block.type === "image") assertImageOutput(probe, { contentType: block.mimeType });
    else if (block.type === "video") {
      assertVideoOutput(probe, { contentType: block.mimeType, maxDurationSec: 600 });
      if (!probe.durationSec) throw new RiffError("invalid_input", "The clip could not be read.", "Check the tool.");
    } else if (!probe.hasAudio || !probe.durationSec || probe.durationSec > 600) throw new RiffError("invalid_input", "The sound could not be read.", "Check the tool.");
    const id = newId("asset", deps.clock);
    const stored = await putObjectFile(deps.storage, `assets/${job.ownerId.toLowerCase()}/${id.toLowerCase()}/original.${EXT[block.mimeType]}`, file, block.mimeType);
    let posterKey: string | null = null;
    if (block.type !== "audio") {
      const poster = join(tmp, "poster.png");
      if (await extractPoster(file, poster).catch(() => false)) posterKey = (await putObjectFile(deps.storage, `assets/${job.ownerId.toLowerCase()}/${id.toLowerCase()}/poster.png`, poster, "image/png")).key;
    }
    await deps.repository.saveAsset({ id, ownerId: job.ownerId, kind: block.type, source: "generated", storageKey: stored.key, contentType: stored.contentType, bytes: stored.bytes, width: probe.width, height: probe.height, durationSec: block.type === "image" ? null : probe.durationSec, posterKey, name: label, createdAt: iso(deps.clock.now()) });
    return { id, durationSec: block.type === "image" ? null : probe.durationSec };
  } finally {
    await removeDir(tmp);
  }
}

/** What the tool receives: each input as typed, with a library item sent as a data URL, or as a short-lived HTTPS link when the input says `as: "url"`. */
async function toolArguments(specs: Record<string, ExtensionInput>, input: Record<string, unknown>, deps: ExtensionHandlerDeps, ownerId: string): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = { ...input };
  for (const [name, spec] of Object.entries(specs)) {
    if (spec.type !== "asset" || typeof input[name] !== "string") continue;
    const asset = await deps.repository.getAsset(input[name] as string);
    if (!asset || asset.ownerId !== ownerId) throw invalidInput(`${name}: that item is gone.`, "Choose another.");
    if (spec.as === "url") {
      out[name] = await assetLink({ storage: deps.storage, storageKey: asset.storageKey, assetId: asset.id });
      continue;
    }
    const got = await deps.storage.get(asset.storageKey);
    if (!got) throw invalidInput(`${name}: that item could not be read.`, "Choose another.");
    const parts: Buffer[] = [];
    for await (const chunk of got.body) parts.push(Buffer.from(chunk));
    out[name] = `data:${asset.contentType};base64,${Buffer.concat(parts).toString("base64")}`;
  }
  return out;
}

/** Run one extension tool, save a picture or sound it returns, and write its listed cost to the ledger. */
export function createExtensionHandler(getDeps: () => ExtensionHandlerDeps): JobHandler {
  return async (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal) => {
    const deps = getDeps();
    const payload = assertExtensionPayload(job.payload);
    const ext = loadExtensions(deps.dataDir).items.find((row) => row.id === payload.extensionId);
    if (!ext) throw invalidInput("That extension is no longer listed.", "Add it back to extensions.json, then try again.");
    // The price is checked again at run time: the file may have changed since the job was queued.
    checkExtensionCost(ext, { durationSec: payload.durationSec, ...(payload.maxUsd !== null ? { maxUsd: payload.maxUsd } : {}), ...(payload.confirmedUnpriced ? { confirmUnpriced: true } : {}) });
    await ctx.heartbeat({ progress: { fraction: 0.1, label: "Running the extension", etaSec: null } });
    const args = await toolArguments(ext.inputs, payload.input, deps, job.ownerId);
    const session = ext.keepAlive ? await pooledSession(`${ext.id}:${JSON.stringify(ext.server)}`, ext.server) : await McpSession.open(ext.server);
    let out: Awaited<ReturnType<McpSession["call"]>>;
    try {
      out = await session.call(ext.tool, args, {
        timeoutMs: Math.min(job.timeoutMs, 4 * 60_000), signal,
        onProgress: (p) => { void ctx.heartbeat({ progress: { fraction: p.total && p.total > 0 ? Math.min(0.9, 0.1 + 0.8 * (p.progress / p.total)) : 0.3, label: p.message?.slice(0, 80) || "Running the extension", etaSec: null } }); },
        onQuestion: (q) => askPerson(job.id, q, signal),
      });
    } finally {
      if (!ext.keepAlive) session.close();
    }
    const assetIds: string[] = [];
    let resultSec: number | null = null;
    const wanted = ext.produces === "text" ? [] : out.blocks.filter((b) => b.type === ext.produces && b.data && b.mimeType && EXT[b.mimeType]).slice(0, 8);
    if (ext.produces !== "text" && wanted.length === 0) throw new RiffError("provider_rejected", `${ext.label} did not return ${ext.produces === "image" ? "a picture" : ext.produces === "audio" ? "a sound" : ext.produces === "video" ? "a clip" : "a result Riff can use"}.`, ext.produces === "video" ? "Return the clip as an embedded resource with a video mime type." : "Check the tool.");
    for (const block of wanted) {
      const saved = await saveBlock(block as { type: "image" | "audio" | "video"; mimeType: string; data: string }, ext.label, job, deps);
      assetIds.push(saved.id);
      if (saved.durationSec !== null) resultSec = (resultSec ?? 0) + saved.durationSec;
    }
    const assetId = assetIds[0] ?? null;
    const html = out.blocks.find((b) => b.type === "html" && b.data)?.data?.slice(0, 200_000);
    // A per-second price is charged on the length of what came back, not on the length the caller asked for.
    const billedSec = resultSec ?? payload.durationSec;
    const usd = extensionCallUsd(ext.cost, billedSec);
    await recordCharge(deps.usage, {
      userId: job.ownerId, entryKey: `${job.id}:extension`, jobId: job.id, kind: "extension", model: ext.id,
      units: ext.cost.kind === "per-second" ? billedSec : 1, unit: ext.cost.kind === "per-second" ? "second" : "request",
      // A tool with no listed price still gets a row, so Usage shows the call happened; its cost is shown as unknown.
      costMicroUsd: usd === null ? 0 : usdToMicros(usd), costSource: "not_reported", estimateMicroUsd: usd === null ? null : usdToMicros(usd), provider: null, providerJobId: null,
    });
    deps.log.append({ jobId: job.id, projectId: null, actor: "runner", action: "extension", detail: { id: ext.id, priced: usd !== null, saved: assetId !== null } });
    const result: ExtensionResult = { text: out.text, assetId, ...(assetIds.length > 1 ? { assetIds } : {}), ...(html ? { html } : {}), costMicroUsd: usd === null ? null : usdToMicros(usd) };
    return result;
  };
}
