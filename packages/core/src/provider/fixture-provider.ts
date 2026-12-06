import { createFakeProvider, fakeJobStoreFor } from "./fake/adapter.js";
import type { ProviderKind } from "./models.js";
export function createFixtureProvider(kind: ProviderKind) { return createFakeProvider({ kind, store: fakeJobStoreFor(kind) }); }
export function fixtureAssetUrl(id: string) { return `https://files.example/fake/assets/${id}`; }
