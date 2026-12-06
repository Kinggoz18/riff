import { defaultProviderFor, paidWorkNeedsBucket, parseRolePick, type ModelRole } from "@riff/core";
import { redirect } from "next/navigation";
import { readGenerateCaps, readRecentProjects, readSettingsSnapshot } from "@/composition";
import { AppShell } from "@/ui/app-shell";
import { HomeStart } from "@/ui/home/home-start";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<{ row?: string; welcome?: string }> }) {
  let snap;
  try {
    snap = await readSettingsSnapshot();
  } catch {
    redirect("/onboarding");
  }
  if (!snap.onboarded) redirect("/onboarding");
  const q = await searchParams;
  if (typeof q.row === "string") redirect(`/explore?row=${encodeURIComponent(q.row)}`);
  const keyed = (role: ModelRole) => {
    const pick = parseRolePick(snap.modelRoles[role]) ?? { provider: defaultProviderFor(role), id: "" };
    return Boolean(snap.secrets[pick.provider]?.last4);
  };
  const [caps, projects] = await Promise.all([readGenerateCaps(), readRecentProjects().catch(() => null)]);
  return (
    <AppShell current="home">
      <HomeStart
        video={caps.outputs.video}
        image={caps.outputs.image}
        canVideo={keyed("videoPreview")}
        canImage={keyed("image")}
        needsBucket={paidWorkNeedsBucket(snap.storage.kind)}
        videoReferenceMax={caps.videoReferenceMax}
        stillReferenceMax={caps.imageEditReferenceMax}
        projects={projects}
        focusPrompt={q.welcome === "1"}
      />
    </AppShell>
  );
}
