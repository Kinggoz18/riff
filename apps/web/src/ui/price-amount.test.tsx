import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PriceAmount, PriceLine, SettledPrice } from "./price-line";

const text = (node: React.ReactElement) => renderToStaticMarkup(node).replace(/<[^>]+>/g, "");

describe("a price that has not arrived yet", () => {
  it("says it is being worked out, and only an answer with no rate says no price is listed", () => {
    expect(text(<PriceLine estimate={null} />)).toBe("Working out the price…");
    expect(text(<PriceLine estimate={null} extra="end pictures" />)).toBe("Working out the price…");
    expect(renderToStaticMarkup(<PriceLine estimate={null} compact />)).toContain('title="Working out the price">…<');
    expect(text(<PriceLine estimate={{ oneTake: null, upTo: null, lines: [] }} />)).toBe("No price listed");
    const failed = { oneTake: null, upTo: null, lines: [], reviewError: "Riff could not be reached. Reload the page." };
    expect(renderToStaticMarkup(<PriceLine estimate={failed} compact />)).toMatch(/title="Riff could not be reached[^"]*">Full price unknown</);
    expect(text(<PriceLine estimate={{ oneTake: 90_000, upTo: 90_000, lines: [] }} />)).toBe("About $0.09");
  });
});

describe("a take a free generation paid for", () => {
  it("says Free generation instead of a price, with anything still paid after it", () => {
    expect(text(<PriceAmount microUsd={0} free />)).toBe("Free generation");
    expect(text(<PriceAmount microUsd={1_000} estimated free />)).toBe("Free generation + $0.001 est.");
    expect(text(<PriceAmount microUsd={30_000} estimated />)).toBe("$0.03 est.");
    expect(text(<SettledPrice microUsd={25_000} source="reported" estimate={30_000} free={25_000} />)).toBe("Free generation");
    expect(text(<SettledPrice microUsd={25_000} source="reported" estimate={30_000} />)).not.toMatch(/Free/);
  });
});
