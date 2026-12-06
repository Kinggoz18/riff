import { notFound, redirect } from "next/navigation";
import { readSettingsSnapshot } from "@/composition";
import { GUIDE_TOPICS, guideTopic } from "@/help/guide";
import { AppShell } from "@/ui/app-shell";
import { GuideView } from "@/ui/guide/guide-view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function GuideTopicPage({ params }: { params: Promise<{ topic: string }> }) {
  let snap;
  try {
    snap = await readSettingsSnapshot();
  } catch {
    redirect("/onboarding");
  }
  if (!snap.onboarded) redirect("/onboarding");
  const { topic: id } = await params;
  if (id === "start") redirect("/guide");
  const topic = guideTopic(id);
  if (!topic || topic.id === "start") notFound();
  return (
    <AppShell current="guide">
      <GuideView topic={topic} />
    </AppShell>
  );
}

export function generateStaticParams() {
  return GUIDE_TOPICS.filter((row) => row.id !== "start").map((row) => ({ topic: row.id }));
}
