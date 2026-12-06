import { readUsageTotal, subscribeUsageEvents } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const encoder = new TextEncoder();
  let closed = false;
  let unsub: (() => void) | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let controller: ReadableStreamDefaultController<Uint8Array>;
  const close = () => {
    if (closed) return;
    closed = true;
    unsub?.();
    clearInterval(heartbeat);
    request.signal.removeEventListener("abort", close);
    try { controller.close(); } catch { /* The reader may already have cancelled. */ }
  };
  const stream = new ReadableStream<Uint8Array>({
    async start(next) {
      controller = next;
      request.signal.addEventListener("abort", close, { once: true });
      if (request.signal.aborted) { close(); return; }
      const enqueue = (text: string) => {
        if (closed) return;
        try {
          // A stalled reader must not accumulate ledger updates in memory.
          if ((controller.desiredSize ?? 0) <= 0) { close(); return; }
          controller.enqueue(encoder.encode(text));
        } catch { close(); }
      };
      let sending = false;
      let pending = false;
      const send = async () => {
        if (closed) return;
        pending = true;
        if (sending) return;
        sending = true;
        try {
          while (pending && !closed) {
            pending = false;
            try {
              const total = await readUsageTotal();
              enqueue(`data: ${JSON.stringify(total)}\n\n`);
            } catch (e) {
              // Named event so the client retries instead of mistaking an error for a total.
              console.error("usage total could not be read", e);
              enqueue("event: usage-error\ndata: {}\n\n");
            }
          }
        } finally { sending = false; }
      };
      try {
        const stop = await subscribeUsageEvents(() => { void send(); });
        if (closed) { stop(); return; }
        unsub = stop;
        heartbeat = setInterval(() => { enqueue(": keep-alive\n\n"); }, 15_000);
        void send();
      } catch { close(); }
    },
    cancel() { close(); },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
