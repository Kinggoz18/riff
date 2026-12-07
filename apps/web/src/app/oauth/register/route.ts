import { oauthEndpoint } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** OAuth's register endpoint for AI apps that sign in to Riff. */
export async function POST(req: Request) {
  return oauthEndpoint("register", req);
}
