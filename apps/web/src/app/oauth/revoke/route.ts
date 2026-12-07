import { oauthEndpoint } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** OAuth's revoke endpoint for AI apps that sign in to Riff. */
export async function POST(req: Request) {
  return oauthEndpoint("revoke", req);
}
