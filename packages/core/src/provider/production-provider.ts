import { RiffError } from "../errors.js";
import type { ProviderKind } from "./models.js";
import type { ProviderClient } from "./types.js";
export function createFixtureProvider(_kind: ProviderKind): ProviderClient { throw new RiffError("provider_unavailable", "Test providers are unavailable in this build.", "Run npm start with a saved provider key."); }
export function fixtureAssetUrl(_id: string): string { throw new RiffError("provider_unavailable", "Test media is unavailable in this build.", "Use a bucket for live generation."); }
