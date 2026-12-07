import { mcpHttpRequest } from "@/composition";
import { clientIp } from "@/security/client-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Riff's MCP endpoint over streamable HTTP: one JSON-RPC message per POST, answered as one JSON body. */
export async function POST(req: Request) {
  return mcpHttpRequest(req, { ip: clientIp(req.headers) });
}

/** There is no server-to-app stream and no session to end. */
export async function GET(req: Request) {
  return mcpHttpRequest(req, { ip: clientIp(req.headers) });
}

export async function DELETE(req: Request) {
  return mcpHttpRequest(req, { ip: clientIp(req.headers) });
}
