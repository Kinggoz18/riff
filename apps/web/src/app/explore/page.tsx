import { AppShell } from "@/ui/app-shell";
import { ExploreHome } from "@/ui/explore/explore-home";
import { exploreGate } from "@/ui/explore/gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function ExplorePage() {
  const { visitor } = await exploreGate("/explore");
  return (
    <AppShell current="explore" visitor={visitor}>
      <ExploreHome />
    </AppShell>
  );
}
