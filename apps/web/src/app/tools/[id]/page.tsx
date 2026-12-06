import { notFound, redirect } from "next/navigation";
import { TOOLS, catalogById, catalogShown, isTool, parseCatalogPart } from "@riff/core";
import { deployment } from "@/brand";
import { readSettingsSnapshot } from "@/composition";
import { AppShell } from "@/ui/app-shell";
import { ToolPage } from "@/ui/explore/tool-page";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function ToolRoute({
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
  if (id === "still") redirect("/tools/image");
  const row = catalogById(id);
  if (!row || !catalogShown(row, deployment)) notFound();
  if (!isTool(row)) redirect(`/features/${row.id}`);
  const q = await searchParams;
  return (
    <AppShell current="explore">
      <ToolPage tool={row} part={parseCatalogPart(q.part)} />
    </AppShell>
  );
}

export function generateStaticParams() {
  return TOOLS.map((row) => ({ id: row.id }));
}
