// Renders assets/icon.svg to apps/desktop/build/icon.png (1024x1024) for electron-builder. The PNG is generated and
// git-ignored, so no binary lives in the repository.
//
//   node scripts/release/icon.mjs        (run by `pnpm --filter @voice-control/desktop icon`)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..", "..");
const desktop = path.join(root, "apps", "desktop");
// @resvg/resvg-js is a devDependency of apps/desktop only, so resolve it from there.
const { Resvg } = createRequire(path.join(desktop, "package.json"))("@resvg/resvg-js");

const svg = readFileSync(path.join(root, "assets", "icon.svg"));
const png = new Resvg(svg, { fitTo: { mode: "width", value: 1024 } }).render().asPng();

const out = path.join(desktop, "build", "icon.png");
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, png);
console.log(`Wrote ${path.relative(root, out)} (${png.length} bytes)`);
