import type { OpenApiSchema } from "../schema.js";
import data from "./schema-snapshot.json";

/** fal's schema for each model Riff pins, recorded by scripts/fal-model-schemas.mjs. */
export const FAL_SCHEMA_SNAPSHOT = data as unknown as Record<string, OpenApiSchema>;
