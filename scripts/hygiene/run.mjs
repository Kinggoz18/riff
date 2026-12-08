// Repo hygiene gate. Usage:
//   node scripts/hygiene/run.mjs            scan every tracked file
//   node scripts/hygiene/run.mjs --staged   scan staged files (pre-commit)
//   node scripts/hygiene/run.mjs --msg FILE scan a commit message (commit-msg)
import { repositoryUrl } from "../../docs/install.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { checkCommitMessage, checkIdentity, checkOrigin, checkPaths, checkPlaceholders, checkSecrets, checkSize, checkUiClasses, checkProductCopy, checkTerms, identityPatterns, licensorHost, licensorName, termRegexes, VERBATIM_TEXTS, withoutPublicIdentity, checkNotes, NOTES_EXEMPT } from "./lib.mjs";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 });
const args = process.argv.slice(2);
const mode = args[0] === "--staged" ? "staged" : args[0] === "--msg" ? "msg" : "all";

// The private lists live in the main checkout's `.internal`. A git worktree has none of its own, so it reads the main
// checkout's: without this, a commit made in a worktree skipped the word and name checks altogether.
const mainCheckout = dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim());
const privateDir = [join(root, ".internal"), join(mainCheckout, ".internal")].find((dir) => existsSync(dir)) ?? join(root, ".internal");
const termsFile = join(privateDir, "banned-terms.txt");
const terms = termRegexes(existsSync(termsFile) ? readFileSync(termsFile, "utf8").split("\n") : []);
const idFile = join(privateDir, "private-identifiers.txt");
// Generic account names (box, root, node...) would match ordinary words, so only distinctive ones are scanned.
const GENERIC = new Set(["box", "root", "user", "admin", "node", "runner", "ubuntu", "dev"]);
const extraIds = [...[userInfo().username, hostname()].filter((s) => !GENERIC.has(s.toLowerCase())), ...(existsSync(idFile) ? readFileSync(idFile, "utf8").split("\n").map((s) => s.trim()).filter((s) => s && !s.startsWith("#")) : [])];
const idPatterns = identityPatterns(extraIds);

// Files whose contents are generated or binary and are only checked by path.
const SKIP_CONTENT = /\.(png|jpe?g|webp|gif|ico|woff2?|ttf|otf|mp4|webm|mp3|wav|zip|gz|task)$|(^|\/)package-lock\.json$/i;

const licenseFile = join(root, "LICENSE");
const licenseText = existsSync(licenseFile) ? readFileSync(licenseFile, "utf8") : "";
const licensor = licensorName(licenseText);
const publicHost = licensorHost(licenseText);

const findings = [];
if (mode === "msg") {
  const msg = readFileSync(args[1], "utf8");
  const prose = msg.split("\n").filter((l) => !l.startsWith("#")).join("\n");
  findings.push(...checkCommitMessage(msg), ...checkTerms("commit message", prose, terms), ...checkOrigin("commit message", prose), ...checkIdentity("commit message", prose, idPatterns), ...checkNotes("commit message", prose));
} else {
  const files = (mode === "staged" ? git("diff", "--cached", "--name-only", "--diff-filter=ACMR") : git("ls-files")).split("\n").filter(Boolean);
  findings.push(...checkPaths(mode === "staged" ? [...new Set([...files, ...git("ls-files").split("\n").filter(Boolean)])] : files));
  for (const f of files) {
    const bytes = mode === "staged" ? Number(git("cat-file", "-s", `:${f}`)) : statSync(join(root, f)).size;
    findings.push(...checkSize(f, bytes));
    if (SKIP_CONTENT.test(f)) continue;
    const text = mode === "staged" ? git("show", `:${f}`) : readFileSync(join(root, f), "utf8");
    findings.push(...checkUiClasses(f, text), ...checkProductCopy(f, text));
    if (VERBATIM_TEXTS.some((r) => r.test(f))) {
      findings.push(...checkSecrets(f, text));
      continue;
    }
    findings.push(...checkSecrets(f, text), ...checkTerms(f, text, terms), ...checkIdentity(f, withoutPublicIdentity(text, repositoryUrl, licensor, publicHost), idPatterns), ...checkOrigin(f, text), ...checkPlaceholders(f, text), ...(NOTES_EXEMPT.some((r) => r.test(f)) ? [] : checkNotes(f, text)));
  }
  const gl = spawnSync("gitleaks", mode === "staged" ? ["protect", "--staged", "--no-banner", "--redact"] : ["detect", "--no-banner", "--redact"], { cwd: root, stdio: "inherit" });
  if (!gl.error && gl.status !== 0) findings.push({ file: "gitleaks", line: 0, rule: "secret", detail: "gitleaks reported a leak" });
}

if (mode !== "msg") {
  try {
    execFileSync(process.execPath, [join(root, "scripts/readme-install.mjs"), "--check"], { cwd: root, stdio: "pipe" });
  } catch {
    findings.push({ file: "README.md", line: 0, rule: "install-drift", detail: "Run node scripts/readme-install.mjs to sync the install steps." });
  }
}

if (findings.length) {
  for (const f of findings) console.error(`hygiene: ${f.file}${f.line ? ":" + f.line : ""} [${f.rule}] ${f.detail}`);
  console.error(`hygiene: ${findings.length} problem(s). Fix them, then commit again.`);
  process.exit(1);
}
console.log(`hygiene: ok (${mode})`);
