import { redirect } from "next/navigation";
import { readSettingsSnapshot } from "@/composition";
import { AppShell } from "@/ui/app-shell";
import { UsagePage } from "@/ui/usage/usage-page";
import { historyKind, historyRange, historyStatus, historyTab } from "@/history-target";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function UsageRoute({ searchParams }: { searchParams: Promise<{ range?: string; job?: string; kind?: string; status?: string; tab?: string }> }) {
  let snap;
  try {
    snap = await readSettingsSnapshot();
  } catch {
    redirect("/onboarding");
  }
  if (!snap.onboarded) redirect("/onboarding");
  const q = await searchParams;
  return (
    <AppShell current="usage">
      <UsagePage key={`${historyRange(q.range)}:${q.job ?? ""}`} initialRange={historyRange(q.range)} initialJobId={q.job ?? null} initialKind={historyKind(q.kind)} initialStatus={historyStatus(q.status)} initialTab={historyTab(q.tab)} />
    </AppShell>
  );
}
