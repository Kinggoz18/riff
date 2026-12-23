import { defaultProviderFor, paidWorkNeedsBucket, parseRolePick, type ModelRole } from "@riff/core";
import { redirect } from "next/navigation";
import { readGenerateCaps, readRecentProjects, readSettingsSnapshot } from "@/composition";
import { guestOptions } from "@/guest-view";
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
  if (typeof q.row === "string") redirect("/explore");
  const keyed = (role: ModelRole) => {
    const pick = parseRolePick(snap.modelRoles[role]) ?? { provider: defaultProviderFor(role), id: "" };
    return Boolean(snap.secrets[pick.provider]?.last4);
  };
  // A guest sees Home as it is, with no recent projects of anyone's.
  const guest = await guestOptions("/");
  const [caps, projects] = await Promise.all([readGenerateCaps(), guest ? [] : readRecentProjects().catch(() => null)]);
  return (
    <AppShell current="home" guest={guest}>
      <HomeStart
        video={caps.outputs.video}
        image={caps.outputs.image}
        settingsPicks={{ videoPreview: snap.modelRoles.videoPreview, image: snap.modelRoles.image, imageEdit: snap.modelRoles.imageEdit }}
        canVideo={keyed("videoPreview")}
        canImage={keyed("image")}
        needsBucket={paidWorkNeedsBucket(snap.storage.kind)}
        videoReferenceMax={caps.videoReferenceMax}
        stillReferenceMax={caps.imageEditReferenceMax}
        projects={projects}
        focusPrompt={q.welcome === "1"}
        backdrop={snap.homeBackdrop}
      />
    </AppShell>
  );
}
