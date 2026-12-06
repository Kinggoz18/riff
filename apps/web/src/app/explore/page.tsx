import { parseExploreRow } from "@riff/core";
import { redirect } from "next/navigation";
import { readSettingsSnapshot } from "@/composition";
import { AppShell } from "@/ui/app-shell";
import { ExploreHome } from "@/ui/explore/explore-home";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function ExplorePage({ searchParams }: { searchParams: Promise<{ row?: string }> }) {
  let snap;
  try {
    snap = await readSettingsSnapshot();
  } catch {
    redirect("/onboarding");
  }
  if (!snap.onboarded) redirect("/onboarding");
  const q = await searchParams;
  return (
    <AppShell current="explore">
      <ExploreHome row={parseExploreRow(q.row)} />
    </AppShell>
  );
}
