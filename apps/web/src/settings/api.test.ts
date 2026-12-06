import { afterEach, expect, it, vi } from "vitest";
import { getJson } from "./api";
afterEach(() => vi.unstubAllGlobals());
it("coalesces one read revision without reusing a response started before a write", async () => {
  const finish: Array<(response: Response) => void> = [];
  const fetcher = vi.fn(() => new Promise<Response>(resolve => finish.push(resolve)));
  vi.stubGlobal("fetch", fetcher);
  const first = getJson("/api/editor", { revision: 0 });
  const same = getJson("/api/editor", { revision: 0 });
  const afterWrite = getJson("/api/editor", { revision: 1 });
  expect(fetcher).toHaveBeenCalledTimes(2);
  finish[0]!(Response.json({ trim: 100 }));
  expect(await first).toEqual({ ok: true, data: { trim: 100 } });
  expect(await same).toEqual(await first);
  finish[1]!(Response.json({ trim: 500 }));
  expect(await afterWrite).toEqual({ ok: true, data: { trim: 500 } });
});
