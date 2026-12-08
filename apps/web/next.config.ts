import type { NextConfig } from "next";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const nodeInstrumentation = join(root, "src/instrumentation.node.ts");

// The services the app runs on (`@riff/local/services`): the free app's local stores unless a build names another module
// with the same `openServices`, as a package specifier (`RIFF_SERVICES_MODULE`). That package is compiled like the
// workspace packages, and the packages it names in `RIFF_SERVICES_EXTERNAL` (comma-separated) are loaded at run time
// instead of bundled. Nothing else about the build changes.
const servicesModule = process.env.RIFF_SERVICES_MODULE?.trim() || null;
const servicesPackage = servicesModule ? servicesModule.split("/").slice(0, servicesModule.startsWith("@") ? 2 : 1).join("/") : null;
const servicesExternal = (process.env.RIFF_SERVICES_EXTERNAL ?? "").split(",").map((name) => name.trim()).filter(Boolean);
// The services module's own pages (`deployment.servicePages`), as a package specifier (`RIFF_SERVICE_PAGES_MODULE`), in place
// of `src/service-pages.ts`, which has none. They are compiled like the app's own pages and may use its components through
// `@riff/web/...`, this app's `src`, as the app's own routes import them.
const servicePagesModule = process.env.RIFF_SERVICE_PAGES_MODULE?.trim() || null;
// Next keys its build cache on its own settings, not on what the webpack function below changes. Without this, building the
// free app and then the online service in one checkout reused the free app's compiled services in the online build.
const buildVariant = JSON.stringify({ services: servicesModule, pages: servicePagesModule, external: servicesExternal, fixtures: process.env.RIFF_E2E === "1" });

/**
 * Route files a deployment builds beyond the usual ones (`page.tsx`, `route.ts`). A file named `page.own-settings.tsx` or
 * `route.own-settings.ts` belongs to settings one person owns (`deployment.settings` is "person": Storage, first-run setup,
 * Advanced), and `*.own-keys.*` to keys saved in Settings (`deployment.secrets` is "saved"). A deployment without them never
 * builds those files, so it has no such page or route at all, not one that is hidden. `next-config.test.ts` checks this
 * list against every deployment's record.
 */
export const OWN_ROUTE_FILES: Readonly<Record<string, readonly string[]>> = { local: ["own-settings", "own-keys"], online: [] };

export function pageExtensionsFor(deploymentName: string | undefined): string[] {
  const own = OWN_ROUTE_FILES[deploymentName?.trim() || "local"] ?? [];
  return [...own.flatMap((kind) => [`${kind}.tsx`, `${kind}.ts`]), "tsx", "ts", "jsx", "js"];
}

const PUBLIC_FILES = ["/fonts/:path*", "/art/:path*", "/styles/:path*", "/guide/:path*", "/layout/:path*", "/favicon.ico"];

const config: NextConfig = {
  pageExtensions: pageExtensionsFor(process.env.RIFF_DEPLOYMENT),
  output: "standalone",
  // The proxy's rewrites (a hidden tool's 404, the service pages' host) name the address the server was started on, and
  // this keeps Next from turning that back into `localhost`: Next compares rewrites with the started address (127.0.0.1
  // online) and fetched every other one again as an outside site (`proxy.ts`, `internalUrl`).
  skipProxyUrlNormalize: true,
  outputFileTracingIncludes: { "/**": ["../../node_modules/ffmpeg-static/**", "../../node_modules/ffprobe-static/**", "../../node_modules/@mediapipe/tasks-vision/**", "../../node_modules/three/build/**", "../../node_modules/three/package.json"] },
  // The deployment is fixed when the app is built, so the pages, the proxy and the server always agree on it (`brand.ts`).
  env: { RIFF_BUILD_FIXTURES: process.env.RIFF_E2E === "1" ? "1" : "0", RIFF_DEPLOYMENT: process.env.RIFF_DEPLOYMENT ?? "", RIFF_RELEASE: process.env.RIFF_RELEASE ?? "" },
  transpilePackages: ["@riff/core", "@riff/local", ...(servicesPackage ? [servicesPackage] : [])],
  serverExternalPackages: ["better-sqlite3", "ffmpeg-static", "ffprobe-static", "playwright", "playwright-core", "@mediapipe/tasks-vision", "three", "onnxruntime-node", ...servicesExternal],
  // Workspace sources import `.js` paths that are `.ts` files.
  // `dev` and `build` pass `--webpack`, which applies extensionAlias.
  // `proxy.ts` runs on /api/*; Next truncates proxied bodies at 10 MB by default, which broke every clip over 10 MB.
  // Keep this at the upload cap plus multipart overhead (`UPLOAD_MAX_BYTES` + 64 KiB in src/uploads.ts).
  experimental: { extensionAlias: { ".js": [".ts", ".tsx", ".js"] }, proxyClientMaxBodySize: 200 * 1024 * 1024 + 65536 },
  // The fonts and pictures in `public/` keep their names from one release to the next, so Next serves them with `max-age=0` and every
  // page load, and the tab icon on every move between screens, asks for each one again. A browser may keep them for a week and
  // refresh them in the background after that.
  headers: async () => PUBLIC_FILES.map((source) => ({ source, headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=2592000" }] })),
  webpack: (cfg, { isServer, nextRuntime, webpack }) => {
    if (cfg.cache && typeof cfg.cache === "object" && cfg.cache.type === "filesystem") cfg.cache = { ...cfg.cache, version: `${cfg.cache.version ?? ""}|${buildVariant}` };
    cfg.module.rules.push({ test: /\.sql$/, resourceQuery: /raw/, type: "asset/source" });
    if (servicesModule) {
      cfg.resolve.alias = { ...cfg.resolve.alias, "@riff/local/services$": servicesModule };
      // The services module lives outside this repository; its own imports of Riff's packages resolve from here.
      cfg.resolve.modules = [...(cfg.resolve.modules ?? ["node_modules"]), join(root, "../../node_modules")];
    }
    cfg.resolve.alias = { ...cfg.resolve.alias, "@riff/web": join(root, "src") };
    // Swapped before resolving: `@riff/web/*` is also a tsconfig path, which Next resolves ahead of any alias.
    if (servicePagesModule) {
      cfg.plugins.push(new webpack.NormalModuleReplacementPlugin(/^@riff\/web\/service-pages$/, (resource: { request: string }) => { resource.request = servicePagesModule; }));
      // The pages live outside this repository; `next` and React resolve from this app's own packages.
      cfg.resolve.modules = [...(cfg.resolve.modules ?? ["node_modules"]), join(root, "node_modules"), join(root, "../../node_modules")];
    }
    if (process.env.RIFF_E2E !== "1" && process.env.NODE_ENV === "production") {
      cfg.plugins.push(new webpack.NormalModuleReplacementPlugin(/(?:^|[\\/])(?:fixture-provider|fake-store)\.[jt]s$/, (resource: { request: string }) => {
        resource.request = resource.request.includes("fixture-provider") ? join(root, "../../packages/core/src/provider/production-provider.ts") : join(root, "../../packages/local/src/provider/production-store.ts");
      }));
      cfg.resolve.alias = { ...cfg.resolve.alias, "./provider/fixture-provider.js": join(root, "../../packages/core/src/provider/production-provider.ts"), "./fixture-provider.js": join(root, "../../packages/core/src/provider/production-provider.ts"), "./provider/fake-store.js": join(root, "../../packages/local/src/provider/production-store.ts") };
    }
    if (!isServer) {
      // Pages import a few helpers from `@riff/core`'s index, which re-exports the whole package. Nothing a page relies on happens
      // when a core module is imported (registering the bundled providers matters only on the server), so the browser bundle
      // keeps just the modules a page uses instead of the whole package.
      cfg.module.rules.push({ test: /[\\/]packages[\\/]core[\\/]src[\\/]/, sideEffects: false });
    }
    if (nextRuntime === "edge" || !isServer) {
      cfg.resolve = cfg.resolve ?? {};
      cfg.resolve.alias = {
        ...cfg.resolve.alias,
        "better-sqlite3": false,
        [nodeInstrumentation]: false,
      };
      return cfg;
    }
    // `node:fs` is not treated as a Node builtin unless we externalize it.
    const prev = cfg.externals;
    cfg.externals = [
      // The services module's run-time packages are loaded from its own node_modules, which this app cannot see when it
      // decides what to bundle, so they are named here explicitly.
      ({ request }: { request?: string }, callback: (err?: Error | null, result?: string) => void) => {
        if (request && servicesExternal.some((name) => request === name || request.startsWith(`${name}/`))) {
          callback(null, `commonjs ${request}`);
          return;
        }
        callback();
      },
      ...(Array.isArray(prev) ? prev : prev ? [prev] : []),
      ({ request }: { request?: string }, callback: (err?: Error | null, result?: string) => void) => {
        if (request?.startsWith("node:")) {
          callback(null, `commonjs ${request.slice(5)}`);
          return;
        }
        callback();
      },
    ];
    return cfg;
  },
};

export default config;
