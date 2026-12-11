// Renders the installable-app icons in public/icons/ from public/qmanager-mark.svg.
// Run: bun run scripts-dev/render-app-icons.ts  (re-run when the mark or the dark --background token changes)
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "public", "icons");
// Dark-theme --background, oklch(0.12 0.008 258), as sRGB hex; manifest.ts uses the same value.
const BG = "#040608";
const mark = readFileSync(join(ROOT, "public", "qmanager-mark.svg"));

// scale = mark width as a share of the tile; maskable keeps the mark inside the 80% safe circle.
const ICONS = [
  { file: "icon-192.png", size: 192, scale: 0.7 },
  { file: "icon-512.png", size: 512, scale: 0.7 },
  { file: "icon-maskable-512.png", size: 512, scale: 0.56 },
  { file: "apple-touch-icon.png", size: 180, scale: 0.64 },
];

mkdirSync(OUT, { recursive: true });
for (const { file, size, scale } of ICONS) {
  const inner = Math.round(size * scale);
  const glyph = await sharp(mark, { density: Math.ceil((72 * inner) / 48) * 2 })
    .resize(inner, inner)
    .png()
    .toBuffer();
  const offset = Math.round((size - inner) / 2);
  await sharp({ create: { width: size, height: size, channels: 4, background: BG } })
    .composite([{ input: glyph, left: offset, top: offset }])
    .png({ compressionLevel: 9 })
    .toFile(join(OUT, file));
  console.log(`${file} ${size}x${size}`);
}
