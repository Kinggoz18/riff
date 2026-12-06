import { redirect } from "next/navigation";
import { paidWorkNeedsBucket } from "@riff/core";
import { readSettingsSnapshot } from "@/composition";
import { AppShell } from "@/ui/app-shell";
import { EditorStudio } from "@/ui/editor/editor-studio";
import { StorageSetupCard } from "@/ui/storage-setup-card";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function EditorPage({ searchParams }: { searchParams: Promise<{ shot?: string; clip?: string; review?: string; project?: string; job?: string }> }) {
  let snap;
  try {
    snap = await readSettingsSnapshot();
  } catch {
    redirect("/onboarding");
  }
  if (!snap.onboarded) redirect("/onboarding");
  if (paidWorkNeedsBucket(snap.storage.kind)) {
    return (
      <AppShell current="editor">
        <div className="grid min-h-[60vh] place-items-center">
          <StorageSetupCard />
        </div>
      </AppShell>
    );
  }
  const q = await searchParams;
  return (
    <AppShell current="editor">
      <EditorStudio key={typeof q.job === "string" ? q.job : "current"} initialJobId={typeof q.job === "string" ? q.job : null} initialProjectId={typeof q.project === "string" ? q.project : null} initialShotId={typeof q.clip === "string" ? q.clip : typeof q.shot === "string" ? q.shot : null} review={q.review === "side" ? "side" : null} />
    </AppShell>
  );
}
