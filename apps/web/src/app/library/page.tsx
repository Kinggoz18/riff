import { defaultProviderFor, paidWorkNeedsBucket, parseRolePick } from "@riff/core";
import { deployment } from "@/brand";
import { redirect } from "next/navigation";
import { readMediaDetails, getLibraryReference, readLibraryTrash, readSettingsSnapshot } from "@/composition";
import { AppShell } from "@/ui/app-shell";
import { AudioStudio } from "@/ui/library/audio-studio";
import { AvatarsStudio } from "@/ui/library/avatars-studio";
import { assetFilter, assetsHref, type AssetQuery } from "@/ui/library/filters";
import { LibraryStudio } from "@/ui/library/library-studio";
import { TrashShown } from "@/ui/library/library-workspace";
import { TrashStudio } from "@/ui/library/trash-studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function LibraryPage({ searchParams }: { searchParams: Promise<AssetQuery> }) {
  let snap;
  try {
    snap = await readSettingsSnapshot();
  } catch {
    redirect("/onboarding");
  }
  if (!snap.onboarded) redirect("/onboarding");
  const q = await searchParams;
  const requested = assetFilter(q.filter);
  const filter = q.new === "1" && requested === "all" ? "references" : requested;
  const id = typeof q.id === "string" ? q.id : null;
  const query = typeof q.q === "string" ? q.q : "";
  const project = filter === "all" && typeof q.project === "string" && q.project ? q.project : null;
  if (id && filter !== "audio" && filter !== "cast" && filter !== "trash") {
    const media = await readMediaDetails(id);
    if (media?.kind === "audio" && !q.project) redirect(assetsHref("audio", { id, q: query }));
    const reference = !media ? await getLibraryReference(id) : null;
    const first = reference?.assetIds[0];
    if (first && (await readMediaDetails(first))?.kind === "video") redirect(assetsHref("video", { id: first, q: query }));
  }
  const pick = parseRolePick(snap.modelRoles.image) ?? { provider: defaultProviderFor("image"), id: "" };
  const needsBucket = paidWorkNeedsBucket(snap.storage.kind);
  const canGenerate = !needsBucket && Boolean(snap.secrets[pick.provider]?.last4);
  // Trash shows only where the deployment keeps one, and as a filter only while it holds something.
  const keepsTrash = deployment.trashDays > 0;
  if (filter === "trash" && !keepsTrash) redirect(assetsHref("all"));
  const trashShown = keepsTrash && (await readLibraryTrash({ limit: 1 }).then((page) => page.items.length > 0, () => false));
  return (
    <AppShell current="library">
      <TrashShown shown={trashShown}>
        {filter === "trash" ? <TrashStudio initialId={id} /> : filter === "audio" ? <AudioStudio initialId={id} initialQuery={query} /> : filter === "cast" ? (
          <AvatarsStudio generationIssue={needsBucket ? "Set up a bucket in Settings to make the sheet." : "Add a key to make the sheet."} canGenerate={canGenerate} initialNew={q.new === "1"} initialId={id} initialQuery={query} initialStep={typeof q.step === "string" ? q.step : null} />
        ) : <LibraryStudio key={`${filter}:${project ?? ""}`} filter={filter} project={project} initialShow={q.show} initialNew={q.new === "1"} initialId={id} initialQuery={query} />}
      </TrashShown>
    </AppShell>
  );
}
