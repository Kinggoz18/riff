import { redirect } from "next/navigation";
import { paidWorkNeedsBucket } from "@riff/core";
import { readSettingsSnapshot } from "@/composition";
import { guestOptions } from "@/guest-view";
import { AppShell } from "@/ui/app-shell";
import { PlannerStudio } from "@/ui/planner/planner-studio";
import { parsePlannerStep, parsePlannerView, parseShotPanel, parseShotEdit, writePlannerQuery } from "@/ui/planner/steps";
import { StorageSetupCard } from "@/ui/storage-setup-card";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function PlannerPage({ searchParams }: { searchParams: Promise<{ step?: string; view?: string; pictures?: string; panel?: string; edit?: string; project?: string; job?: string; shot?: string; tab?: string }> }) {
  let snap;
  try {
    snap = await readSettingsSnapshot();
  } catch {
    redirect("/onboarding");
  }
  if (!snap.onboarded) redirect("/onboarding");
  if (paidWorkNeedsBucket(snap.storage.kind)) {
    return (
      <AppShell current="planner">
        <div className="grid min-h-[60vh] place-items-center">
          <StorageSetupCard />
        </div>
      </AppShell>
    );
  }
  const q = await searchParams;
  // Old links named a step. They open the matching view.
  if (typeof q.step === "string") redirect(q.step === "storyboard" ? "/planner?view=watch" : q.step === "render" ? "/planner?view=board&render=1" : writePlannerQuery(parsePlannerStep(q.step), parseShotPanel(q.panel), parseShotEdit(q.edit)));
  // A guest sees the Planner empty: nothing of anyone's is read.
  const guest = await guestOptions("/planner");
  return (
    <AppShell current="planner" guest={guest}>
      <PlannerStudio key={`${q.project ?? "current"}:${q.job ?? ""}:${q.shot ?? ""}:${q.tab ?? ""}`} initialStep={parsePlannerView(q.view, q.pictures)} initialPanel={parseShotPanel(q.panel)} initialEdit={parseShotEdit(q.edit)} initialJobId={typeof q.job === "string" ? q.job : undefined} initialProjectId={typeof q.project === "string" ? q.project : null} />
    </AppShell>
  );
}
