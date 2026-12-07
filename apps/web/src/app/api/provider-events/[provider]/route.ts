import { NextResponse, type NextRequest } from "next/server";
import { receiveProviderEvent } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A report is a status and a short result; anything far larger is not one. */
const MAX_BODY_BYTES = 1024 * 1024;

/**
 * Where a provider reports that a request has finished. There is no session: the service checks the provider's signature
 * over the body exactly as it came, so the body is read as bytes and passed on unchanged. A verified report only wakes
 * the call waiting on that request, which then reads the result from the provider itself.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  const declared = Number(req.headers.get("content-length"));
  if (declared > MAX_BODY_BYTES) return new NextResponse(null, { status: 413 });
  const body = new Uint8Array(await req.arrayBuffer());
  if (body.byteLength > MAX_BODY_BYTES) return new NextResponse(null, { status: 413 });
  try {
    const { status } = await receiveProviderEvent(provider, body, req.headers);
    return new NextResponse(null, { status });
  } catch (e) {
    // The provider sends the report again later, and the safety poll covers it meanwhile; nothing about why is sent back.
    console.error("[riff] provider event failed", e instanceof Error ? e.name : "error");
    return new NextResponse(null, { status: 500 });
  }
}
