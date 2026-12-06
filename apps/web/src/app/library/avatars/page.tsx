import { redirect } from "next/navigation";
import { assetsHref, type AssetQuery } from "@/ui/library/filters";

export default async function AvatarsPage({ searchParams }: { searchParams: Promise<AssetQuery> }) {
  const { id, q, new: create, step } = await searchParams;
  redirect(assetsHref("cast", { id, q, new: create, step }));
}
