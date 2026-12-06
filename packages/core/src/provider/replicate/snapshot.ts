import type { OpenApiSchema } from "../schema.js";
import data from "./schema-snapshot.json";

/** Replicate's schema for each model Riff pins, recorded by scripts/replicate-model-pages.mjs. */
export const REPLICATE_SCHEMA_SNAPSHOT = data as unknown as Record<string, OpenApiSchema>;
