import { redirect } from "next/navigation";
import { assetsHref, type AssetQuery } from "@/ui/library/filters";

export default async function GeneratedLibraryPage({ searchParams }: { searchParams: Promise<AssetQuery> }) {
  const { id, q, kind } = await searchParams;
  redirect(assetsHref(kind === "clip" ? "video" : kind === "still" ? "stills" : "all", { id, q }));
}
