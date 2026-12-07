import { NextResponse, type NextRequest } from "next/server";
import { httpError, readBilling, readStatement, readStorageDetail, runBillingAction, statementCsv } from "@/composition";
import { clientCountry, clientIp } from "@/security/client-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Billing forms are small; anything larger is refused before it is parsed. */
const MAX_BODY_BYTES = 4 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };

function failed(e: unknown) {
  const err = httpError(e);
  return NextResponse.json({ message: err.message, hint: err.hint }, { status: err.status, headers: NO_STORE });
}

/**
 * `/api/billing/summary`: the person's plan, credit, storage and the plans they can choose. `statement` (`?cursor=`, or
 * `?format=csv` for the whole of it as a file) and `storage`: History's Balance and Storage tabs.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  try {
    if (action === "statement") {
      if (req.nextUrl.searchParams.get("format") === "csv") {
        const name = `riff-statement-${new Date().toISOString().slice(0, 10)}.csv`;
        return new NextResponse(await statementCsv(), { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` } });
      }
      return NextResponse.json(await readStatement(req.nextUrl.searchParams.get("cursor")), { headers: NO_STORE });
    }
    if (action === "storage") return NextResponse.json(await readStorageDetail(), { headers: NO_STORE });
    if (action !== "summary") return NextResponse.json({ message: "That billing action does not exist.", hint: "Reload the page." }, { status: 404, headers: NO_STORE });
    return NextResponse.json(await readBilling({ ip: clientIp(req.headers), country: clientCountry(req.headers) }), { headers: NO_STORE });
  } catch (e) {
    return failed(e);
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await ctx.params;
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return NextResponse.json({ message: "The form is too large.", hint: "Reload the page." }, { status: 413, headers: NO_STORE });
    let body: unknown = {};
    try {
      body = text ? (JSON.parse(text) as unknown) : {};
    } catch {
      return NextResponse.json({ message: "The form could not be read.", hint: "Reload the page." }, { status: 400, headers: NO_STORE });
    }
    return NextResponse.json(await runBillingAction(action, body, { ip: clientIp(req.headers), country: clientCountry(req.headers) }), { headers: NO_STORE });
  } catch (e) {
    return failed(e);
  }
}
