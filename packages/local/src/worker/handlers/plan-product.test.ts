import { describe, expect, it } from "vitest";
import { showsProduct } from "./plan.js";

describe("which shots show the product", () => {
  it("a shot shows it when its words name it, its kind, or the product", () => {
    expect(showsProduct("Maya taps through photos on the phone", "the light blue smartphone")).toBe(true);
    expect(showsProduct("Close on the smartphone's cameras", "the light blue smartphone")).toBe(true);
    expect(showsProduct("Maya holds up the product", "The product")).toBe(true);
    expect(showsProduct("Maya fills a water bottle at the sink", "the light blue smartphone")).toBe(false);
    expect(showsProduct("Light pours through the window", "the light blue smartphone")).toBe(false);
  });
});
