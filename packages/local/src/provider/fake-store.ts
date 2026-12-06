import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type ProviderKind } from "@riff/core";
import { setFakeJobStoreFactory, type FakeJobSnapshot, type FakeJobStore } from "@riff/core/testing";

export function fileFakeJobStore(path: string, captureRequests = false): FakeJobStore {
  return {
    captureRequests,
    load() {
      try {
        return JSON.parse(readFileSync(path, "utf8")) as FakeJobSnapshot;
      } catch {
        return null;
      }
    },
    save(snapshot) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(snapshot));
    },
  };
}

export function bindFakeJobStore(dataDir: string): void {
  setFakeJobStoreFactory((kind: ProviderKind) => fileFakeJobStore(join(dataDir, `fake-jobs-${kind}.json`), process.env.RIFF_E2E === "1"));
}
