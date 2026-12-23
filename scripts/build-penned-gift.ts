// Builds public/penned/gift.gif: the looping "gift" picture for the announcement of Penned (docs/product/PENNED.md, "Announcing it").
// A sealed envelope in the brand colours opens, the hedgehog mascot rises out of it and gold sparkles burst. It is the same picture for
// everyone and holds nothing about a member, because an image address in Slack is fetched by Slack's servers and must be public.
//
//   pnpm tsx scripts/build-penned-gift.ts
//
// Needs ffmpeg on the PATH (or at /opt/homebrew/bin/ffmpeg). The mascot is the committed photo public/penned/hedgie-face.jpg, only
// cropped to a circle and resized by the renderer: no mascot art is drawn or edited here. Frame 1 is the sealed envelope, which is
// what a member sees when Slack's "animate images" is off.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

const GIFT_FILE = "public/penned/gift.gif";
const W = 1000;
const H = 520;
const FPS = 15;
const FRAMES = 45;
const GOLD = "#ffd34d";
const CREAM = "#f4ece8";

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const easeOut = (x: number) => 1 - (1 - x) ** 3;
const easeInOut = (x: number) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);
/** Rises past the end and settles back. */
const easeBack = (x: number) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;

const star = (cx: number, cy: number, r: number, opacity = 1) =>
  r <= 0.5 ? "" : `<path transform="translate(${cx} ${cy}) scale(${r})" opacity="${opacity}" fill="${GOLD}" d="M0,-1 Q0.14,-0.14 1,0 Q0.14,0.14 0,1 Q-0.14,0.14 -1,0 Q-0.14,-0.14 0,-1Z"/>`;

const SPARKLES: { x: number; y: number; r: number; at: number }[] = [
  { x: 250, y: 190, r: 30, at: 0 },
  { x: 770, y: 170, r: 36, at: 0.4 },
  { x: 180, y: 360, r: 20, at: 0.7 },
  { x: 845, y: 345, r: 24, at: 0.2 },
  { x: 370, y: 110, r: 18, at: 0.55 },
  { x: 650, y: 120, r: 16, at: 0.1 },
  { x: 120, y: 120, r: 14, at: 0.3 },
  { x: 900, y: 110, r: 16, at: 0.8 },
];

function frameSvg(i: number, face: string): string {
  const t = i / FRAMES;
  // Phases: wiggle while sealed (0.10 to 0.28), the flap opens (0.30 to 0.50), the hedgehog rises (0.42 to 0.75), then it holds.
  const wiggle = t > 0.1 && t < 0.28 ? Math.sin((t - 0.1) * 80) * 2.2 * (1 - (t - 0.1) / 0.18) : 0;
  const open = easeInOut(clamp((t - 0.3) / 0.2));
  const rise = easeBack(clamp((t - 0.42) / 0.33));
  const burst = clamp((t - 0.45) / 0.5);

  const left = 320;
  const right = 680;
  const top = 285;
  const bottom = 485;
  const mid = (left + right) / 2;
  const flapApexY = top + 105 * Math.cos(Math.PI * open);
  const flapBackSide = open > 0.5;
  const headY = 400 - 175 * rise + Math.sin(t * Math.PI * 4) * (rise > 0.9 ? 3 : 0);

  const flap = `<polygon points="${left},${top} ${right},${top} ${mid},${flapApexY}" fill="${flapBackSide ? "#e7d5d0" : CREAM}" stroke="#c9a96a" stroke-width="3" stroke-linejoin="round"/>`;
  const seal = open < 0.5 ? `<circle cx="${mid}" cy="${flapApexY - 14 * (1 - open * 2)}" r="${26 * (1 - open * 2)}" fill="${GOLD}" stroke="#e0a822" stroke-width="4"/>` : "";
  const sealStar = open < 0.3 ? star(mid, flapApexY - 14, 12, 1 - open / 0.3).replace(GOLD, "#8b3e64") : "";

  const sparkles = SPARKLES.map((s) => {
    const twinkle = 0.55 + 0.45 * Math.sin((t * 6 + s.at * 5) * Math.PI);
    const grow = i === 0 ? 0.6 : 0.55 + 0.45 * Math.max(twinkle, burst);
    return star(s.x, s.y, s.r * grow, 0.65 + 0.35 * twinkle);
  }).join("");
  const confetti = Array.from({ length: 12 }, (_, k) => {
    const angle = -Math.PI * (0.1 + 0.8 * (k / 11));
    const dist = 160 + (k % 3) * 70;
    const e = easeOut(burst);
    const x = mid + Math.cos(angle) * dist * e * 1.5;
    const y = 300 + Math.sin(angle) * dist * e + 120 * burst * burst;
    return burst > 0 ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${4 + (k % 3) * 2}" fill="${k % 2 ? GOLD : "#ffe58a"}" opacity="${(1 - burst * 0.6).toFixed(2)}"/>` : "";
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3a1628"/><stop offset="0.55" stop-color="#613048"/><stop offset="1" stop-color="#8b3e64"/></linearGradient>
    <clipPath id="inbox"><rect width="${W}" height="${bottom - 6}"/></clipPath>
    <clipPath id="head"><circle cx="${mid}" cy="${headY}" r="105"/></clipPath>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <text x="${W / 2}" y="82" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="44" fill="#ffffff">Your year is ready</text>
  ${sparkles}
  ${confetti}
  <g transform="rotate(${wiggle.toFixed(2)} ${mid} ${bottom})">
    <ellipse cx="${mid}" cy="${bottom + 12}" rx="210" ry="14" fill="#000" opacity="0.25"/>
    <rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" rx="10" fill="#d9c3bd"/>
    ${flapBackSide ? flap : ""}
    ${
      rise > 0
        ? `<g clip-path="url(#inbox)"><image href="data:image/jpeg;base64,${face}" x="${mid - 105}" y="${headY - 105}" width="210" height="210" clip-path="url(#head)"/>
    <circle cx="${mid}" cy="${headY}" r="105" fill="none" stroke="${GOLD}" stroke-width="5"/></g>`
        : ""
    }
    <rect x="${left}" y="${top + 30}" width="${right - left}" height="${bottom - top - 30}" rx="10" fill="${CREAM}"/>
    <polygon points="${left},${top + 30} ${mid},${top + 125} ${left},${bottom}" fill="#e9dbd6"/>
    <polygon points="${right},${top + 30} ${mid},${top + 125} ${right},${bottom}" fill="#e9dbd6"/>
    <polygon points="${left},${bottom} ${mid},${top + 125} ${right},${bottom}" fill="#efe3df"/>
    <rect x="${mid - 22}" y="${top + 30}" width="44" height="${bottom - top - 30}" fill="#8b3e64" opacity="0.9"/>
    <rect x="${left}" y="${top + 150}" width="${right - left}" height="30" fill="#8b3e64" opacity="0.9"/>
    ${flapBackSide ? "" : flap}
    ${seal}${sealStar}
  </g>
</svg>`;
}

async function main() {
  const dir = mkdtempSync(path.join(tmpdir(), "penned-gift-"));
  try {
    const face = readFileSync("public/penned/hedgie-face.jpg").toString("base64");
    for (let i = 0; i < FRAMES; i++) {
      await sharp(Buffer.from(frameSvg(i, face))).png().toFile(path.join(dir, `f${String(i).padStart(3, "0")}.png`));
    }
    const palette = path.join(dir, "palette.png");
    const input = ["-framerate", String(FPS), "-i", path.join(dir, "f%03d.png")];
    const ffmpeg = process.env.FFMPEG ?? "ffmpeg";
    execFileSync(ffmpeg, ["-y", ...input, "-vf", "palettegen=max_colors=128:stats_mode=full", palette], { stdio: "ignore" });
    execFileSync(ffmpeg, ["-y", ...input, "-i", palette, "-lavfi", "paletteuse=dither=bayer:bayer_scale=4", "-loop", "0", GIFT_FILE], { stdio: "ignore" });
    console.log(`wrote ${GIFT_FILE}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

void main();
