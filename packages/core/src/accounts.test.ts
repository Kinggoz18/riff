import { describe, expect, it } from "vitest";
import { readSignUpChoices } from "./accounts.js";

describe("the choices made on Create an account", () => {
  it("agree to the Terms only on a strict true, and carry news only with them", () => {
    expect(readSignUpChoices({ terms: true, news: true })).toEqual({ terms: true, news: true });
    expect(readSignUpChoices({ terms: true })).toEqual({ terms: true, news: false });
    expect(readSignUpChoices({ terms: true, news: "yes" })).toEqual({ terms: true, news: false });
    for (const raw of [null, undefined, "terms", {}, { terms: false, news: true }, { terms: "true" }, { terms: 1 }, { news: true }]) {
      expect(readSignUpChoices(raw)).toBeUndefined();
    }
  });
});
