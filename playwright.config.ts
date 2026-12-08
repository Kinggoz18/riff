import { copyFileSync, mkdirSync, mkdtempSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const dataDir = process.env.RIFF_DATA_DIR || mkdtempSync(join(tmpdir(), "riff-e2e-run-"));
process.env.RIFF_DATA_DIR = dataDir;
const publicDir = join(process.cwd(), "apps/web/public");
process.env.RIFF_PUBLIC_DIR = process.env.RIFF_PUBLIC_DIR || publicDir;
const port = process.env.E2E_PORT || "3001";
mkdirSync(join(dataDir, "files"), { recursive: true });
mkdirSync(join(dataDir, "tmp"), { recursive: true });
mkdirSync(join(dataDir, "models"), { recursive: true });
copyFileSync(join(process.cwd(), "packages/local/src/face-track/fixtures/models/face_landmarker.task"), join(dataDir, "models/face_landmarker.task"));
if (!existsSync(join(dataDir, "secret.key"))) writeFileSync(join(dataDir, "secret.key"), randomBytes(32));

export default defineConfig({
  testDir: "apps/web/e2e",
  fullyParallel: false,
  workers: 1,
  // Riff follows the device's light or dark setting until a look is picked. The browsers report dark, as the specs were
  // written for; the Appearance spec and the light sweep set Light and System themselves.
  use: { baseURL: `http://127.0.0.1:${port}`, colorScheme: "dark" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: `npm run build && PORT=${port} npm run start -w @riff/web`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { ...process.env, RIFF_DATA_DIR: dataDir, RIFF_PUBLIC_DIR: process.env.RIFF_PUBLIC_DIR, PORT: port, RIFF_E2E: "1", RIFF_FAKE_PROVIDER: "1" },
  },
});
