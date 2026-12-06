import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PriceAmount, SettledPrice } from "./price-line";

const text = (node: React.ReactElement) => renderToStaticMarkup(node).replace(/<[^>]+>/g, "");

describe("a take a free generation paid for", () => {
  it("says Free generation instead of a price, with anything still paid after it", () => {
    expect(text(<PriceAmount microUsd={0} free />)).toBe("Free generation");
    expect(text(<PriceAmount microUsd={1_000} estimated free />)).toBe("Free generation + $0.001 est.");
    expect(text(<PriceAmount microUsd={30_000} estimated />)).toBe("$0.03 est.");
    expect(text(<SettledPrice microUsd={25_000} source="reported" estimate={30_000} free={25_000} />)).toBe("Free generation");
    expect(text(<SettledPrice microUsd={25_000} source="reported" estimate={30_000} />)).not.toMatch(/Free/);
  });
});
