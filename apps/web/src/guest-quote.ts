import { deployment } from "@/brand";

/** Who a guest's price question is asked as: nobody, owning nothing, so no read of anyone's work can match. */
export const GUEST = { id: "guest", name: "Guest" } as const;

/** A price question a guest may ask: no project, take, shot or file of anyone's named, where guests may look around. */
export function guestQuote(query: { projectId?: string; jobId?: string | null; shotIds?: string[]; startImageAssetId?: string | null; lastImageAssetId?: string | null; sourceAssetId?: string | null; motionGuideAssetId?: string | null; references?: ReadonlyArray<unknown>; castIds?: string[] }, guests = deployment.guests): boolean {
  return guests === "browse" && !query.projectId && !query.jobId && !query.shotIds?.length && !query.startImageAssetId && !query.lastImageAssetId && !query.sourceAssetId && !query.motionGuideAssetId && !query.references?.length && !query.castIds?.length;
}

