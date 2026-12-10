import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/composition", () => ({ readSettingsSnapshot: mocks.read, httpError: () => ({ status: 500, message: "x", hint: "" }) }));
import { GET } from "./route";

const secrets = { replicate: { last4: "set" }, fal: { last4: null }, s3: { last4: "abcd" } };
beforeEach(() => mocks.read.mockReset());

it("answers which provider keys are set from the keys, also where the snapshot lists no providers", async () => {
  // Where the service owns the settings, the snapshot names no providers; the Model lists still need to know the keys.
  mocks.read.mockResolvedValue({ providers: [], secrets });
  expect(await (await GET()).json()).toEqual({ replicate: true, fal: false });
});

it("never answers for a key that is not a provider's, nor with any part of a key", async () => {
  mocks.read.mockResolvedValue({ providers: [{ id: "replicate" }, { id: "fal" }], secrets });
  const body = await (await GET()).json() as Record<string, unknown>;
  expect(body).not.toHaveProperty("s3");
  for (const value of Object.values(body)) expect(typeof value).toBe("boolean");
});
