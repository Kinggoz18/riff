import { outputUrls, type ProviderKind } from "../provider/models.js";
import type { ProviderClient } from "../provider/types.js";
import { assert, type Runner, type Subject } from "./harness.js";
import { withSubject } from "./harness.js";

async function readAll(body: AsyncIterable<Uint8Array>): Promise<number> {
  let n = 0;
  for await (const c of body) n += c.byteLength;
  return n;
}

export function providerContract(
  t: Runner,
  kind: ProviderKind,
  make: () => Promise<Subject<ProviderClient>>,
): void {
  t.describe(`Provider client (${kind})`, () => {
    const c = withSubject(t, make);

    t.it("lists and searches models", async () => {
      const n = await c().countModels();
      assert(n >= 1, "count");
      const list = await c().listModels();
      assert(list.length >= 1, "list");
      assert(
        list.every((m) => m.provider === kind && !m.id.toLowerCase().startsWith("openrouter/")),
        "kind labelled, no routed text endpoint",
      );
      const q = list[0]!.name.slice(0, 3);
      const found = await c().searchModels(q);
      assert(found.some((m) => m.id === list[0]!.id), "search hits a listed model");
    });

    t.it("reads a schema", async () => {
      const list = await c().listModels();
      const id = list[0]!.id;
      const version = list[0]!.versionId ?? "v1";
      const ver = await c().getVersion(id, version);
      assert(ver.schema !== undefined, "schema object");
    });

    t.it("submits, returns a job id, then collects without a second submit", async () => {
      const started = await c().submit({ version: "v1", model: "acme/one", input: { prompt: "hi" } });
      assert(typeof started.id === "string" && started.id.length > 0, "job id");
      const done = await c().getPrediction(started.id);
      assert(done.status === "succeeded" || done.status === "processing" || done.status === "starting", "mapped status");
      if (done.status === "succeeded") {
        const urls = outputUrls(done.output);
        assert(urls.length >= 1, "output urls");
      }
    });

    t.it("cancel does not throw on a known id", async () => {
      const started = await c().submit({ version: "v1", model: "acme/one", input: { prompt: "hi" } });
      await c().cancelPrediction(started.id);
    });

    t.it("streams an output url", async () => {
      const { contentType, body } = await c().streamUrl("https://files.example/out.mp4");
      assert(contentType.length > 0, "content type");
      assert((await readAll(body)) > 0, "bytes");
    });
  });

}
