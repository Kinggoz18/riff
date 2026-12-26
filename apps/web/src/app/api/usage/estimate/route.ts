import { parseReferenceUses } from "@riff/core";
import { httpError, readJobEstimate } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The most shots, lengths or cast one quote lists. It only bounds the work of one request: a film cut off at 50 shots was priced below what it costs. */
const LISTED_MAX = 2000;

function hdMode(value: string | null) {
  return value === "upscale-draft" || value === "rerender" ? value : undefined;
}

/**
 * One quote, from the same fields as GET or POST. A review with the words (Let it rip) is sent as a POST body: a prompt can be
 * longer than a web address may be (the proxy in front refuses a request line over 8 KB), and the address is logged.
 */
async function estimate(searchParams: URLSearchParams) {
  try {
    return Response.json(
      await readJobEstimate({
        projectId: searchParams.get("projectId") ?? undefined,
        prompt: searchParams.get("prompt") ?? undefined,
        castIds: searchParams.get("castIds")?.split(",").filter(Boolean).slice(0, LISTED_MAX),
        useProject: searchParams.get("useProject") === "1",
        photoreal: searchParams.get("photoreal") === "1",
        shotIds: searchParams.get("shotIds")?.split(",").filter(Boolean).slice(0, LISTED_MAX),
        jobId: searchParams.get("jobId"),
        motionGuideAssetId: searchParams.get("motionGuideAssetId"),
        rejectedFaceModels: JSON.parse(searchParams.get("rejectedFaceModels") ?? "[]").filter((id: unknown) => typeof id === "string"),
        references: parseReferenceUses(JSON.parse(searchParams.get("references") ?? "[]")),
        startImageAssetId: searchParams.get("startImageAssetId"),
        lastImageAssetId: searchParams.get("lastImageAssetId"),
        sourceAssetId: searchParams.get("sourceAssetId"),
        stylePresetId: searchParams.get("stylePresetId"),
        kind: searchParams.get("kind") ?? "video",
        aspectRatio: searchParams.get("aspectRatio") ?? undefined,
        resolution: searchParams.get("resolution") ?? undefined,
        imageTask: searchParams.get("imageTask") ?? undefined,
        durationSec: Number(searchParams.get("durationSec") ?? "4"),
        durationsSec: (searchParams.get("durationsSec") ?? "").split(",").filter(Boolean).map(Number).filter(value => Number.isFinite(value) && value > 0).slice(0, LISTED_MAX),
        shots: Number(searchParams.get("shots") ?? "1"),
        count: Number(searchParams.get("count") ?? "1"),
        characters: Number(searchParams.get("characters") ?? "0"),
        packs: Number(searchParams.get("packs") ?? "1"),
        motionGuide: searchParams.get("motionGuide") ?? "fast",
        upscale: searchParams.get("upscale") === "1",
        hasGuide: searchParams.get("hasGuide") === "1",
        hasReferences: searchParams.get("hasReferences") === "1",
        hasAudio: searchParams.get("hasAudio") === "1",
        describe: searchParams.get("describe") === "1",
        likeness: searchParams.get("likeness") === "1",
        pickBest: searchParams.get("pickBest") === "1",
        reviseScene: searchParams.get("reviseScene") === "1",
        planReview: searchParams.get("planReview") === "1",
        looks: Math.min(20, Math.max(0, Math.floor(Number(searchParams.get("looks") ?? "0")) || 0)) || undefined,
        pictureCheck: searchParams.get("pictureCheck") === "1",
        hdMode: hdMode(searchParams.get("hdMode")),
        modelOverride: (() => { try { return JSON.parse(searchParams.get("modelOverride") ?? "null"); } catch { return null; } })(),
        missing: searchParams.get("missing") === "1",
        op: searchParams.get("op") ?? undefined,
        remake: (["inside", "to-end"] as const).find((value) => value === searchParams.get("remake")),
        takeShotsSec: (searchParams.get("takeShotsSec") ?? "").split(",").filter(Boolean).map(Number).filter(value => Number.isFinite(value) && value > 0).slice(0, LISTED_MAX),
        asItIs: searchParams.get("asItIs") === "1",
        layout: (() => { try { const v = JSON.parse(searchParams.get("layout") ?? "null"); return v && typeof v.durationSec === "number" && Array.isArray(v.cuts) ? { durationSec: v.durationSec, cuts: v.cuts.filter((c: unknown) => typeof c === "number").slice(0, 31) } : undefined; } catch { return undefined; } })(),
      }),
    );
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

export async function GET(req: Request) {
  return estimate(new URL(req.url).searchParams);
}

/** The same fields as GET, form-encoded in the body. */
export async function POST(req: Request) {
  return estimate(new URLSearchParams(await req.text()));
}
