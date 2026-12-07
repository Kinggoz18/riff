import { oauthEndpoint } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** OAuth's token endpoint for AI apps that sign in to Riff. */
export async function POST(req: Request) {
  return oauthEndpoint("token", req);
}
