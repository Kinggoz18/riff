import { openLocal, type RuntimeServices } from "./runtime.js";

/**
 * The services the app runs on. The app imports this module by its package name (`@riff/local/services`), so a build
 * can put another module with the same `openServices` in its place (`RIFF_SERVICES_MODULE`, read by `next.config.ts`).
 * The free app opens its local database, files and worker.
 */
export async function openServices(): Promise<RuntimeServices> {
  return openLocal();
}
