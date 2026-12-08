import { describe, expect, it } from "vitest";
import { DEPLOYMENT_NAMES, deploymentFor } from "@riff/core";
import { OWN_ROUTE_FILES, pageExtensionsFor } from "../next.config";

describe("the route files each deployment builds", () => {
  it("builds the person's own settings and keys only where the deployment's record gives them to the person", () => {
    for (const name of DEPLOYMENT_NAMES) {
      const d = deploymentFor(name);
      const own = OWN_ROUTE_FILES[name] ?? [];
      expect(own.includes("own-settings"), name).toBe(d.settings === "person");
      expect(own.includes("own-keys"), name).toBe(d.secrets === "saved");
    }
  });

  it("keeps the usual route files everywhere, and the free app's own files when no deployment is named", () => {
    expect(pageExtensionsFor("online")).toEqual(["tsx", "ts", "jsx", "js"]);
    expect(pageExtensionsFor(undefined)).toContain("own-settings.tsx");
    expect(pageExtensionsFor("local")).toContain("own-keys.ts");
  });
});
