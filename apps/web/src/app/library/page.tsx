import { defaultProviderFor, paidWorkNeedsBucket, parseRolePick } from "@riff/core";
import { redirect } from "next/navigation";
import { readMediaDetails, getLibraryReference, readSettingsSnapshot } from "@/composition";
import { AppShell } from "@/ui/app-shell";
import { AudioStudio } from "@/ui/library/audio-studio";
import { AvatarsStudio } from "@/ui/library/avatars-studio";
import { assetFilter, assetsHref, type AssetQuery } from "@/ui/library/filters";
import { LibraryStudio } from "@/ui/library/library-studio";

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
  if (id && filter !== "audio" && filter !== "cast") {
    const media = await readMediaDetails(id);
    if (media?.kind === "audio") redirect(assetsHref("audio", { id, q: query }));
    const reference = !media ? await getLibraryReference(id) : null;
    const first = reference?.assetIds[0];
    if (first && (await readMediaDetails(first))?.kind === "video") redirect(assetsHref("video", { id: first, q: query }));
  }
  const pick = parseRolePick(snap.modelRoles.image) ?? { provider: defaultProviderFor("image"), id: "" };
  const needsBucket = paidWorkNeedsBucket(snap.storage.kind);
  const canGenerate = !needsBucket && Boolean(snap.secrets[pick.provider]?.last4);
  return (
    <AppShell current="library">
      {filter === "audio" ? <AudioStudio initialId={id} initialQuery={query} /> : filter === "cast" ? (
        <AvatarsStudio generationIssue={needsBucket ? "Set up a bucket in Settings to make the sheet." : "Add a key to make the sheet."} canGenerate={canGenerate} initialNew={q.new === "1"} initialId={id} initialQuery={query} initialStep={typeof q.step === "string" ? q.step : null} />
      ) : <LibraryStudio key={filter} filter={filter} initialNew={q.new === "1"} initialId={id} initialQuery={query} />}
    </AppShell>
  );
}
