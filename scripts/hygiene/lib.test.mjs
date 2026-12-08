import { describe, expect, it } from "vitest";
import { checkCommitMessage, checkIdentity, checkOrigin, checkPaths, checkPlaceholders, checkSecrets, checkSize, checkTerms, checkUiClasses, checkProductCopy, identityPatterns, licensorHost, licensorName, termRegexes, withoutPublicIdentity, checkNotes } from "./lib.mjs";

describe("checkUiClasses", () => {
  it("flags retired button links and tiny text in screen code only", () => {
    expect(checkUiClasses("apps/web/src/ui/a.tsx", '<button className="harness-link">Go</button>')).toHaveLength(1);
    expect(checkUiClasses("apps/web/src/ui/a.tsx", '<p className="text-[10px]">x</p>')).toHaveLength(1);
    expect(checkUiClasses("apps/web/src/ui/a.tsx", '<p className="text-[11px] btn-quiet">x</p>')).toHaveLength(0);
    expect(checkUiClasses("docs/a.md", "harness-link")).toHaveLength(0);
  });
});

const w = (...p) => p.join("");

describe("checkPaths", () => {
  it("flags private files and allows the env example", () => {
    const bad = [".env", ".env.local", "apps/web/.env", "data/riff.db", ".internal/" + "notes.md", ".cursor/rules/a.mdc", "apps/web/CLAUDE.md", "PROMPT.md", "refs/a.png"];
    expect(checkPaths(bad).filter((f) => f.rule === "private-path")).toHaveLength(bad.length);
    expect(checkPaths([".env.example", "src/data.ts", "docs/ARCHITECTURE.md", "AGENTS.md", "CLAUDE.md"])).toEqual([]);
  });
  it("flags forbidden file names", () => {
    expect(checkPaths([w("docs/ROAD", "MAP.md")])[0]?.rule).toBe("forbidden-name");
  });
});

describe("checkSecrets", () => {
  it("finds keys and ignores masked ones", () => {
    expect(checkSecrets("a", w("key = sk-or-v1-", "0123456789abcdef0123456789abcdef"))).toHaveLength(1);
    expect(checkSecrets("a", w("AKIA", "ABCDEFGHIJKLMNOP"))).toHaveLength(1);
    expect(checkSecrets("a", "sk-or-v1-••••3f9a")).toEqual([]);
  });
});

describe("checkTerms", () => {
  const r = termRegexes(["alpha", "beta gamma", "# comment", ""]);
  it("matches whole words, phrases and file names", () => {
    expect(checkTerms("f", "the Alpha build", r)).toHaveLength(1);
    expect(checkTerms("f", "beta-gamma here", r)).toHaveLength(1);
    expect(checkTerms("f", "alphabet", r)).toEqual([]);
    expect(checkTerms("docs/alpha.md", "", r)[0]?.rule).toBe("banned-term-in-name");
  });
});

describe("checkIdentity", () => {
  const p = identityPatterns(["zq-host-01"]);
  it("flags home paths, emails and given identifiers", () => {
    expect(checkIdentity("f", w("see /ho", "me/someone/x"), p)).toHaveLength(1);
    expect(checkIdentity("f", w("mail a", "@b.co"), p)).toHaveLength(1);
    expect(checkIdentity("f", "ran on zq-host-01", p)).toHaveLength(1);
    expect(checkIdentity("f", "import x from './a'", p)).toEqual([]);
    expect(checkIdentity("f", "/art/logo@2x.webp", p)).toEqual([]);
  });
  it("accepts the repository's own address and its owner's handle, and nothing else that names the owner", () => {
    const owner = identityPatterns(["zq-owner"]);
    const url = "https://github.com/zq-owner/riff";
    expect(checkIdentity("f", withoutPublicIdentity(`* @zq-owner\ngit clone ${url}.git`, url), owner)).toEqual([]);
    expect(checkIdentity("f", withoutPublicIdentity("made by zq-owner", url), owner)).toHaveLength(1);
    expect(checkIdentity("f", withoutPublicIdentity("* @zq-owner-team", url), owner)).toHaveLength(1);
  });
});

describe("checkPlaceholders", () => {
  it("flags markers and ignores this checker", () => {
    expect(checkPlaceholders("a.ts", "leave a " + "TO" + "DO here")).toHaveLength(1);
    expect(checkPlaceholders("scripts/hygiene/lib.mjs", "")).toEqual([]);
  });
});

describe("checkSize", () => {
  it("flags large tracked files, including screenshots", () => {
    expect(checkSize("src/a.ts", 1_000)).toEqual([]);
    expect(checkSize("docs/screens/generate-1440.png", 1_500_000)[0]?.rule).toBe("large-file");
    expect(checkSize("src/a.ts", 1_000_001)[0]?.rule).toBe("large-file");
  });
});

describe("checkCommitMessage", () => {
  it("requires a conventional subject and rejects trailers", () => {
    expect(checkCommitMessage("feat(core): lock the job lease\n\nA dead worker must not extend its lease.\n")).toEqual([]);
    expect(checkCommitMessage("Added stuff")[0]?.rule).toBe("subject-format");
    expect(checkCommitMessage("feat(core): lock the job lease.\n").some((f) => f.rule === "subject-period")).toBe(true);
    expect(checkCommitMessage("feat(core): lock the job lease\n\nCo-authored-by: Someone <a@b.c>\n").some((f) => f.rule === "trailer")).toBe(true);
  });
});

describe("checkOrigin", () => {
  it("flags attributed or dated origin notes", () => {
    for (const s of [w("// Sam, 2024-03-01, ", "from the forum"), w("idea from Bob on ", "March 3"), w("cop", "ied from a gist"), w("as se", "en in a demo"), w("works the sa", "me as Acme")])
      expect(checkOrigin("f", s).length).toBeGreaterThan(0);
  });
  it("allows plain why-comments", () => {
    expect(checkOrigin("f", "// Retry once because the provider drops idle sockets.")).toEqual([]);
  });
});

describe("checkNotes", () => {
  // Built from parts so this test file does not flag itself.
  const id = "F" + "139", run = "W" + "6", live = "job" + "_01M7PKA8WYXVWFJZHH64PNS1DT";
  it("flags finding ids, run labels, live job ids, private doc pointers, evidence paths and dated run notes", () => {
    expect(checkNotes("f", `keeps the clip (${id})`)).toHaveLength(1);
    expect(checkNotes("f", `the third ${run} run`)).toHaveLength(1);
    expect(checkNotes("f", `recorded on ${live}`)).toHaveLength(1);
    expect(checkNotes("f", "see ." + "internal/NOTES.md")).toHaveLength(1);
    expect(checkNotes("f", "from ." + "artifacts/20261027-0430-real-faces")).toHaveLength(1);
    expect(checkNotes("f", "chosen on 18 Nov" + "ember 2026")).toHaveLength(1);
    expect(checkNotes("f", "the voice a cast member keeps (" + "D1)")).toHaveLength(1);
  });
  it("leaves code, storage names, keys, test timestamps and dated citations of public pages alone", () => {
    for (const ok of ["const B2 = add3(A, B);", "an S3-compatible bucket", "press F11", "at: \"2026-11-17T10:00:00Z\"", "fetched 18 Nov" + "ember 2026: the model's page", "its public page, read 12 Nov" + "ember 2026", "w-1 h-1"]) {
      expect(checkNotes("f", ok), ok).toEqual([]);
    }
  });
});

describe("licensorName", () => {
  it("reads the licensor from the license's notice, and the identity check then accepts that exact name", () => {
    const name = licensorName("Required Notice: Copyright Zqx Person (https://example.com)\n");
    expect(name).toBe("Zqx Person");
    const p = identityPatterns(["Zqx"]);
    expect(checkIdentity("f", withoutPublicIdentity("between you and Zqx Person, the licensor", "https://github.com/zq-owner/riff", name), p)).toEqual([]);
    expect(checkIdentity("f", withoutPublicIdentity("Zqx chose this", "https://github.com/zq-owner/riff", name), p)).toHaveLength(1);
  });
});

describe("licensorHost", () => {
  it("accepts contact addresses at the licensor's own website, and no other address", () => {
    const notice = "Required Notice: Copyright Zqx Person (https://zqx-site.example)\n";
    const host = licensorHost(notice);
    expect(host).toBe("zqx-site.example");
    const p = identityPatterns([]);
    const url = "https://github.com/zq-owner/riff";
    expect(checkIdentity("f", withoutPublicIdentity("Email hello@" + "zqx-site.example", url, "", host), p)).toEqual([]);
    expect(checkIdentity("f", withoutPublicIdentity("Email someone@" + "other.example", url, "", host), p)).toHaveLength(1);
  });
});


describe("checkProductCopy", () => {
  it("flags words that put Riff down in what people read, and leaves comments, tests and fixtures alone", () => {
    expect(checkProductCopy("packages/core/src/jobs/a.ts", 'label: "One-step recast (new, untested)"')).toHaveLength(1);
    expect(checkProductCopy("apps/web/src/help/guide.ts", '"a model not proven on real faces"')).toHaveLength(1);
    expect(checkProductCopy("docs/recast.md", "This is experimental.")).toHaveLength(1);
    expect(checkProductCopy("packages/core/src/jobs/a.ts", "  // not tested live yet")).toHaveLength(0);
    expect(checkProductCopy("packages/core/src/jobs/a.test.ts", '"untested"')).toHaveLength(0);
    expect(checkProductCopy("packages/core/src/provider/fixtures/x.json", "experimental")).toHaveLength(0);
    expect(checkProductCopy("apps/web/src/ui/a.tsx", "Riff checks every shot.")).toHaveLength(0);
  });
});
