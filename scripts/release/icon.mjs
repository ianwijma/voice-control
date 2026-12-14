// Renders assets/icon.svg to apps/desktop/build/icon.png (1024x1024) and apps/desktop/build/icons/<size>.png for
// electron-builder. The PNGs are generated and git-ignored, so no binary lives in the repository.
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
const render = (size) => new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
const write = (out, png) => {
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, png);
  console.log(`Wrote ${path.relative(root, out)} (${png.length} bytes)`);
};

// macOS: one large PNG, electron-builder turns it into the .icns.
write(path.join(desktop, "build", "icon.png"), render(1024));

// Linux: one PNG per size of the hicolor icon theme (electron-builder.yml `linux.icon`). electron-builder installs each
// file as /usr/share/icons/hicolor/<size>/apps/voice-control.png and does not resize. A lone 1024x1024 file lands in a
// directory the theme does not list, so the desktop shows no icon for the app.
const LINUX_ICON_SIZES = [16, 24, 32, 48, 64, 128, 256, 512];
for (const size of LINUX_ICON_SIZES) write(path.join(desktop, "build", "icons", `${size}x${size}.png`), render(size));
