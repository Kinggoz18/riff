import { notFound, redirect } from "next/navigation";
import { FEATURES, catalogById, catalogShown, isFeature } from "@riff/core";
import { deployment } from "@/brand";
import { AppShell } from "@/ui/app-shell";
import { CatalogPage } from "@/ui/explore/catalog-page";
import { exploreGate } from "@/ui/explore/gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function FeatureRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { visitor } = await exploreGate(`/features/${id}`);
  const row = catalogById(id);
  // An entry this deployment leaves out is not here, the same as its routes.
  if (!row || !catalogShown(row, deployment)) notFound();
  if (!isFeature(row)) redirect(`/tools/${row.id}`);
  return (
    <AppShell current="explore" visitor={visitor}>
      <CatalogPage entry={row} />
    </AppShell>
  );
}

export function generateStaticParams() {
  return FEATURES.filter((row) => catalogShown(row, deployment)).map((row) => ({ id: row.id }));
}
