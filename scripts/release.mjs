// `npm run release` makes the files for a GitHub release, in release/:
//
//   riff.tar.gz   the source at HEAD, for the macOS and Linux installer (install.sh)
//   riff.zip      the same files, for the Windows installer (install.ps1)
//   SHA256SUMS    their SHA-256 checksums, as `shasum -a 256 -c` and `sha256sum -c` read them
//
// The installers download these by name from the latest release, check them against SHA256SUMS, and install and build
// Riff on the person's own computer. No file in the archives is built for one system, so the same two serve every
// platform. Before archiving, a clean production build proves the commit builds. Nothing is uploaded or published.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { buildForPackage } from "./package-build.mjs";

/** The installers download these names from the latest release, so they never carry a version. */
export const ARCHIVES = [
  { name: "riff.tar.gz", format: "tar.gz" },
  { name: "riff.zip", format: "zip" },
];
export const SUMS = "SHA256SUMS";

function git(args, cwd) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${(result.stderr || result.error?.message || "").trim()}`);
  return result.stdout;
}

/** One `<sha256>  <name>` line per file. */
export function sumsText(entries) {
  return entries.map(({ name, sha256 }) => `${sha256}  ${name}\n`).join("");
}

/** Tracked files that differ from HEAD. A release is made from HEAD, so they would be built and checked but not shipped. */
export function uncommittedChanges(root = process.cwd()) {
  return git(["status", "--porcelain", "--untracked-files=no"], root).trim();
}

/** Tracked symbolic links. A link in an archive can point outside the folder it is unpacked in, so a release has none. */
export function trackedLinks(root = process.cwd(), ref = "HEAD") {
  return git(["ls-tree", "-r", ref], root).split("\n").filter((line) => line.startsWith("120000 ")).map((line) => line.split("\t")[1]);
}

/** The commit an earlier release of this version is tagged on. Null when the number is free, or HEAD is that release. */
export function versionTaken(version, root = process.cwd()) {
  const tagged = spawnSync("git", ["rev-parse", "--verify", "--quiet", `refs/tags/v${version}^{commit}`], { cwd: root, encoding: "utf8" }).stdout.trim();
  return !tagged || tagged === git(["rev-parse", "HEAD"], root).trim() ? null : tagged.slice(0, 7);
}

/** Archives `ref` (never the working tree) under `riff/`, in each format, and writes SHA256SUMS beside them. */
export async function archiveRelease({ root = process.cwd(), out = join(root, "release"), ref = "HEAD" } = {}) {
  const links = trackedLinks(root, ref);
  if (links.length) throw new Error(`A release cannot hold symbolic links, and ${ref} has ${links.join(", ")}. Remove them from Git first.`);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const entries = [];
  for (const { name, format } of ARCHIVES) {
    const file = join(out, name);
    git(["archive", `--format=${format}`, "--prefix=riff/", "-o", file, ref], root);
    const bytes = await readFile(file);
    entries.push({ name, sha256: createHash("sha256").update(bytes).digest("hex"), size: (await stat(file)).size });
  }
  await writeFile(join(out, SUMS), sumsText(entries));
  return entries;
}

async function main() {
  const changes = uncommittedChanges();
  if (changes) {
    console.error("Problem: these files have changes that are not committed, and a release is made from HEAD:");
    console.error(changes);
    console.error("Fix: commit or set them aside, then run npm run release again.");
    process.exit(1);
  }
  const links = trackedLinks();
  if (links.length) {
    console.error(`Problem: a release cannot hold symbolic links, and HEAD has ${links.join(", ")}.`);
    console.error("Fix: remove them from Git, commit, then run npm run release again.");
    process.exit(1);
  }
  const { version } = JSON.parse(await readFile("package.json", "utf8"));
  const taken = versionTaken(version);
  if (taken) {
    console.error(`Problem: package.json says ${version}, and that version was released from ${taken}.`);
    console.error("Fix: set the next version (npm version <number> --no-git-tag-version), commit, then run npm run release again.");
    process.exit(1);
  }
  await buildForPackage();
  const out = join(process.cwd(), "release");
  const entries = await archiveRelease({ out });
  const commit = git(["rev-parse", "--short", "HEAD"]).trim();
  const mb = (size) => `${(size / 1024 / 1024).toFixed(1)} MB`;
  console.log(`Riff ${version}, commit ${commit}, in ${relative(process.cwd(), out)}/:`);
  for (const entry of entries) console.log(`  ${entry.name}  ${mb(entry.size)}  sha256 ${entry.sha256}`);
  console.log(`  ${SUMS}`);
  console.log("Attach all three to a GitHub release of this commit. The installers take the latest release.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
