import { NextResponse, type NextRequest } from "next/server";
import { receiveMailEvent } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Reports are small; anything larger is not one. */
const MAX_BODY_BYTES = 64 * 1024;

/** The email service's reports (bounces, complaints). It sends no session: the service checks the report's signature. */
export async function POST(req: NextRequest) {
  const body = await req.text();
  if (body.length > MAX_BODY_BYTES) return new NextResponse(null, { status: 413 });
  const { status } = await receiveMailEvent(body, req.headers).catch(() => ({ status: 500 }));
  return new NextResponse(null, { status });
}
