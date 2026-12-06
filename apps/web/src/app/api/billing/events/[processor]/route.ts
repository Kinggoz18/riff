import { NextResponse, type NextRequest } from "next/server";
import { receivePaymentEvent } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A processor's report is a few kilobytes; anything far larger is not one. */
const MAX_BODY_BYTES = 256 * 1024;

/**
 * Where a payment processor reports a payment. There is no session: the billing service checks the processor's
 * signature over the body exactly as it came, so the body is read as text and passed on unchanged.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ processor: string }> }) {
  const { processor } = await ctx.params;
  const declared = Number(req.headers.get("content-length"));
  if (declared > MAX_BODY_BYTES) return new NextResponse(null, { status: 413 });
  const body = await req.text();
  if (body.length > MAX_BODY_BYTES) return new NextResponse(null, { status: 413 });
  try {
    const { status } = await receivePaymentEvent(processor, body, req.headers);
    return new NextResponse(null, { status });
  } catch (e) {
    // The processor sends the report again later; nothing about why is sent back to it.
    console.error("[riff] payment event failed", e instanceof Error ? e.name : "error");
    return new NextResponse(null, { status: 500 });
  }
}
