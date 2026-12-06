import { describe, expect, it } from "vitest";
import { clientCountry } from "./client-ip";

const headers = (value?: string) => new Headers(value === undefined ? {} : { "cf-ipcountry": value });

describe("the country a request came from", () => {
  it("reads the network's two-letter country, and nothing it does not know", () => {
    expect(clientCountry(headers("ng"))).toBe("NG");
    expect(clientCountry(headers(" CA "))).toBe("CA");
    expect(clientCountry(headers("T1"))).toBe("T1");
    expect(clientCountry(headers("XX"))).toBeNull();
    expect(clientCountry(headers("GBR"))).toBeNull();
    expect(clientCountry(headers(""))).toBeNull();
    expect(clientCountry(headers())).toBeNull();
  });
});
