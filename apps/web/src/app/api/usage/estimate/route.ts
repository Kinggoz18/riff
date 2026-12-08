import { parseReferenceUses } from "@riff/core";
import { httpError, readJobEstimate } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function hdMode(value: string | null) {
  return value === "upscale-draft" || value === "rerender" ? value : undefined;
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    return Response.json(
      await readJobEstimate({
        projectId: url.searchParams.get("projectId") ?? undefined,
        prompt: url.searchParams.get("prompt") ?? undefined,
        castIds: url.searchParams.get("castIds")?.split(",").filter(Boolean).slice(0, 50),
        useProject: url.searchParams.get("useProject") === "1",
        photoreal: url.searchParams.get("photoreal") === "1",
        shotIds: url.searchParams.get("shotIds")?.split(",").filter(Boolean).slice(0, 50),
        jobId: url.searchParams.get("jobId"),
        motionGuideAssetId: url.searchParams.get("motionGuideAssetId"),
        rejectedFaceModels: JSON.parse(url.searchParams.get("rejectedFaceModels") ?? "[]").filter((id: unknown) => typeof id === "string"),
        references: parseReferenceUses(JSON.parse(url.searchParams.get("references") ?? "[]")),
        startImageAssetId: url.searchParams.get("startImageAssetId"),
        lastImageAssetId: url.searchParams.get("lastImageAssetId"),
        sourceAssetId: url.searchParams.get("sourceAssetId"),
        stylePresetId: url.searchParams.get("stylePresetId"),
        kind: url.searchParams.get("kind") ?? "video",
        aspectRatio: url.searchParams.get("aspectRatio") ?? undefined,
        resolution: url.searchParams.get("resolution") ?? undefined,
        imageTask: url.searchParams.get("imageTask") ?? undefined,
        durationSec: Number(url.searchParams.get("durationSec") ?? "4"),
        durationsSec: (url.searchParams.get("durationsSec") ?? "").split(",").filter(Boolean).map(Number).filter(value => Number.isFinite(value) && value > 0).slice(0, 50),
        shots: Number(url.searchParams.get("shots") ?? "1"),
        count: Number(url.searchParams.get("count") ?? "1"),
        characters: Number(url.searchParams.get("characters") ?? "0"),
        packs: Number(url.searchParams.get("packs") ?? "1"),
        motionGuide: url.searchParams.get("motionGuide") ?? "fast",
        upscale: url.searchParams.get("upscale") === "1",
        hasGuide: url.searchParams.get("hasGuide") === "1",
        hasReferences: url.searchParams.get("hasReferences") === "1",
        hasAudio: url.searchParams.get("hasAudio") === "1",
        describe: url.searchParams.get("describe") === "1",
        likeness: url.searchParams.get("likeness") === "1",
        pickBest: url.searchParams.get("pickBest") === "1",
        reviseScene: url.searchParams.get("reviseScene") === "1",
        planReview: url.searchParams.get("planReview") === "1",
        pictureCheck: url.searchParams.get("pictureCheck") === "1",
        hdMode: hdMode(url.searchParams.get("hdMode")),
        modelOverride: (() => { try { return JSON.parse(url.searchParams.get("modelOverride") ?? "null"); } catch { return null; } })(),
        missing: url.searchParams.get("missing") === "1",
        op: url.searchParams.get("op") ?? undefined,
        takeShotsSec: (url.searchParams.get("takeShotsSec") ?? "").split(",").filter(Boolean).map(Number).filter(value => Number.isFinite(value) && value > 0).slice(0, 50),
        layout: (() => { try { const v = JSON.parse(url.searchParams.get("layout") ?? "null"); return v && typeof v.durationSec === "number" && Array.isArray(v.cuts) ? { durationSec: v.durationSec, cuts: v.cuts.filter((c: unknown) => typeof c === "number").slice(0, 31) } : undefined; } catch { return undefined; } })(),
      }),
    );
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
