import { describe, expect, it } from "vitest";
import { crossSiteWrite } from "./same-origin";

const h = (row: Record<string, string>) => ({ get: (name: string) => row[name.toLowerCase()] ?? null });

describe("crossSiteWrite", () => {
  it("lets reads and header-less scripted writes through", () => {
    expect(crossSiteWrite("GET", h({ "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(crossSiteWrite("POST", h({ host: "127.0.0.1:3000" }))).toBe(false);
  });
  it("lets the app's own writes through", () => {
    expect(crossSiteWrite("POST", h({ host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", "sec-fetch-site": "same-origin" }))).toBe(false);
  });
  it("refuses a write another site sends", () => {
    expect(crossSiteWrite("POST", h({ host: "127.0.0.1:3000", origin: "https://evil.example", "sec-fetch-site": "cross-site" }))).toBe(true);
    expect(crossSiteWrite("PUT", h({ host: "127.0.0.1:3000", origin: "https://evil.example" }))).toBe(true);
    expect(crossSiteWrite("DELETE", h({ host: "127.0.0.1:3000", origin: "null" }))).toBe(true);
    expect(crossSiteWrite("POST", h({ host: "127.0.0.1:3000", origin: "not a url" }))).toBe(true);
  });
});
