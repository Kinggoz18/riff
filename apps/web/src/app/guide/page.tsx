import { redirect } from "next/navigation";
import { readSettingsSnapshot } from "@/composition";
import { guideTopic } from "@/help/guide";
import { AppShell } from "@/ui/app-shell";
import { GuideView } from "@/ui/guide/guide-view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function GuidePage() {
  let snap;
  try {
    snap = await readSettingsSnapshot();
  } catch {
    redirect("/onboarding");
  }
  if (!snap.onboarded) redirect("/onboarding");
  const topic = guideTopic("start");
  if (!topic) redirect("/generate");
  return (
    <AppShell current="guide">
      <GuideView topic={topic} />
    </AppShell>
  );
}
