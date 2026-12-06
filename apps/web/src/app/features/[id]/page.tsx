import { notFound, redirect } from "next/navigation";
import { FEATURES, catalogById, catalogShown, isFeature, parseCatalogPart } from "@riff/core";
import { deployment } from "@/brand";
import { readSettingsSnapshot } from "@/composition";
import { AppShell } from "@/ui/app-shell";
import { FeaturePage } from "@/ui/explore/feature-page";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function FeatureRoute({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ part?: string }>;
}) {
  let snap;
  try {
    snap = await readSettingsSnapshot();
  } catch {
    redirect("/onboarding");
  }
  if (!snap.onboarded) redirect("/onboarding");
  const { id } = await params;
  const row = catalogById(id);
  // An entry this deployment leaves out is not here, the same as its routes.
  if (!row || !catalogShown(row, deployment)) notFound();
  if (!isFeature(row)) redirect(`/tools/${row.id}`);
  const q = await searchParams;
  return (
    <AppShell current="explore">
      <FeaturePage feature={row} part={parseCatalogPart(q.part)} />
    </AppShell>
  );
}

export function generateStaticParams() {
  return FEATURES.filter((row) => catalogShown(row, deployment)).map((row) => ({ id: row.id }));
}
