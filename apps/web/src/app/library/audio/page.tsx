import { redirect } from "next/navigation";
import { assetsHref, type AssetQuery } from "@/ui/library/filters";

export default async function AudioLibraryPage({ searchParams }: { searchParams: Promise<AssetQuery> }) {
  const { id, q } = await searchParams;
  redirect(assetsHref("audio", { id, q }));
}
