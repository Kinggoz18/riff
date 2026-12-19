export type Fail = { message: string; hint: string };

async function readBody<T>(res: Response): Promise<T & Partial<Fail>> {
  return (await res.json().catch(() => ({}))) as T & Partial<Fail>;
}

/**
 * A failed answer that is not Riff's own (a proxy's error page, a dropped connection) names that, never one screen's data:
 * the same reader serves every screen.
 */
const UNREACHED: Fail = { message: "Riff could not be reached.", hint: "Reload the page." };

function failure(data: Partial<Fail>): Fail {
  return data.message ? { message: data.message, hint: data.hint ?? UNREACHED.hint } : UNREACHED;
}

const inflight = new Map<string, Promise<{ ok: true; data: unknown } | { ok: false } & Fail>>();

export async function getJson<T>(url: string, opts?: { signal?: AbortSignal; revision?: number }): Promise<{ ok: true; data: T } | { ok: false } & Fail> {
  const key = opts?.revision === undefined ? url : `${url}#read=${opts.revision}`;
  const pending = opts?.signal ? undefined : inflight.get(key);
  if (pending) return pending as Promise<{ ok: true; data: T } | { ok: false } & Fail>;
  const run = (async () => {
    const res = await fetch(url, { cache: "no-store", signal: opts?.signal });
    const data = await readBody<T>(res);
    if (!res.ok) {
      return { ok: false, ...failure(data) } as const;
    }
    return { ok: true, data } as const;
  })();
  if (!opts?.signal) inflight.set(key, run as Promise<{ ok: true; data: unknown } | { ok: false } & Fail>);
  try {
    return await run;
  } finally {
    if (!opts?.signal) inflight.delete(key);
  }
}

/** A read whose fields are too long for a web address (a prompt), sent form-encoded in a POST body. */
export async function postForm<T>(url: string, body: string, opts?: { signal?: AbortSignal }): Promise<{ ok: true; data: T } | { ok: false } & Fail> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
    signal: opts?.signal,
  });
  const data = await readBody<T>(res);
  if (!res.ok) return { ok: false, ...failure(data) };
  return { ok: true, data };
}

export async function sendJson<T>(
  url: string,
  method: "POST" | "PUT" | "DELETE",
  body?: unknown,
): Promise<{ ok: true; data: T } | { ok: false; status: number; /** Set when the server said how long to wait before asking again. */ retryAfterSec?: number } & Fail> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await readBody<T & { retryAfterSec?: unknown }>(res);
  if (!res.ok) {
    const wait = typeof data.retryAfterSec === "number" && Number.isFinite(data.retryAfterSec) && data.retryAfterSec > 0 ? { retryAfterSec: Math.ceil(data.retryAfterSec) } : {};
    return { ok: false, status: res.status, message: data.message ?? "Something went wrong.", hint: data.hint ?? "Try again.", ...wait };
  }
  return { ok: true, data };
}
