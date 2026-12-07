import { redirect } from "next/navigation";
import { defaultProviderFor, paidWorkNeedsBucket, parseRolePick } from "@riff/core";
import { getGenerateJob, readGenerateCaps, readSettingsSnapshot } from "@/composition";
import { sceneDraftOf, takePayload } from "@/history-target";
import { guestOptions } from "@/guest-view";
import { AppShell } from "@/ui/app-shell";
import { GenerateStudio } from "@/ui/generate/generate-studio";
import { parseGenerateMode, parseGenerateSection, parseImageUse } from "@/ui/generate/steps";
import { StorageSetupCard } from "@/ui/storage-setup-card";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function GeneratePage({
  searchParams,
}: {
  searchParams: Promise<{ output?: string; ref?: string; refAsset?: string; step?: string; section?: string; mode?: string; use?: string; view?: string; job?: string; scene?: string }>;
}) {
  let snap;
  try {
    snap = await readSettingsSnapshot();
  } catch {
    redirect("/onboarding");
  }
  if (!snap.onboarded) redirect("/onboarding");
  const q = await searchParams;
  // Old links named a step. They now open the matching section.
  if (typeof q.step === "string") {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(q)) if (key !== "step" && typeof value === "string") params.set(key, value);
    if (!q.section && (q.step === "look" || q.step === "motion" || q.step === "review")) params.set("section", q.step);
    redirect(params.size ? `/generate?${params}` : "/generate");
  }
  const section = parseGenerateSection(typeof q.section === "string" ? q.section : null);
  if (paidWorkNeedsBucket(snap.storage.kind)) {
    return (
      <AppShell current="generate">
        <div className="grid min-h-[60vh] place-items-center">
          <StorageSetupCard />
        </div>
      </AppShell>
    );
  }
  const pick = parseRolePick(snap.modelRoles.videoPreview) ?? { provider: defaultProviderFor("videoPreview"), id: "" };
  const imagePick = parseRolePick(snap.modelRoles.image) ?? { provider: defaultProviderFor("image"), id: "" };
  const editPick = parseRolePick(snap.modelRoles.imageEdit) ?? { provider: defaultProviderFor("imageEdit"), id: "" };
  const canGenerate = Boolean(snap.secrets[pick.provider]?.last4);
  const canImage = Boolean(snap.secrets[imagePick.provider]?.last4);
  const canImageEdit = Boolean(snap.secrets[editPick.provider]?.last4);
  // A guest sees Create as it is, empty: no take or scene of anyone's is read.
  const guest = await guestOptions("/generate");
  const [caps, saved] = await Promise.all([readGenerateCaps(), !guest && typeof q.job === "string" ? getGenerateJob(q.job) : null]);
  const sceneJob = !guest && typeof q.scene === "string" ? await getGenerateJob(q.scene) : null;
  const sceneDraft = sceneJob ? sceneDraftOf(sceneJob) : null;
  const initialScene = sceneJob && sceneDraft ? { id: sceneJob.id, status: sceneJob.status, spec: sceneDraft.spec, line: sceneDraft.line } : null;
  const linked = saved && (saved.kind === "image" || saved.kind === "video") ? saved : null;
  const payload = linked ? takePayload(linked) : null;
  const initialUseAs = parseImageUse(q.use);
  return (
    <AppShell current="generate" guest={guest}>
      <GenerateStudio
        key={linked?.id ?? initialScene?.id ?? "current"}
        initialScene={initialScene}
        initialTake={linked ? { id: linked.id, groupId: linked.groupId, projectId: payload?.projectId ?? payload?.memoryProjectId ?? null } : undefined}
        canGenerate={canGenerate}
        canImage={canImage}
        canImageEdit={canImageEdit}
        videoReferenceMax={caps.videoReferenceMax}
        imageReferenceMax={caps.imageReferenceMax}
        imageCountMax={caps.imageCountMax}
        imageTakesPromptOnly={caps.imageTakesPromptOnly}
        imageEditReferenceMax={caps.imageEditReferenceMax}
        imageEditTakesPromptOnly={caps.imageEditTakesPromptOnly}
        nativeAudio={caps.nativeAudio}
        outputs={caps.outputs}
        initialOutput={linked?.kind === "image" || q.output === "still" || initialUseAs === "edit" ? "still" : linked?.kind === "video" || q.output === "video" || typeof q.mode === "string" || typeof q.section === "string" || initialScene ? "video" : undefined}
        initialRefId={typeof q.ref === "string" ? q.ref : null}
        initialRefAssetId={typeof q.refAsset === "string" && /^[A-Za-z0-9_]{1,64}$/.test(q.refAsset) ? q.refAsset : null}
        initialStep={typeof q.section === "string" ? section.step : linked ? "review" : undefined}
        initialSent={section.sent}
        initialMode={typeof q.mode === "string" ? parseGenerateMode(q.mode) : undefined}
        initialUseAs={typeof q.use === "string" ? initialUseAs : undefined}
        initialView={typeof q.view === "string" ? q.view : null}
        budget={snap.budget}
        previewPick={snap.modelRoles.videoPreview}
        settingsPicks={{ videoPreview: snap.modelRoles.videoPreview, image: snap.modelRoles.image, imageEdit: snap.modelRoles.imageEdit }}
        finalPick={snap.modelRoles.videoFinal}
      />
    </AppShell>
  );
}
