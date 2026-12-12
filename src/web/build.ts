// Builds the web client into one static folder: `wisp web` serves it, and so can a relay.
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { DEFAULTS } from "../tui/defaults.ts";

export const WEB_OUT = join(import.meta.dir, "..", "..", "dist", "web");

const colors = DEFAULTS.theme.colors as Record<string, string>;

/** The terminal's palette as CSS variables, and a class per role for spans styled by role. */
export function paletteCss(): string {
  const vars = Object.entries(colors).map(([k, v]) => `--${k}:${v};`).join("");
  const roles = Object.keys(colors).map((k) => `.c-${k}{color:var(--${k})}`).join("\n");
  return `:root{${vars}}\n${roles}\n`;
}

/** Inside a circle of the accent, a darker one cut off-centre: a wisp. In unit coordinates. */
function inside(x: number, y: number): "bg" | "accent" | "accent2" {
  const d = (cx: number, cy: number) => Math.hypot(x - cx, y - cy);
  if (d(0.5, 0.54) < 0.3 && d(0.62, 0.42) >= 0.2) return "accent";
  if (d(0.62, 0.42) < 0.08) return "accent2";
  return "bg";
}

export function iconSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${colors.bg}"/><mask id="m"><rect width="100" height="100" fill="#fff"/><circle cx="62" cy="42" r="20" fill="#000"/></mask><circle cx="50" cy="54" r="30" fill="${colors.accent}" mask="url(#m)"/><circle cx="62" cy="42" r="8" fill="${colors.accent2}"/></svg>\n`;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** The icon as a PNG of `size` pixels, 2×2 samples a pixel for smooth edges. */
export function iconPng(size: number): Uint8Array {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const raw = new Uint8Array(size * (size * 3 + 1));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      for (const [dx, dy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const) rgb(colors[inside((x + dx) / size, (y + dy) / size)]!).forEach((v, i) => (sum[i]! += v));
      raw.set(sum.map((v) => Math.round(v / 4)), y * (size * 3 + 1) + 1 + x * 3);
    }
  const head = new Uint8Array(13);
  new DataView(head.buffer).setUint32(0, size);
  new DataView(head.buffer).setUint32(4, size);
  head.set([8, 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", new Uint8Array())];
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) png.set(p, (at += p.length) - p.length);
  return png;
}

export function manifest(): string {
  const icon = (size: number, purpose: string) => ({ src: `icon-${size}.png`, sizes: `${size}x${size}`, type: "image/png", purpose });
  return JSON.stringify(
    { name: "wisp", short_name: "wisp", start_url: "./", scope: "./", display: "standalone", background_color: colors.bg, theme_color: colors.bg, icons: [icon(192, "any"), icon(512, "any"), icon(512, "maskable")] },
    null,
    2,
  );
}

/** Builds into `out`, emptied first. Returns the files and their sizes in bytes. */
export async function buildWeb(out = WEB_OUT, minify = true): Promise<Record<string, number>> {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const built = await Bun.build({ entrypoints: [join(import.meta.dir, "main.ts")], target: "browser", minify, naming: "app.js", outdir: out });
  if (!built.success) throw new Error(built.logs.map(String).join("\n"));
  const worker = await Bun.build({ entrypoints: [join(import.meta.dir, "sw.ts")], target: "browser", minify, naming: "sw.js", outdir: out });
  if (!worker.success) throw new Error(worker.logs.map(String).join("\n"));
  copyFileSync(join(import.meta.dir, "index.html"), join(out, "index.html"));
  writeFileSync(join(out, "app.css"), paletteCss() + readFileSync(join(import.meta.dir, "style.css"), "utf8"));
  writeFileSync(join(out, "manifest.webmanifest"), manifest());
  writeFileSync(join(out, "icon.svg"), iconSvg());
  for (const size of [180, 192, 512]) writeFileSync(join(out, `icon-${size}.png`), iconPng(size));
  const files = ["index.html", "app.js", "sw.js", "app.css", "manifest.webmanifest", "icon.svg", "icon-180.png", "icon-192.png", "icon-512.png"];
  return Object.fromEntries(files.map((f) => [f, statSync(join(out, f)).size]));
}

if (import.meta.main) {
  const sizes = await buildWeb(process.argv[2] ?? WEB_OUT);
  for (const [file, size] of Object.entries(sizes)) console.log(`${file.padEnd(22)}${(size / 1024).toFixed(1)} KB`);
}
