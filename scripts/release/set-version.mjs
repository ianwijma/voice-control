// Sets the version in the root package.json and in apps/desktop/package.json (no install, no network needed).
//
//   node scripts/release/set-version.mjs <version> [repo-root]
//
// Only the top-level "version" value is replaced, so the formatting of both files stays as it is. Fails when the two
// versions differ before the bump.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packageVersion, parse } from "../next-version.mjs";

export const FILES = ["package.json", path.join("apps", "desktop", "package.json")];

// The top-level "version" member: two-space indent, as in both files.
const TOP_LEVEL_VERSION = /^(  "version"\s*:\s*)"[^"]*"/m;

/** @returns {string} the package.json text with `version` set */
export function replaceVersion(text, version) {
  let n = 0;
  const out = text.replace(TOP_LEVEL_VERSION, (_, head) => (n++, `${head}"${version}"`));
  if (n !== 1) throw new Error('Could not find the top-level "version" in a package.json.');
  return out;
}

/**
 * @param {string} version the new version
 * @param {string[]} texts the package.json texts (root first, then apps/desktop)
 * @returns {string[]} the new texts, same order
 */
export function setVersion(version, texts) {
  if (!parse(version)) throw new Error(`"${version}" is not a valid semver version.`);
  const versions = texts.map(packageVersion);
  if (new Set(versions).size !== 1) {
    throw new Error(`The package.json versions differ (${FILES.map((f, i) => `${f}: ${versions[i]}`).join(", ")}). Make them equal first.`);
  }
  return texts.map((text) => replaceVersion(text, version));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [version = "", root = path.resolve(import.meta.dirname, "..", "..")] = process.argv.slice(2);
    const paths = FILES.map((f) => path.join(root, f));
    const out = setVersion(version, paths.map((p) => readFileSync(p, "utf8")));
    paths.forEach((p, i) => writeFileSync(p, out[i]));
    console.log(`Set the version to ${version}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
