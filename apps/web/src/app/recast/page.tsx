import { redirect } from "next/navigation";
import { paidWorkNeedsBucket, recastPick } from "@riff/core";
import { readGenerateCaps, readRecastLengths, readSettingsSnapshot } from "@/composition";
import { guestOptions } from "@/guest-view";
import { AppShell } from "@/ui/app-shell";
import { RecastStudio } from "@/ui/recast/recast-studio";
import { StorageSetupCard } from "@/ui/storage-setup-card";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function RecastPage({
  searchParams,
}: {
  searchParams: Promise<{ story?: string }>;
}) {
  let snap;
  try {
    snap = await readSettingsSnapshot();
  } catch {
    redirect("/onboarding");
  }
  if (!snap.onboarded) redirect("/onboarding");
  const q = await searchParams;
  if (process.env.RIFF_E2E === "1" && q.story === "disk") {
    return (
      <AppShell current="recast">
        <div className="grid min-h-[60vh] place-items-center">
          <StorageSetupCard />
        </div>
      </AppShell>
    );
  }
  if (paidWorkNeedsBucket(snap.storage.kind)) {
    return (
      <AppShell current="recast">
        <div className="grid min-h-[60vh] place-items-center">
          <StorageSetupCard />
        </div>
      </AppShell>
    );
  }
  // The Recast model Settings name: its limits, its price and the key it needs.
  const chosen = recastPick({ setting: snap.recast?.videoModel, quality: "draft" });
  const previewPick = `${chosen.provider}:${chosen.id}`;
  const [caps, lengths] = await Promise.all([readGenerateCaps(previewPick), readRecastLengths()]);
  const canGenerate = Boolean(snap.secrets[chosen.provider]?.last4);
  const guest = await guestOptions("/recast");
  return (
    <AppShell current="recast" guest={guest}>
      <RecastStudio previewPick={previewPick} lengths={lengths} canGenerate={canGenerate} referenceMax={caps.videoReferenceMax} modelPromptMax={caps.outputs.video.status === "ready" && caps.outputs.video.promptFrom === "model" ? caps.outputs.video.promptMax : null} />
    </AppShell>
  );
}
