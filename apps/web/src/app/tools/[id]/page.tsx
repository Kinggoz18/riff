import { notFound, redirect } from "next/navigation";
import { TOOLS, catalogById, catalogShown, isTool } from "@riff/core";
import { deployment } from "@/brand";
import { AppShell } from "@/ui/app-shell";
import { CatalogPage } from "@/ui/explore/catalog-page";
import { exploreGate } from "@/ui/explore/gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function ToolRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { visitor } = await exploreGate(`/tools/${id}`);
  if (id === "still") redirect("/tools/image");
  const row = catalogById(id);
  if (!row || !catalogShown(row, deployment)) notFound();
  if (!isTool(row)) redirect(`/features/${row.id}`);
  return (
    <AppShell current="explore" visitor={visitor}>
      <CatalogPage entry={row} />
    </AppShell>
  );
}

export function generateStaticParams() {
  return TOOLS.map((row) => ({ id: row.id }));
}
