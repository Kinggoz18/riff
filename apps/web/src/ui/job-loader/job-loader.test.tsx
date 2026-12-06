import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LOCAL } from "@riff/core";
import { deployment } from "@/brand";
import { JobElapsed, JobToy, elapsedLine } from "./job-loader";

describe("the job loader", () => {
  it("counts time as a clock", () => {
    expect(elapsedLine(0)).toBe("0:00");
    expect(elapsedLine(42_400)).toBe("0:42");
    expect(elapsedLine(185_000)).toBe("3:05");
    expect(elapsedLine(-5)).toBe("0:00");
  });
  it("adds nothing to the free app's screens, which keep their plain progress", () => {
    expect(deployment).toBe(LOCAL);
    const job = { status: "running", progress: { fraction: 0.4, label: "Rendering" }, startedAt: Date.now() };
    expect(renderToStaticMarkup(<JobToy job={job} />)).toBe("");
    expect(renderToStaticMarkup(<p>Making your draft<JobElapsed status="running" startedAt={job.startedAt} /></p>)).toBe("<p>Making your draft</p>");
  });
});
