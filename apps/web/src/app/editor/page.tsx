import { redirect } from "next/navigation";
import { paidWorkNeedsBucket } from "@riff/core";
import { readSettingsSnapshot } from "@/composition";
import { readEditorPayload } from "@/editor-payload";
import { guestOptions } from "@/guest-view";
import { AppShell } from "@/ui/app-shell";
import { EditorStudio } from "@/ui/editor/editor-studio";
import type { EditorData } from "@/ui/editor/types";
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
  const project = typeof q.project === "string" ? q.project : null;
  // The first view is read here, as `/api/editor` would answer it, so the page arrives with the clip in it and the browser starts
  // loading the clip with the page. The Editor reads its own again if this tab is on another project. Nothing read means it reads
  // as before.
  // A guest sees the Editor empty: nothing of anyone's is read.
  const guest = await guestOptions("/editor");
  const initialData = guest ? null : await readEditorPayload(project ?? undefined).then((view) => JSON.parse(JSON.stringify(view)) as EditorData, () => null);
  return (
    <AppShell current="editor" guest={guest}>
      <EditorStudio key={typeof q.job === "string" ? q.job : "current"} initialJobId={typeof q.job === "string" ? q.job : null} initialProjectId={project} initialData={initialData} initialShotId={typeof q.clip === "string" ? q.clip : typeof q.shot === "string" ? q.shot : null} review={q.review === "side" ? "side" : null} />
    </AppShell>
  );
}
