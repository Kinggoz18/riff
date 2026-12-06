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

const config: NextConfig = {
  output: "standalone",
  outputFileTracingIncludes: { "/**": ["../../node_modules/ffmpeg-static/**", "../../node_modules/ffprobe-static/**", "../../node_modules/@mediapipe/tasks-vision/**", "../../node_modules/three/build/**", "../../node_modules/three/package.json"] },
  // The deployment is fixed when the app is built, so the pages, the proxy and the server always agree on it (`brand.ts`).
  env: { RIFF_BUILD_FIXTURES: process.env.RIFF_E2E === "1" ? "1" : "0", RIFF_DEPLOYMENT: process.env.RIFF_DEPLOYMENT ?? "" },
  transpilePackages: ["@riff/core", "@riff/local", ...(servicesPackage ? [servicesPackage] : [])],
  serverExternalPackages: ["better-sqlite3", "ffmpeg-static", "ffprobe-static", "playwright", "playwright-core", "@mediapipe/tasks-vision", "three", "onnxruntime-node", ...servicesExternal],
  // Workspace sources import `.js` paths that are `.ts` files.
  // `dev` and `build` pass `--webpack`, which applies extensionAlias.
  // `proxy.ts` runs on /api/*; Next truncates proxied bodies at 10 MB by default, which broke every clip over 10 MB.
  // Keep this at the upload cap plus multipart overhead (`UPLOAD_MAX_BYTES` + 64 KiB in src/uploads.ts).
  experimental: { extensionAlias: { ".js": [".ts", ".tsx", ".js"] }, proxyClientMaxBodySize: 200 * 1024 * 1024 + 65536 },
  webpack: (cfg, { isServer, nextRuntime, webpack }) => {
    cfg.module.rules.push({ test: /\.sql$/, resourceQuery: /raw/, type: "asset/source" });
    if (servicesModule) {
      cfg.resolve.alias = { ...cfg.resolve.alias, "@riff/local/services$": servicesModule };
      // The services module lives outside this repository; its own imports of Riff's packages resolve from here.
      cfg.resolve.modules = [...(cfg.resolve.modules ?? ["node_modules"]), join(root, "../../node_modules")];
    }
    if (process.env.RIFF_E2E !== "1" && process.env.NODE_ENV === "production") {
      cfg.plugins.push(new webpack.NormalModuleReplacementPlugin(/(?:^|[\\/])(?:fixture-provider|fake-store)\.[jt]s$/, (resource: { request: string }) => {
        resource.request = resource.request.includes("fixture-provider") ? join(root, "../../packages/core/src/provider/production-provider.ts") : join(root, "../../packages/local/src/provider/production-store.ts");
      }));
      cfg.resolve.alias = { ...cfg.resolve.alias, "./provider/fixture-provider.js": join(root, "../../packages/core/src/provider/production-provider.ts"), "./fixture-provider.js": join(root, "../../packages/core/src/provider/production-provider.ts"), "./provider/fake-store.js": join(root, "../../packages/local/src/provider/production-store.ts") };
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
