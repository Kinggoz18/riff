import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PayWays } from "./settings-plan";

describe("how the payment page lets someone pay", () => {
  it("says Card or Google Pay only where the payment page offers Google Pay", () => {
    expect(renderToStaticMarkup(<PayWays wallets={["google_pay"]} />)).toContain("Card or Google Pay");
    expect(renderToStaticMarkup(<PayWays wallets={[]} />)).toBe("");
    expect(renderToStaticMarkup(<PayWays />)).toBe("");
  });
});
