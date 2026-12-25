import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { picksForTier } from "@riff/core";

// The stand-in provider has its answer at once, so nothing is gained by the seconds Riff leaves between asks of a real one.
vi.mock("../../../packages/core/src/provider/poll.js", () => ({ POLL_FIRST_MS: [20, 20, 20], POLL_THEN_MS: 20, nextPollDelay: () => 20 }));

/** The page's own server steps, as the free app runs them: a store in a folder of its own, and the worker making what they ask for. */
let dataDir: string, app: typeof import("./composition"), s: Awaited<ReturnType<typeof import("./composition")["getServices"]>>;
beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "riff-another-idea-"));
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  vi.stubEnv("RIFF_DATA_DIR", dataDir);
  app = await import("./composition"); s = await app.getServices();
  s.settings.set("modelRoles", picksForTier("medium")); s.settings.set("autoTagNewItems", false);
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
});
afterAll(async () => { await s.worker.stop(); vi.unstubAllEnvs(); rmSync(dataDir, { recursive: true, force: true }); });

const NEW = "A lighthouse keeper finds a door in the sea.";
type Planned = { id: string; status: string; error: { message: string } | null; payload: { projectId: string } };
const ask = (body: object) => app.runPlannerAction({ action: "plan", groupId: "group_1", ...body } as never) as Promise<Planned>;
/** The plan once it is made, or is not. */
async function ended(job: Planned): Promise<Planned> {
  for (let i = 0; i < 400; i += 1) {
    const now = await s.jobQueue.get(job.id) as Planned | null;
    if (now && now.status !== "queued" && now.status !== "running") return now;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("The plan is still being made.");
}
const film = async (id: string) => { const { project, shots } = await app.readPlanner("group_1", id); return { title: project.title, brief: project.world.logline, story: project.world.story, shots: shots.map((shot) => [shot.id, shot.prompt]) }; };
let films = 0;
/** A film of its own, planned as a person would. */
async function planned() {
  const short = `A bakery before dawn, day ${films += 1}.`, job = await ended(await ask({ short, briefChoice: "new" })); expect(job.status).toBe("succeeded");
  const id = job.payload.projectId, now = await film(id); expect(now.brief).toBe(short); expect(now.shots.length).toBeGreaterThan(1);
  return { id, now };
}

describe("another idea for a film that has a plan", () => {
  it("asks once whether to replace it, and changes nothing while it waits for the answer", async () => {
    const { id, now } = await planned();
    await expect(ask({ projectId: id, short: NEW })).rejects.toThrow("This project already has a plan.");
    expect(await film(id)).toEqual(now);
  });

  it("leaves the film alone when the new plan cannot start", async () => {
    const { id, now } = await planned(), again = { projectId: id, short: NEW, briefChoice: "replace", replace: true };
    // This kind of film needs a product, and none was added.
    await expect(ask({ ...again, format: "ugc-ad" })).rejects.toThrow(/product/i);
    expect(await film(id)).toEqual(now);
    s.secrets.delete("fal"); s.secrets.delete("replicate");
    await expect(ask(again)).rejects.toThrow();
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    expect(await film(id)).toEqual(now);
  });

  it("leaves the film as it was when the new plan fails, and gives it the new one whole when it is made", async () => {
    const { id, now } = await planned(), again = { projectId: id, briefChoice: "replace", replace: true };
    const failed = await ended(await ask({ ...again, short: `[fail] ${NEW}` }));
    expect(failed).toMatchObject({ status: "failed", payload: { projectId: id } });
    expect(await film(id)).toEqual(now);
    const made = await ended(await ask({ ...again, short: NEW })), next = await film(id);
    expect(made.status).toBe("succeeded"); expect(next.brief).toBe(NEW); expect(next.title).toBe(now.title);
    expect(next.shots.length).toBeGreaterThan(1); expect(next.shots.filter(([shot]) => now.shots.some(([was]) => was === shot))).toEqual([]);
  });
});
