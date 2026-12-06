import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { Dialog } from "./dialog";

it("defers the native dialog portal until after hydration", () => {
  expect(renderToString(<Dialog label="Review" onClose={() => {}}>Selected take</Dialog>)).toBe("");
});
