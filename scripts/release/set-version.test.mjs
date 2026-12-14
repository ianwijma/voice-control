// Run: node --test scripts/release/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { replaceVersion, setVersion } from "./set-version.mjs";

const ROOT = `{\n  "name": "voice-control",\n  "version": "0.0.0",\n  "private": true,\n  "scripts": {\n    "test": "x"\n  }\n}\n`;
const DESKTOP = `{\n  "name": "@voice-control/desktop",\n  "version": "0.0.0",\n  "dependencies": {\n    "version": "1.0.0",\n    "sherpa": { "version": "9.9.9" }\n  }\n}\n`;

test("set-version changes only the top-level version of both files", () => {
  const [root, desktop] = setVersion("0.1.0", [ROOT, DESKTOP]);
  assert.equal(root, ROOT.replace('"version": "0.0.0"', '"version": "0.1.0"'));
  assert.equal(desktop, DESKTOP.replace('"version": "0.0.0"', '"version": "0.1.0"'));
  assert.ok(root.endsWith("}\n") && desktop.endsWith("}\n"), "trailing newline kept");
  assert.match(desktop, /"version": "1.0.0"/);
  assert.match(desktop, /"version": "9.9.9"/);
});

test("prerelease versions are accepted, anything else is refused", () => {
  assert.match(setVersion("0.1.0-rc.0", [ROOT, DESKTOP])[0], /"version": "0.1.0-rc.0"/);
  assert.throws(() => setVersion("nope", [ROOT, DESKTOP]), /not a valid semver/);
  assert.throws(() => setVersion("1.0", [ROOT, DESKTOP]), /not a valid semver/);
});

test("it fails when the two versions differ", () => {
  assert.throws(() => setVersion("0.1.0", [ROOT, DESKTOP.replace('"0.0.0"', '"0.0.1"')]), /versions differ/);
});

test("it fails when a package.json has no top-level version", () => {
  assert.throws(() => replaceVersion('{\n  "name": "x"\n}\n', "1.0.0"), /top-level "version"/);
});

test("the command line writes both files, and writes nothing on an error", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "vc-sv-"));
  mkdirSync(path.join(dir, "apps", "desktop"), { recursive: true });
  const files = [path.join(dir, "package.json"), path.join(dir, "apps", "desktop", "package.json")];
  writeFileSync(files[0], ROOT);
  writeFileSync(files[1], DESKTOP);
  const script = path.join(import.meta.dirname, "set-version.mjs");
  assert.throws(() => execFileSync("node", [script, "nope", dir], { stdio: "pipe" }));
  assert.equal(readFileSync(files[0], "utf8"), ROOT);
  execFileSync("node", [script, "0.1.0", dir], { stdio: "pipe" });
  assert.equal(readFileSync(files[0], "utf8"), ROOT.replace("0.0.0", "0.1.0"));
  assert.equal(readFileSync(files[1], "utf8"), DESKTOP.replace('"version": "0.0.0"', '"version": "0.1.0"'));
});
