import { oauthEndpoint } from "@/composition";
import { clientIp } from "@/security/client-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** OAuth's token endpoint for AI apps that sign in to Riff. */
export async function POST(req: Request) {
  return oauthEndpoint("token", req, { ip: clientIp(req.headers) });
}
