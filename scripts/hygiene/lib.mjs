// Pure checks used by scripts/hygiene/run.mjs. Each returns a list of findings: { file, line, rule, detail }.

/** Paths that must never be tracked. */
export const FORBIDDEN_PATHS = [
  // Secrets, local data and private notes.
  /^\.env(\..*)?$/, /(^|\/)\.env(\..*)?$/, /^data\//, /^\.internal\//, /^refs\//, /^\.artifacts\//,
  /\.(db|db-wal|db-shm|sqlite|sqlite3|pem|key|p12|pfx)$/i, /(^|\/)id_(rsa|ed25519|ecdsa)(\.pub)?$/,
  // Agent rules, prompts and editor state.
  // The root AGENTS.md and CLAUDE.md are the public agent guide; a nested CLAUDE.md stays out.
  /^\.cursor\//, /(^|\/)PROMPT\.md$/i, /\.mdc$/, /(^|\/)\.cursorrules$/, /(^|\/)\.cursorignore$/,
  /.\/CLAUDE\.md$/i, /(^|\/)GEMINI\.md$/i, /^\.claude\//, /(^|\/)\.windsurfrules$/, /^\.aider/,
  // CI: checks run locally through npm scripts and git hooks only.
  /^riff-fix-report\\.md$/,
  /^\.github\/workflows\//, /^\.gitlab-ci\.ya?ml$/, /^\.circleci\//, /^\.buildkite\//, /^\.travis\.ya?ml$/,
  /^azure-pipelines\.ya?ml$/, /^bitbucket-pipelines\.ya?ml$/, /(^|\/)Jenkinsfile$/, /^\.drone\.ya?ml$/,
];
const ALLOWED_ENV = /(^|\/)\.env\.example$/;

/** File names that must never exist in the tree. */
const FORBIDDEN_NAMES = ["road" + "map", "plans", "edi" + "tions", "pric" + "ing", "business"];

export function checkPaths(files) {
  const out = [];
  for (const f of files) {
    if (!ALLOWED_ENV.test(f) && FORBIDDEN_PATHS.some((r) => r.test(f))) out.push({ file: f, line: 0, rule: "private-path", detail: "private file is tracked" });
    const base = f.split("/").pop().toLowerCase();
    if (FORBIDDEN_NAMES.some((n) => base.includes(n))) out.push({ file: f, line: 0, rule: "forbidden-name", detail: "file name not allowed" });
  }
  return out;
}

/** Tracked files stay small: generated media belongs in the data folder. */
const SIZE_LIMIT = 1_000_000;
const SIZE_EXCEPTIONS = [[/^packages\/local\/src\/face-track\/fixtures\/models\/face_landmarker\.task$/, 4_000_000]];

export function checkSize(file, bytes) {
  const limit = SIZE_EXCEPTIONS.find(([r]) => r.test(file))?.[1] ?? SIZE_LIMIT;
  return bytes > limit ? [{ file, line: 0, rule: "large-file", detail: `${bytes} bytes (limit ${limit})` }] : [];
}

const SECRET_PATTERNS = [
  ["legacy-or-key", /sk-or-v1-[0-9a-f]{20,}/],
  ["replicate-token", /\br8_[A-Za-z0-9]{20,}\b/],
  ["google-api-key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["stripe-live-key", /\b(sk|rk)_live_[0-9A-Za-z]{16,}/],
  ["openai-style-key", /\bsk-[A-Za-z0-9_-]{32,}/],
  ["aws-access-key", /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["github-token", /\b(ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}/],
  ["slack-token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["private-key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["generic-secret", /\b(api[_-]?key|secret|token|password)\b\s*[:=]\s*["'][A-Za-z0-9/+_=-]{16,}["']/i],
];

export function checkSecrets(file, text) {
  const seen = new Set();
  // One finding per line is enough; overlapping patterns would double-count.
  return scanLines(file, text, SECRET_PATTERNS.map(([n, r]) => ["secret:" + n, r])).filter((f) => !seen.has(f.line) && seen.add(f.line));
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Banned terms: whole-word, case-insensitive. A line starting with "!" is an allowed exact phrase (case-sensitive),
 * masked out before matching, so one wire-format token can appear in code while the word stays banned in prose.
 */
export function termRegexes(lines) {
  const entries = lines.map((t) => t.trim()).filter((t) => t && !t.startsWith("#"));
  const allow = entries.filter((t) => t.startsWith("!")).map((t) => t.slice(1)).filter(Boolean);
  const regexes = entries.filter((t) => !t.startsWith("!"))
    .map((t) => ["banned-term", new RegExp(`(^|[^a-z0-9])${escapeRe(t).replace(/\s+/g, "[\\s_-]+")}([^a-z0-9]|$)`, "i"), t]);
  regexes.allow = allow.length ? new RegExp(allow.sort((a, b) => b.length - a.length).map(escapeRe).join("|"), "g") : null;
  return regexes;
}

export function checkTerms(file, text, regexes) {
  const out = [];
  const mask = (s) => (regexes.allow ? s.replace(regexes.allow, " ") : s);
  text.split("\n").forEach((l, i) => { const m = mask(l); for (const [rule, r, t] of regexes) if (r.test(m)) out.push({ file, line: i + 1, rule, detail: t }); });
  for (const [rule, r, t] of regexes) if (r.test(mask(file))) out.push({ file, line: 0, rule: rule + "-in-name", detail: t });
  return out;
}

/** Third-party texts kept word for word (license and code of conduct): only path, size and secret checks apply. */
export const VERBATIM_TEXTS = [/^CODE_OF_CONDUCT\.md$/, /(^|\/)LICENSE(\.md|\.txt)?$/];

/** Shipped files hold no placeholder markers: unbuilt work does not appear in the repo. Words are split so this file does not flag itself. */
const PLACEHOLDER = new RegExp("\\b(" + ["TO" + "DO", "FIX" + "ME", "XX" + "X", "HA" + "CK"].join("|") + ")\\b|\\bnot " + "yet\\b", "i");

export function checkPlaceholders(file, text) {
  return scanLines(file, text, [["placeholder", PLACEHOLDER]]);
}

/**
 * Development notes stay out of shipped code: comments and test names say what the code does, not which audit finding, test
 * run, job or day led to it. Letters are split so this file does not flag itself. A date is allowed only as a citation of a
 * public page, right after "fetched" or "read". Generated snapshots and test fixtures hold data taken from public pages, so
 * this check skips them.
 */
export const NOTES_EXEMPT = [/(^|\/)schema-snapshot\.json$/, /(^|\/)page-rates\.ts$/, /(^|\/)fixtures\//];
const MONTHS = "(?:January|February|March|April|May|June|July|August|September|October|November|December)";
const NOTE_PATTERNS = [
  ["note:finding-id", new RegExp("\\b" + "F" + "(?:1[3-9]|[2-9]\\d|\\d{3})(?:\\.\\d+)?\\b")],
  ["note:run-label", new RegExp("\\b(?:" + "W" + "\\d{1,2}|" + "B" + "1)\\b|\\((?:[ADJS])\\d\\)")],
  ["note:live-id", new RegExp("\\b" + "job" + "_0[0-9A-Z]{20,}\\b|\\bLive (?:Fal|Replicate) [0-9a-f]{8}-[0-9a-f-]{27}\\b")],
  ["note:private-doc", new RegExp("\\." + "internal/[\\w.-]+\\.md\\b")],
  ["note:evidence", new RegExp("\\." + "artifacts/\\d{8}")],
];
const NOTE_DATE = new RegExp(`(?<!(?:fetched|read),? (?:on )?(?:\\d{1,2} )?)\\b(?:\\d{1,2} ${MONTHS} 20\\d{2}|${MONTHS} 20\\d{2}|\\d{1,2} ${MONTHS}\\b)`);

export function checkNotes(file, text) {
  return scanLines(file, text, [...NOTE_PATTERNS, ["note:run-date", NOTE_DATE]]);
}

/** The licensor's name from the license's `Required Notice:` line, which the license itself makes public. */
export function licensorName(licenseText) {
  return /^Required Notice: Copyright (.+?) \(/m.exec(licenseText ?? "")?.[1] ?? "";
}

/** The licensor's website host from the same notice line, whose addresses (hello@<host>) are public contact addresses. */
export function licensorHost(licenseText) {
  const url = /^Required Notice: Copyright .+? \((https?:\/\/[^)\s]+)\)/m.exec(licenseText ?? "")?.[1];
  try { return url ? new URL(url).host : ""; } catch { return ""; }
}

// Screen code uses the button tiers and the type scale: no underlined button links, no text under the 11 px label size.
const UI_RETIRED = /\bharness-link\b|\btext-\[(?:[0-9]|10)px\]/;
/** Flags retired UI classes in the web app's screens. */
export function checkUiClasses(file, text) {
  if (!/^apps\/web\/src\/.*\.tsx$/.test(file)) return [];
  return scanLines(file, text, [["ui-retired-class", UI_RETIRED]]);
}

// What people read never doubts Riff or a model it offers: describe what a thing does and how to get the best from it.
const PUT_DOWN = /\b(untested|unproven|not (yet )?(been )?(tested|proven)|experimental)\b/i;
const PRODUCT_COPY = /^(apps\/web\/src\/.*\.(ts|tsx)|packages\/(core|local)\/src\/.*\.(ts|tsx)|README\.md|docs\/.*\.md)$/;
const NOT_COPY = /\.test\.|\/fixtures\/|schema-snapshot|\.d\.ts$/;

/** Product copy (app and core strings, the README and docs) with a word that puts Riff down. Comments are skipped. */
export function checkProductCopy(file, text) {
  if (!PRODUCT_COPY.test(file) || NOT_COPY.test(file)) return [];
  const code = /\.(ts|tsx)$/.test(file);
  return scanLines(file, text.split("\n").map((line) => (code && /^\s*(\/\/|\*|\/\*)/.test(line) ? "" : line)).join("\n"), [["product-put-down", PUT_DOWN]]);
}

const TYPES = "feat|fix|refactor|perf|test|docs|build|ci|chore|style|revert";
const SUBJECT = new RegExp(`^(${TYPES})(\\([a-z0-9][a-z0-9-]*\\))?!?: \\S.*$`);
// Commit messages never credit an agent, model or tool.
const TOOL_MENTION = /\b(cursor\s*(agent|ai|ide)|made with cursor|claude|chatgpt|copilot|codex|gemini cli|gpt-?\d|ai[- ]generated|generated (with|by))\b/i;
const TRAILER = /^(co-authored-by|signed-off-by|generated-by|made-with|assisted-by|[a-z]+-by):/im;

/** Conventional Commits subject (72 chars max, no trailing period), optional body, no trailers or tool credits. */
export function checkCommitMessage(msg) {
  const out = [];
  const text = msg.split("\n").filter((l) => !l.startsWith("#")).join("\n").trim();
  const subject = text.split("\n")[0] ?? "";
  const auto = /^(Merge |Revert ")/.test(subject);
  if (!auto && !SUBJECT.test(subject)) out.push({ file: "commit message", line: 1, rule: "subject-format", detail: "use <type>(<scope>): <summary>, e.g. fix(core): keep shot order dense" });
  if (subject.length > 72) out.push({ file: "commit message", line: 1, rule: "subject-length", detail: `${subject.length} chars (max 72)` });
  if (/\.$/.test(subject)) out.push({ file: "commit message", line: 1, rule: "subject-period", detail: "drop the trailing period" });
  if (TRAILER.test(text)) out.push({ file: "commit message", line: 0, rule: "trailer", detail: "remove trailers" });
  if (TOOL_MENTION.test(text)) out.push({ file: "commit message", line: 0, rule: "tool-mention", detail: "do not name agents, models or tools" });
  return out;
}

/** Local identifiers: absolute home paths, emails, plus any extra names given (user, host). */
export function identityPatterns(extra = []) {
  const p = [
    ["local-path", /(^|[\s"'`(=])(\/home\/[A-Za-z0-9._-]+|\/Users\/[A-Za-z0-9._-]+|[A-Z]:\\Users\\|\/workspace\/|\/cursor\/stores\/|\/private\/var\/folders\/|\/var\/folders\/)/],
    // "@2x" asset names (logo@2x.webp) are retina variants, not addresses.
    ["email", /[A-Za-z0-9._%+-]+@(?!\d+x\.)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
  ];
  for (const e of extra) if (e && e.length >= 3) p.push(["identifier", new RegExp(`\\b${e.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i")]);
  return p;
}

export function checkIdentity(file, text, patterns) {
  return scanLines(file, text, patterns);
}

/**
 * The repository's own address, its owner's handle (as `.github/CODEOWNERS` names it) and the licensor's full name are
 * public by design, so the identity check reads them as neutral words. Anything else that names the owner is still flagged.
 */
export function withoutPublicIdentity(text, repositoryUrl, licensor = "", publicHost = "") {
  const owner = new URL(repositoryUrl).pathname.split("/").filter(Boolean)[0] ?? "";
  let neutral = text.replaceAll(repositoryUrl, "https://github.com/repository");
  // The licensor's full name, as the license states it, is public in the license and the contributor agreement.
  if (licensor) neutral = neutral.replaceAll(licensor, "the licensor");
  // Contact addresses at the licensor's own website (for example hello@ that host) are public by design.
  if (publicHost) neutral = neutral.replace(new RegExp(`[A-Za-z0-9._%+-]+@${publicHost.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), "contact address");
  return owner ? neutral.replace(new RegExp(`@${owner.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9-])`, "g"), "@repository-owner") : neutral;
}

const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
const DATE = `(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\/\\d{1,2}\\/\\d{2,4}|${MONTH}\\s+\\d{1,2}(,?\\s+\\d{4})?|\\d{1,2}\\s+${MONTH}(\\s+\\d{4})?)`;
const ORIGIN_PATTERNS = [
  ["origin:name-date-from", new RegExp(`[A-Z][a-z]+,\\s*${DATE},?\\s+from\\b`, "i")],
  ["origin:from-on-date", new RegExp(`\\bfrom\\s+\\S+(\\s+\\S+)?\\s+on\\s+${DATE}`, "i")],
  ["origin:copied", new RegExp("\\bcop" + "ied\\s+from\\b", "i")],
  ["origin:seen-in", new RegExp("\\bas\\s+se" + "en\\s+(in|on)\\b", "i")],
  ["origin:same-as", new RegExp("\\bsa" + "me\\s+as\\s+[A-Z][A-Za-z0-9]+", "")],
  ["origin:inspired", new RegExp("\\binsp" + "ired\\s+by\\b", "i")],
  ["origin:borrowed", new RegExp("\\bborr" + "owed\\s+from\\b", "i")],
];

export function checkOrigin(file, text) {
  return scanLines(file, text, ORIGIN_PATTERNS);
}

function scanLines(file, text, patterns) {
  const out = [];
  text.split("\n").forEach((l, i) => { for (const [rule, r] of patterns) if (r.test(l)) out.push({ file, line: i + 1, rule, detail: l.trim().slice(0, 80) }); });
  return out;
}
