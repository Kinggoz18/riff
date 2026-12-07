import { oauthEndpoint } from "@/composition";
import { clientIp } from "@/security/client-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** OAuth's revoke endpoint for AI apps that sign in to Riff. */
export async function POST(req: Request) {
  return oauthEndpoint("revoke", req, { ip: clientIp(req.headers) });
}
