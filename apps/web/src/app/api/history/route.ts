import { httpError, readHistory, readHistoryTake } from "@/composition";
import { historyKind, historyRange, historyStatus } from "@/history-target";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  try {
    const id = query.get("job");
    if (id) {
      const take = await readHistoryTake(id);
      return take ? Response.json(take) : Response.json({ message: "That take could not be found." }, { status: 404 });
    }
    return Response.json(await readHistory(historyRange(query.get("range")), query.get("cursor") ?? undefined, { kind: historyKind(query.get("kind")), status: historyStatus(query.get("status")) }));
  } catch (error) {
    const err = httpError(error);
    return Response.json({ message: "History could not be loaded.", hint: err.hint }, { status: err.status });
  }
}
