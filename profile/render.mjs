// Draws every profile card in light and dark mode into profile/cards/ and writes README.md.
// Cards are pure SVG + CSS keyframes. Fonts are subset per card and embedded as base64.
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as icons from 'simple-icons';
import subsetFont from 'subset-font';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));
const cardsDir = path.join(here, 'cards');
const dataPath = path.join(here, 'data', 'github.json');
const readmePath = path.join(here, '..', 'README.md');

const fontRegular = await readFile(path.join(here, 'fonts', 'JetBrainsMono-Regular.ttf'));
const fontBold = await readFile(path.join(here, 'fonts', 'JetBrainsMono-Bold.ttf'));

// ---------------------------------------------------------------- helpers

const r = (n) => Math.round(n * 100) / 100;
const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

function hashHex(str) {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = ((h2 << 5) + h2 + c) >>> 0;
  }
  return ((h1 ^ h2) >>> 0).toString(16).padStart(8, '0').slice(0, 7);
}

function rngFrom(seedStr) {
  let a = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) a = Math.imul(a ^ seedStr.charCodeAt(i), 16777619) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

function wrapText(text, maxChars, maxLines) {
  const words = text.split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur.length) cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].replace(/\s+\S*$/, '') + '...';
    return kept;
  }
  return lines;
}

// ---------------------------------------------------------------- font subsetting

const fontCache = new Map();
async function fontFaceCss(chars) {
  const text = [...chars].sort().join('') + ' ';
  if (fontCache.has(text)) return fontCache.get(text);
  const opts = { targetFormat: 'truetype' };
  const [reg, bold] = await Promise.all([subsetFont(fontRegular, text, opts), subsetFont(fontBold, text, opts)]);
  const css =
    `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:400;src:url(data:font/ttf;base64,${reg.toString('base64')}) format('truetype')}` +
    `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:700;src:url(data:font/ttf;base64,${bold.toString('base64')}) format('truetype')}` +
    `text{font-family:'JetBrains Mono',ui-monospace,'Courier New',monospace;white-space:pre}`;
  fontCache.set(text, css);
  return css;
}

// ---------------------------------------------------------------- card builder

class Card {
  constructor(w, h, mode, radius = 26) {
    this.w = w;
    this.h = h;
    this.mode = mode;
    this.c = config.colors[mode];
    this.radius = radius;
    this.body = [];
    this.defs = [];
    this.css = [];
    this.chars = new Set([' ']);
  }
  add(s) {
    this.body.push(s);
  }
  track(s) {
    for (const ch of String(s)) this.chars.add(ch);
  }
  text(x, y, str, { size = 16, weight = 400, fill, anchor = 'start', cls = '', style = '', ls = 0, opacity = 1, raw = false } = {}) {
    this.track(str);
    const attrs = [
      `x="${r(x)}"`,
      `y="${r(y)}"`,
      `font-size="${size}"`,
      weight !== 400 ? `font-weight="${weight}"` : '',
      `fill="${fill || this.c.text}"`,
      anchor !== 'start' ? `text-anchor="${anchor}"` : '',
      ls ? `letter-spacing="${ls}"` : '',
      cls ? `class="${cls}"` : '',
      style ? `style="${style}"` : '',
      opacity !== 1 ? `opacity="${opacity}"` : '',
    ].filter(Boolean);
    const inner = raw ? str : esc(str);
    return `<text ${attrs.join(' ')}>${inner}</text>`;
  }
  frame() {
    return `<rect x="1" y="1" width="${this.w - 2}" height="${this.h - 2}" rx="${this.radius}" fill="${this.c.bg}" stroke="${this.c.border}" stroke-width="2"/>`;
  }
  async finish(label) {
    const fontCss = await fontFaceCss(this.chars);
    const style = `${fontCss}${this.css.join('\n')}`;
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-label="${esc(label)}">` +
      `<defs><style><![CDATA[${style}]]></style>${this.defs.join('')}</defs>` +
      this.frame() +
      this.body.join('') +
      `</svg>`
    );
  }
}

function motion(T, extra = '') {
  return (
    `@media (prefers-reduced-motion: no-preference){` +
    `.pop,.flip,.drop,.hot,.nl,.bfill{transform-box:fill-box;transform-origin:center}` +
    `@keyframes pop{0%{opacity:0;transform:scale(.2)}4%{opacity:1;transform:scale(1.14)}6%{opacity:1;transform:scale(1)}76%{opacity:1;transform:scale(1)}80%{opacity:0;transform:scale(.2)}100%{opacity:0;transform:scale(.2)}}` +
    `@keyframes rise{0%{opacity:0;transform:translateY(10px)}5%{opacity:1;transform:translateY(0)}76%{opacity:1;transform:translateY(0)}80%{opacity:0;transform:translateY(-6px)}100%{opacity:0;transform:translateY(-6px)}}` +
    `@keyframes drop{0%{opacity:0;transform:translateY(-46px)}4%{opacity:1;transform:translateY(5px)}6%{opacity:1;transform:translateY(0)}76%{opacity:1;transform:translateY(0)}80%{opacity:0;transform:translateY(-30px)}100%{opacity:0;transform:translateY(-30px)}}` +
    `@keyframes flip{0%{opacity:0;transform:scaleX(.05) scaleY(.7)}5%{opacity:1;transform:scaleX(1.1) scaleY(1.04)}7%{opacity:1;transform:scaleX(1) scaleY(1)}76%{opacity:1;transform:scaleX(1) scaleY(1)}80%{opacity:0;transform:scaleX(.05) scaleY(.7)}100%{opacity:0;transform:scaleX(.05) scaleY(.7)}}` +
    `.pop{animation:pop ${T}s linear both}.rise{animation:rise ${T}s linear both}.drop{animation:drop ${T}s linear both}.flip{animation:flip ${T}s linear both}` +
    extra +
    `}`
  );
}

function sampleLabel(card, x, y) {
  card.add(card.text(x, y, 'SAMPLE DATA', { size: 11, weight: 700, fill: card.c.accent, anchor: 'end', ls: 1.5 }));
}

function logo(iconSpec, cx, cy, size, colors) {
  // simple-icons path or a simple line icon fallback
  const key = iconSpec && !iconSpec.startsWith('line:') ? iconSpec : null;
  const icon = key ? icons[key] : null;
  if (icon) {
    const s = size / 24;
    return `<path d="${icon.path}" fill="${colors.text}" transform="translate(${r(cx - size / 2)} ${r(cy - size / 2)}) scale(${r(s)})"/>`;
  }
  const marks = { 'line:in': 'in', 'line:java': 'J', 'line:asm': '86', 'line:ps': '>_', 'line:xgb': 'XG' };
  let mark = marks[iconSpec];
  if (!mark) {
    const words = (iconSpec || '').replace(/^line:/, '').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
    mark = words.slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
  }
  const half = size / 2;
  return (
    `<rect x="${r(cx - half)}" y="${r(cy - half)}" width="${size}" height="${size}" rx="7" fill="none" stroke="${colors.accent}" stroke-width="2.4"/>` +
    `<text x="${r(cx)}" y="${r(cy + size * 0.14)}" font-size="${r(size * 0.4)}" font-weight="700" fill="${colors.accent}" text-anchor="middle">${esc(mark)}</text>`
  );
}

// 5x7 pixel font for the header name
const PIXEL = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#.###', '#...#', '#...#', '.####'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'],
  J: ['..###', '....#', '....#', '....#', '....#', '#...#', '.###.'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#.#.#', '#..##', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '#.#.#', '.#.#.'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
};

// ---------------------------------------------------------------- photo grid (header)

async function photoGrid() {
  const N = 40;
  const src = path.join(here, config.photo);
  const meta = await sharp(src).metadata();
  let crop = config.photoCrop;
  if (!crop) {
    const s = Math.min(meta.width, meta.height);
    crop = { left: Math.floor((meta.width - s) / 2), top: Math.floor((meta.height - s) / 2), width: s, height: s };
  }
  const { data } = await sharp(src).extract(crop).resize(N, N, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const n = N * N;
  const px = (i) => [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
  const bgLike = (i) => {
    const [R, G, B] = px(i);
    return R > 1.65 * G && R > 1.45 * B && R - G > 10 && G < 110;
  };
  // flood fill background from the border
  const isBg = new Uint8Array(n);
  const stack = [];
  const push = (x, y) => {
    const i = y * N + x;
    if (!isBg[i] && bgLike(i)) {
      isBg[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < N; x++) {
    push(x, 0);
    push(x, N - 1);
  }
  for (let y = 0; y < N; y++) {
    push(0, y);
    push(N - 1, y);
  }
  while (stack.length) {
    const i = stack.pop();
    const x = i % N;
    const y = (i / N) | 0;
    if (x > 0) push(x - 1, y);
    if (x < N - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < N - 1) push(x, y + 1);
  }
  // luminance of the face, contrast stretched
  const lum = new Float32Array(n);
  const values = [];
  for (let i = 0; i < n; i++) {
    const [R, G, B] = px(i);
    lum[i] = 0.299 * R + 0.587 * G + 0.114 * B;
    if (!isBg[i]) values.push(lum[i]);
  }
  values.sort((a, b) => a - b);
  const lo = values[Math.floor(values.length * 0.03)] ?? 0;
  const hi = values[Math.floor(values.length * 0.97)] ?? 255;
  const grid = [];
  for (let y = 0; y < N; y++) {
    const row = [];
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      if (isBg[i]) {
        row.push(-1);
      } else {
        let t = (lum[i] - lo) / Math.max(1, hi - lo);
        t = Math.min(1, Math.max(0, t));
        t = Math.pow(t, 0.85);
        row.push(Math.round(t * 6)); // 0 = dark, 6 = bright
      }
    }
    grid.push(row);
  }
  return grid;
}

async function headerCard(mode, photo) {
  const c = config.colors[mode];
  const T = 12;
  const L = c.levels;
  const card = new Card(1280, 420, mode);
  card.css.push(motion(T));

  // left: photo as 40x40 squares
  const px0 = 48,
    py0 = 50,
    step = 8,
    cell = 6.4;
  const rnd = rngFrom(config.username + '-photo');
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const v = photo[y][x];
      const shadeIdx = v < 0 ? -1 : mode === 'dark' ? v : 6 - v;
      const fill = v < 0 ? c.levels[0] : c.photoShades[shadeIdx];
      const delay = r(0.15 + (x * 0.012 + y * 0.006) * 1.1);
      const op = v < 0 ? 0.55 : 1;
      card.add(
        `<rect class="pop" x="${r(px0 + x * step)}" y="${r(py0 + y * step)}" width="${cell}" height="${cell}" rx="1.6" fill="${fill}" opacity="${op}" style="animation-delay:${delay}s"/>`
      );
    }
  }

  // right: name grid in 5x7 pixel font
  const name = (config.shortName || config.username).toUpperCase().slice(0, 8);
  const letters = [...name].map((ch) => PIXEL[ch] || PIXEL[' ']);
  const cols = letters.length * 5 + (letters.length - 1);
  const pad = 2;
  const nCell = 12;
  const nGap = 2.5;
  const nStep = nCell + nGap;
  const nx0 = 420;
  const ny0 = 86;
  const nameW = (cols + pad * 2) * nStep - nGap;
  const nameH = 7 * nStep - nGap;
  card.css.push(
    `@media (prefers-reduced-motion: no-preference){` +
      `@keyframes nl{0%,8%{fill:${L[1]};opacity:.55;transform:scale(.72)}12%{fill:${L[4]};opacity:1;transform:scale(1.4)}16%,76%{fill:${L[4]};opacity:1;transform:scale(1)}80%,100%{fill:${L[1]};opacity:.55;transform:scale(.72)}}` +
      `.nl{animation:nl ${T}s linear both}` +
      `@keyframes sweep{0%,30%{opacity:0;transform:translateX(0)}33%{opacity:.6}49%{transform:translateX(${nameW + 40}px);opacity:.5}52%,100%{opacity:0;transform:translateX(${nameW + 40}px)}}` +
      `.sweep{animation:sweep ${T}s linear both}` +
      `}`
  );
  const letterAt = new Map();
  letters.forEach((glyph, li) => {
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (glyph[row][col] === '#') letterAt.set(`${li * 6 + col},${row}`, li * 6 + col);
      }
    }
  });
  const nrnd = rngFrom(config.username + '-name');
  const nameParts = [];
  for (let gx = -pad; gx < cols + pad; gx++) {
    for (let row = 0; row < 7; row++) {
      const x = nx0 + (gx + pad) * nStep;
      const y = ny0 + row * nStep;
      const key = `${gx},${row}`;
      if (letterAt.has(key)) {
        const delay = r(0.8 + (gx + pad) * 0.066);
        nameParts.push(
          `<rect class="nl" x="${r(x)}" y="${r(y)}" width="${nCell}" height="${nCell}" rx="2.6" fill="${L[4]}" style="animation-delay:${delay}s"/>`
        );
      } else {
        const roll = nrnd();
        const lvl = roll < 0.55 ? 0 : 1;
        const delay = r(0.1 + ((gx + pad) * 0.03 + row * 0.012));
        nameParts.push(
          `<rect class="pop" x="${r(x)}" y="${r(y)}" width="${nCell}" height="${nCell}" rx="2.6" fill="${L[lvl]}" style="animation-delay:${delay}s"/>`
        );
      }
    }
  }
  card.defs.push(
    `<linearGradient id="sweepGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffffff" stop-opacity="0"/><stop offset=".5" stop-color="#ffffff" stop-opacity=".75"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>`
  );
  card.add(nameParts.join(''));
  card.add(
    `<rect class="sweep" x="${r(nx0 - 55)}" y="${r(ny0 - 12)}" width="110" height="${r(nameH + 24)}" rx="10" fill="url(#sweepGrad)" opacity="0"/>`
  );

  // role and location
  card.add(card.text(nx0, 248, config.role, { size: 21, weight: 700, fill: c.text, cls: 'rise', style: 'animation-delay:1.4s' }));
  card.add(card.text(nx0, 288, config.location, { size: 15, fill: c.muted, ls: 2.5, cls: 'rise', style: 'animation-delay:1.7s' }));
  // accent square marker next to location
  card.add(`<rect x="${nx0}" y="303" width="11" height="11" rx="2.5" fill="${c.accent}" class="pop" style="animation-delay:1.9s"/>`);
  card.add(card.text(nx0 + 20, 313, `@${config.username}`, { size: 14, fill: c.muted, cls: 'rise', style: 'animation-delay:1.95s' }));

  return { svg: await card.finish(`${name} - GitHub profile header`), w: 1280, h: 420 };
}

// ---------------------------------------------------------------- about card

async function aboutCard(mode) {
  const c = config.colors[mode];
  const T = 12;
  const card = new Card(1280, 356, mode);
  card.css.push(motion(T));

  card.add(card.text(44, 48, '// git log --graph --oneline', { size: 15, fill: c.muted, ls: 0.5 }));
  const rows = config.about.slice(0, 6);
  const y0 = 108;
  const dy = 60;
  const lastY = y0 + (rows.length - 1) * dy;

  // branch line made of small squares, drawn down over time
  const lineCount = Math.floor((lastY - y0) / 9);
  for (let k = 0; k <= lineCount; k++) {
    const y = y0 - 7 + k * 9;
    const delay = r(0.35 + (k / Math.max(1, lineCount)) * (rows.length - 1) * 0.7 + 0.1);
    card.add(
      `<rect class="pop" x="74" y="${r(y)}" width="6" height="6" rx="1.5" fill="${c.levels[3]}" opacity="0.55" style="animation-delay:${delay}s"/>`
    );
  }

  rows.forEach((entry, i) => {
    const y = y0 + i * dy;
    const delay = r(0.45 + i * 0.7);
    const hash = hashHex(entry.message);
    const branch = i === 0 ? '(HEAD -> main)' : '';
    const isHead = i === 0;
    const msgX = branch ? 206 + (branch.length + 1) * 10.8 : 206;
    card.add(
      `<g class="rise" style="animation-delay:${delay}s">` +
        `<rect x="68" y="${y - 15}" width="18" height="18" rx="4" fill="${isHead ? c.accent : c.levels[2]}"/>` +
        (isHead ? `<rect x="73" y="${y - 10}" width="8" height="8" rx="2" fill="${c.bg}"/>` : '') +
        `<text x="112" y="${y}" font-size="18" font-weight="700" fill="${c.levels[3]}">${esc(hash)}</text>` +
        (branch ? `<text x="206" y="${y}" font-size="18" font-weight="700" fill="${c.accent}">${esc(branch)}</text>` : '') +
        `<text x="${r(msgX)}" y="${y}" font-size="18" fill="${c.text}">${esc(entry.message)}</text>` +
        `<text x="1236" y="${y}" font-size="15" text-anchor="end" fill="${c.muted}">${esc(entry.date)}</text>` +
        `</g>`
    );
  });

  return { svg: await card.finish('Recent work and learning as a git log'), w: 1280, h: 356 };
}

// ---------------------------------------------------------------- stack card

const STACK_ICONS = {
  Python: 'siPython',
  Kotlin: 'siKotlin',
  Java: 'line:java',
  'C++': 'siCplusplus',
  '8086 Assembly': 'line:asm',
  Rust: 'siRust',
  TypeScript: 'siTypescript',
  JavaScript: 'siJavascript',
  React: 'siReact',
  'Node.js': 'siNodedotjs',
  FastAPI: 'siFastapi',
  Flask: 'siFlask',
  Linux: 'siLinux',
  Bash: 'siGnubash',
  MySQL: 'siMysql',
  Git: 'siGit',
  Docker: 'siDocker',
  C: 'siC',
  'Scikit-learn': 'siScikitlearn',
  Android: 'siAndroid',
  'Jetpack Compose': 'siJetpackcompose',
  XGBoost: 'line:xgb',
  PowerShell: 'line:ps',
  Assembly: 'line:asm',
};

async function stackCard(mode) {
  const c = config.colors[mode];
  const T = 12;
  const card = new Card(1280, 380, mode);
  card.css.push(motion(T));
  card.add(card.text(44, 50, '// stack', { size: 15, fill: c.muted, ls: 0.5 }));

  const items = config.stack.slice(0, 16);
  const cols = 8;
  const gap = 16;
  const tileW = (1280 - 2 * 40 - (cols - 1) * gap) / cols;
  const tileH = 118;
  const top = 76;
  items.forEach((item, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = 40 + col * (tileW + gap);
    const y = top + row * (tileH + gap);
    const spec = STACK_ICONS[item] || (icons['si' + item.replace(/[^A-Za-z0-9]/g, '')] ? 'si' + item.replace(/[^A-Za-z0-9]/g, '') : 'line:' + item);
    card.track(item);
    card.add(
      `<g class="flip" style="animation-delay:${r(0.25 + i * 0.08)}s">` +
        `<rect x="${r(x)}" y="${r(y)}" width="${r(tileW)}" height="${tileH}" rx="16" fill="${c.levels[0]}" stroke="${c.border}" stroke-width="2"/>` +
        logo(spec, x + tileW / 2, y + 46, 44, c) +
        `<text x="${r(x + tileW / 2)}" y="${r(y + 96)}" font-size="${item.length > 11 ? 12 : 14}" font-weight="700" fill="${c.text}" text-anchor="middle">${esc(item)}</text>` +
        `</g>`
    );
  });
  return { svg: await card.finish('Tools and languages in my stack'), w: 1280, h: 380 };
}

// ---------------------------------------------------------------- stats card

async function statsCard(mode, data, isSample) {
  const c = config.colors[mode];
  const T = 12;
  const card = new Card(630, 390, mode);
  card.css.push(motion(T));
  card.add(card.text(34, 44, '// stats', { size: 15, fill: c.muted, ls: 0.5 }));
  if (isSample) sampleLabel(card, 596, 44);

  const s = data.stats;
  const items = [
    { label: 'Commits', value: s.commits },
    { label: 'PRs', value: s.prs },
    { label: 'Issues', value: s.issues },
    { label: 'Stars', value: s.stars },
    { label: 'Repos', value: s.repos },
  ];
  const maxVal = Math.max(1, ...items.map((i) => i.value));
  const maxBlocks = 8;
  const block = 22;
  const bGap = 3;
  const bStep = block + bGap;
  const baseY = 326;
  const colW = 100;
  const colGap = 14;
  const x0 = (630 - (5 * colW + 4 * colGap)) / 2;

  card.add(`<rect x="${r(x0)}" y="${baseY}" width="${r(630 - 2 * x0)}" height="3" rx="1.5" fill="${c.border}"/>`);

  items.forEach((item, i) => {
    const cx = x0 + i * (colW + colGap) + colW / 2;
    const blocks = item.value > 0 ? Math.max(1, Math.round(1 + (maxBlocks - 1) * (Math.log1p(item.value) / Math.log1p(maxVal)))) : 0;
    const colParts = [];
    for (let b = 0; b < blocks; b++) {
      const y = baseY - (b + 1) * bStep + bGap;
      const fill = b % 2 === 0 ? c.levels[4] : c.levels[3];
      const delay = r(0.3 + i * 0.2 + b * 0.09);
      colParts.push(
        `<rect class="drop" x="${r(cx - block / 2)}" y="${r(y)}" width="${block}" height="${block}" rx="5" fill="${fill}" style="animation-delay:${delay}s"/>`
      );
    }
    const numY = baseY - blocks * bStep - 14;
    colParts.push(
      card.text(cx, numY, String(item.value), { size: 26, weight: 700, fill: c.text, anchor: 'middle', cls: 'rise', style: `animation-delay:${r(0.3 + i * 0.2 + blocks * 0.09)}s` })
    );
    colParts.push(card.text(cx, 356, item.label, { size: 15, fill: c.muted, anchor: 'middle', cls: 'rise', style: `animation-delay:${r(0.45 + i * 0.2)}s` }));
    card.add(colParts.join(''));
  });

  return { svg: await card.finish('GitHub stats: commits, pull requests, issues, stars and repositories'), w: 630, h: 390 };
}

// ---------------------------------------------------------------- languages card

function prepareLanguages(data) {
  const list = data.languages.filter((l) => l.size > 0);
  const top = list.slice(0, 5);
  const restSize = list.slice(5).reduce((sum, l) => sum + l.size, 0);
  const merged = top.map((l) => ({ name: l.name, size: l.size }));
  if (restSize > 0) merged.push({ name: 'Other', size: restSize });
  const total = merged.reduce((sum, l) => sum + l.size, 0) || 1;
  // largest remainder allocation to exactly 100 cells
  const raw = merged.map((l) => (l.size / total) * 100);
  const cells = raw.map((v) => Math.floor(v));
  let remain = 100 - cells.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < order.length && remain > 0; k++, remain--) cells[order[k].i]++;
  return merged.map((l, i) => ({ name: l.name, size: l.size, pct: raw[i], cells: cells[i] })).map((l) => ({ ...l, pctText: (Math.round(l.pct * 10) / 10).toFixed(1) }));
}

async function languagesCard(mode, data, isSample) {
  const c = config.colors[mode];
  const T = 12;
  const card = new Card(630, 390, mode);
  card.css.push(motion(T));
  card.add(card.text(34, 44, '// languages', { size: 15, fill: c.muted, ls: 0.5 }));
  if (isSample) sampleLabel(card, 596, 44);

  const langs = prepareLanguages(data);
  const palette = [c.levels[4], c.levels[3], c.levels[2], c.levels[1], c.muted, c.border];
  const gx = 36,
    gy = 88,
    gStep = 25,
    gCell = 22;
  const cellColor = [];
  langs.forEach((l, i) => {
    for (let k = 0; k < l.cells; k++) cellColor.push(palette[Math.min(i, palette.length - 1)]);
  });
  while (cellColor.length < 100) cellColor.push(c.levels[0]);
  for (let idx = 0; idx < 100; idx++) {
    const col = idx % 10;
    const row = Math.floor(idx / 10);
    const delay = r(0.3 + (col * 1.5 + row) * 0.07);
    card.add(
      `<rect class="pop" x="${gx + col * gStep}" y="${gy + row * gStep}" width="${gCell}" height="${gCell}" rx="4" fill="${cellColor[idx]}" style="animation-delay:${delay}s"/>`
    );
  }
  // legend
  const lx = 318;
  let ly = 106;
  langs.slice(0, 6).forEach((l, i) => {
    const y = ly + i * 43;
    const name = l.name.length > 13 ? l.name.slice(0, 12) + '.' : l.name;
    card.add(
      `<g class="rise" style="animation-delay:${r(1.5 + i * 0.12)}s">` +
        `<rect x="${lx}" y="${y - 14}" width="16" height="16" rx="4" fill="${palette[Math.min(i, palette.length - 1)]}"/>` +
        `<text x="${lx + 26}" y="${y}" font-size="15" font-weight="700" fill="${c.text}">${esc(name)}</text>` +
        `<text x="596" y="${y}" font-size="15" fill="${c.muted}" text-anchor="end">${esc(l.pctText)}%</text>` +
        `</g>`
    );
  });
  card.add(card.text(gx, 364, 'each square = 1% of code', { size: 11, fill: c.muted }));

  return { svg: await card.finish('Most used languages by code size'), w: 630, h: 390 };
}

// ---------------------------------------------------------------- streak card

function computeStreaks(days) {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  let longest = { length: 0, start: null, end: null };
  let run = { length: 0, start: null, end: null };
  for (const d of sorted) {
    if (d.count > 0) {
      if (!run.length) run = { length: 0, start: d.date, end: d.date };
      run.length++;
      run.end = d.date;
      if (run.length > longest.length) longest = { ...run };
    } else {
      run = { length: 0, start: null, end: null };
    }
  }
  const cur = { length: 0, start: null, end: null };
  let i = sorted.length - 1;
  if (i >= 0 && sorted[i].count === 0) i--;
  while (i >= 0 && sorted[i].count > 0) {
    cur.length++;
    if (!cur.end) cur.end = sorted[i].date;
    cur.start = sorted[i].date;
    i--;
  }
  return { total: sorted.reduce((s, d) => s + d.count, 0), longest, current: cur };
}

function dayLevels(days) {
  const nonzero = days.map((d) => d.count).filter((v) => v > 0).sort((a, b) => a - b);
  const q = (p) => nonzero[Math.min(nonzero.length - 1, Math.floor(nonzero.length * p))] ?? 1;
  const t = [q(0.25), q(0.5), q(0.75)];
  return (count) => {
    if (count <= 0) return 0;
    if (count <= t[0]) return 1;
    if (count <= t[1]) return 2;
    if (count <= t[2]) return 3;
    return 4;
  };
}

async function streakCard(mode, data, isSample) {
  const c = config.colors[mode];
  const T = 14;
  const L = c.levels;
  const card = new Card(1280, 380, mode);
  card.css.push(
    motion(
      T,
      `@keyframes hot{0%,2%{opacity:.28;transform:scale(.72)}6%{opacity:1;transform:scale(1.45)}10%,76%{opacity:1;transform:scale(1)}80%,100%{opacity:.28;transform:scale(.72)}}` +
        `.hot{animation:hot ${T}s linear both}`
    )
  );
  card.add(card.text(44, 46, '// contribution graph', { size: 15, fill: c.muted, ls: 0.5 }));
  if (isSample) sampleLabel(card, 1236, 46);

  const days = data.contributions.days;
  const streaks = computeStreaks(days);
  const levelOf = dayLevels(days);

  // build week/weekday grid
  const weeks = [];
  let maxWeek = 0;
  for (const d of days) {
    const wk = d.week ?? 0;
    maxWeek = Math.max(maxWeek, wk);
    if (!weeks[wk]) weeks[wk] = [];
    weeks[wk][d.weekday ?? 0] = d;
  }
  const gx = 96,
    gy = 100,
    step = 14,
    cell = 11.6;
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let lastMonth = -1;
  const wdLabels = ['', 'Mon', '', 'Wed', '', 'Fri', ''];
  for (let row = 0; row < 7; row++) {
    if (wdLabels[row]) card.add(card.text(gx - 10, gy + row * step + cell - 1, wdLabels[row], { size: 11, fill: c.muted, anchor: 'end' }));
  }
  const longestKey = new Set();
  if (streaks.longest.start && streaks.longest.length > 0) {
    const start = new Date(streaks.longest.start + 'T00:00:00Z');
    for (let k = 0; k < streaks.longest.length; k++) {
      longestKey.add(isoDate(new Date(start.getTime() + k * 86400000)));
    }
  }
  const hotStagger = Math.min(0.1, 2.0 / Math.max(1, streaks.longest.length));
  let hotIndex = 0;
  for (let wk = 0; wk <= maxWeek; wk++) {
    const col = weeks[wk] || [];
    const firstDay = col.find(Boolean);
    if (firstDay) {
      const m = parseInt(firstDay.date.slice(5, 7), 10) - 1;
      if (m !== lastMonth) {
        lastMonth = m;
        card.add(card.text(gx + wk * step, gy - 12, monthNames[m], { size: 11, fill: c.muted }));
      }
    }
    for (let row = 0; row < 7; row++) {
      const d = col[row];
      const x = gx + wk * step;
      const y = gy + row * step;
      if (!d) {
        card.add(`<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.4" fill="${L[0]}" opacity="0"/>`);
        continue;
      }
      const lvl = levelOf(d.count);
      if (longestKey.has(d.date)) {
        const delay = r(0.5 + hotIndex * hotStagger);
        hotIndex++;
        card.add(
          `<rect class="hot" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.4" fill="${L[4]}" style="animation-delay:${delay}s"/>`
        );
      } else {
        const delay = r(0.15 + (wk * 0.7 + row) * 0.026);
        card.add(
          `<rect class="pop" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.4" fill="${L[lvl]}" style="animation-delay:${delay}s"/>`
        );
      }
    }
  }

  // legend
  const legendY = 252;
  let lx = gx;
  card.add(card.text(lx, legendY, 'less', { size: 11, fill: c.muted }));
  lx += 34;
  for (let i = 0; i < 5; i++) {
    card.add(`<rect x="${lx + i * 16}" y="${legendY - 11}" width="11.6" height="11.6" rx="2.4" fill="${L[i]}"/>`);
  }
  card.add(card.text(lx + 5 * 16 + 4, legendY, 'more', { size: 11, fill: c.muted }));

  // right panel
  const px = 880;
  const panels = [
    { label: 'TOTAL CONTRIBUTIONS', value: String(streaks.total), sub: `${days[0]?.date || ''} to ${days[days.length - 1]?.date || ''}` },
    {
      label: 'CURRENT STREAK',
      value: `${streaks.current.length} ${streaks.current.length === 1 ? 'day' : 'days'}`,
      sub: streaks.current.length ? `${streaks.current.start} to ${streaks.current.end}` : 'no active streak',
    },
    {
      label: 'LONGEST STREAK',
      value: `${streaks.longest.length} ${streaks.longest.length === 1 ? 'day' : 'days'}`,
      sub: streaks.longest.length ? `${streaks.longest.start} to ${streaks.longest.end}` : 'no streak yet',
    },
  ];
  panels.forEach((p, i) => {
    const y = 100 + i * 86;
    card.add(
      `<g class="rise" style="animation-delay:${r(0.5 + i * 0.25)}s">` +
        `<rect x="${px}" y="${y - 11}" width="9" height="9" rx="2" fill="${c.accent}"/>` +
        `<text x="${px + 18}" y="${y}" font-size="12" fill="${c.muted}" letter-spacing="1.6">${esc(p.label)}</text>` +
        `<text x="${px}" y="${y + 40}" font-size="34" font-weight="700" fill="${c.text}">${esc(p.value)}</text>` +
        `<text x="${px}" y="${y + 62}" font-size="13" fill="${c.muted}">${esc(p.sub)}</text>` +
        `</g>`
    );
  });

  return { svg: await card.finish('Contribution graph with total contributions, current streak and longest streak'), w: 1280, h: 380 };
}

// ---------------------------------------------------------------- projects cards

async function projectsHeadingCard(mode) {
  const c = config.colors[mode];
  const T = 12;
  const card = new Card(1280, 86, mode, 22);
  card.css.push(motion(T));
  card.add(card.text(44, 54, '// projects', { size: 24, weight: 700, fill: c.text }));
  const rnd = rngFrom('projects-heading');
  for (let i = 0; i < 16; i++) {
    const lvl = Math.floor(rnd() * 4);
    card.add(
      `<rect class="pop" x="${r(1030 + i * 13)}" y="33" width="10" height="10" rx="2.4" fill="${c.levels[lvl]}" style="animation-delay:${r(0.15 + i * 0.04)}s"/>`
    );
  }
  return { svg: await card.finish('Projects'), w: 1280, h: 86 };
}

async function projectCard(mode, project, index) {
  const c = config.colors[mode];
  const T = 12;
  const card = new Card(630, 218, mode);
  card.css.push(motion(T));
  const name = project.name;

  card.add(
    `<g class="rise" style="animation-delay:.15s">` +
      `<rect x="32" y="33" width="14" height="14" rx="3.5" fill="${c.accent}"/>` +
      card.text(56, 49, name, { size: 23, weight: 700, fill: c.text }) +
      card.text(596, 49, String(index + 1).padStart(2, '0'), { size: 14, fill: c.muted, anchor: 'end' }) +
      `</g>`
  );
  card.add(`<rect x="34" y="65" width="562" height="2" rx="1" fill="${c.border}"/>`);
  const lines = wrapText(project.description, 64, 3);
  lines.forEach((line, i) => {
    card.add(card.text(34, 96 + i * 23, line, { size: 15, fill: c.muted, cls: 'rise', style: `animation-delay:${r(0.3 + i * 0.12)}s` }));
  });
  // language + tags
  const langLen = project.language.length;
  let tx = 34 + 12 + 8 + langLen * 8.6 + 22;
  const tagParts = [];
  for (const tag of project.tags.slice(0, 3)) {
    const w = Math.round(tag.length * 7.4 + 22);
    if (tx + w > 596) break;
    tagParts.push(
      `<rect x="${r(tx)}" y="172" width="${w}" height="26" rx="5" fill="${c.levels[0]}" stroke="${c.border}" stroke-width="1.5"/>` +
        `<text x="${r(tx + w / 2)}" y="189" font-size="12" font-weight="700" fill="${c.muted}" text-anchor="middle">${esc(tag)}</text>`
    );
    tx += w + 8;
  }
  card.track(project.tags.join(''));
  card.add(
    `<g class="rise" style="animation-delay:.85s">` +
      `<rect x="34" y="179" width="12" height="12" rx="3" fill="${c.levels[4]}"/>` +
      card.text(54, 190, project.language, { size: 14, weight: 700, fill: c.text }) +
      tagParts.join('') +
      `</g>`
  );
  return { svg: await card.finish(`${name}: ${project.description}`), w: 630, h: 218 };
}

async function linkCard(mode, link) {
  const c = config.colors[mode];
  const T = 10;
  const card = new Card(300, 108, mode);
  card.css.push(motion(T));
  card.add(`<g class="rise" style="animation-delay:.15s">${logo(link.icon, 42, 54, 30, c)}</g>`);
  card.add(card.text(70, 48, link.name, { size: 18, weight: 700, fill: c.text, cls: 'rise', style: 'animation-delay:.3s' }));
  card.add(card.text(70, 72, link.sub, { size: 11.5, fill: c.muted, cls: 'rise', style: 'animation-delay:.42s' }));
  return { svg: await card.finish(`${link.name}: ${link.sub}`), w: 300, h: 108 };
}

// ---------------------------------------------------------------- footer card

async function footerCard(mode) {
  const c = config.colors[mode];
  const T = 12;
  const card = new Card(1280, 178, mode);
  card.css.push(motion(T));
  card.add(
    `<text x="48" y="56" font-size="22" font-weight="700"><tspan fill="${c.accent}">$</tspan><tspan fill="${c.text}"> git push origin main</tspan></text>`
  );
  card.track('$ git push origin main');
  const count = 60;
  const cell = 14;
  const gap = 5;
  const step = cell + gap;
  const bx = 48,
    by = 82;
  for (let i = 0; i < count; i++) {
    card.add(`<rect x="${bx + i * step}" y="${by}" width="${cell}" height="${cell}" rx="3" fill="${c.levels[0]}" stroke="${c.border}" stroke-width="1"/>`);
  }
  for (let i = 0; i < count; i++) {
    const delay = r(0.2 + (i / count) * 2.0);
    card.add(
      `<rect class="pop" x="${bx + i * step}" y="${by}" width="${cell}" height="${cell}" rx="3" fill="${i % 6 === 5 ? c.levels[4] : c.levels[3]}" style="animation-delay:${delay}s"/>`
    );
  }
  card.add(
    `<g class="rise" style="animation-delay:2.5s">` +
      `<rect x="48" y="128" width="12" height="12" rx="3" fill="${c.accent}"/>` +
      card.text(68, 139, 'Everything up-to-date', { size: 19, weight: 700, fill: c.text }) +
      `</g>`
  );
  return { svg: await card.finish('git push origin main - Everything up-to-date'), w: 1280, h: 178 };
}

// ---------------------------------------------------------------- data (real or sample)

async function loadData() {
  try {
    await access(dataPath);
    const data = JSON.parse(await readFile(dataPath, 'utf8'));
    if (!data?.stats || !Array.isArray(data?.contributions?.days) || !Array.isArray(data?.languages)) throw new Error('bad shape');
    return { data, isSample: false };
  } catch {
    return { data: sampleData(), isSample: true };
  }
}

function sampleData() {
  const end = new Date(Date.UTC(2026, 11, 16));
  const endWeekday = end.getUTCDay();
  const start = new Date(end.getTime() - (52 * 7 + endWeekday) * 86400000);
  const rnd = rngFrom('sample-calendar');
  const days = [];
  const totalDays = 52 * 7 + endWeekday + 1;
  const streakStart = 250;
  for (let i = 0; i < totalDays; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const weekday = d.getUTCDay();
    let count;
    if (i >= streakStart && i < streakStart + 21) count = 2 + Math.floor(rnd() * 9);
    else {
      const p = weekday === 0 || weekday === 6 ? 0.55 : 0.82;
      count = rnd() < p ? 1 + Math.floor(rnd() * rnd() * 14) : 0;
    }
    days.push({ date: isoDate(d), count, weekday, week: Math.floor((i + start.getUTCDay()) / 7) });
  }
  return {
    sample: true,
    fetchedAt: null,
    username: config.username,
    followers: 12,
    stats: { commits: 164, prs: 9, issues: 6, stars: 14, repos: 24 },
    languages: [
      { name: 'Python', size: 3200 },
      { name: 'TypeScript', size: 2450 },
      { name: 'Kotlin', size: 1400 },
      { name: 'Rust', size: 1150 },
      { name: 'JavaScript', size: 820 },
      { name: 'Java', size: 640 },
      { name: 'CSS', size: 420 },
    ],
    contributions: { total: days.reduce((s, d) => s + d.count, 0), days },
  };
}

// ---------------------------------------------------------------- README + preview

const cardFiles = {};

function pic(name, width, alt) {
  return (
    `<picture>\n  <source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg">\n` +
    `  <img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alt)}">\n</picture>`
  );
}

function buildReadme() {
  const a = cardFiles;
  const center = (s) => `<p align="center">\n${s}\n</p>`;
  const parts = [];
  parts.push(pic('header', '100%', a.header.alt));
  parts.push('');
  parts.push(pic('about', '100%', a.about.alt));
  parts.push('');
  parts.push(pic('stack', '100%', a.stack.alt));
  parts.push('');
  parts.push(center(`${pic('stats', '49%', a.stats.alt)}\n${pic('languages', '49%', a.languages.alt)}`));
  parts.push('');
  parts.push(pic('streak', '100%', a.streak.alt));
  parts.push('');
  parts.push(pic('projects-heading', '100%', a['projects-heading'].alt));
  parts.push('');
  const proj = config.projects.slice(0, 4);
  for (let i = 0; i < proj.length; i += 2) {
    const cells = [];
    for (let j = i; j < Math.min(i + 2, proj.length); j++) {
      const alt = `${proj[j].name}: ${proj[j].description}`;
      cells.push(`<a href="${esc(proj[j].url)}">\n${pic(`project-${j + 1}`, '49%', alt)}\n</a>`);
    }
    parts.push(center(cells.join('\n')));
    parts.push('');
  }
  const linkCells = config.links.map((l, i) => `<a href="${esc(l.url)}">\n${pic(`link-${i + 1}`, '23%', `${l.name}: ${l.sub}`)}\n</a>`);
  parts.push(center(linkCells.join('\n')));
  parts.push('');
  parts.push(pic('footer', '100%', a.footer.alt));
  parts.push('');
  return parts.join('\n');
}

async function writePreview() {
  const a = cardFiles;
  const layout = [
    { name: 'header', w: '100%', alt: a.header.alt },
    { name: 'about', w: '100%', alt: a.about.alt },
    { name: 'stack', w: '100%', alt: a.stack.alt },
    { row: [{ name: 'stats', w: '49%', alt: a.stats.alt }, { name: 'languages', w: '49%', alt: a.languages.alt }] },
    { name: 'streak', w: '100%', alt: a.streak.alt },
    { name: 'projects-heading', w: '100%', alt: a['projects-heading'].alt },
    { row: [
      { name: 'project-1', w: '49%', alt: `${config.projects[0].name}: ${config.projects[0].description}`, href: config.projects[0].url },
      { name: 'project-2', w: '49%', alt: `${config.projects[1].name}: ${config.projects[1].description}`, href: config.projects[1].url },
    ] },
    { row: [
      { name: 'project-3', w: '49%', alt: `${config.projects[2].name}: ${config.projects[2].description}`, href: config.projects[2].url },
      { name: 'project-4', w: '49%', alt: `${config.projects[3].name}: ${config.projects[3].description}`, href: config.projects[3].url },
    ] },
    { row: config.links.map((l, i) => ({ name: `link-${i + 1}`, w: '23%', alt: `${l.name}: ${l.sub}`, href: l.url })), links: true },
    { name: 'footer', w: '100%', alt: a.footer.alt },
  ];
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(config.shortName)} - GitHub profile preview</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #e9e4df; color: #1e0b0c; }
  header.bar { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: 16px; padding: 14px 24px; background: #fff; border-bottom: 1px solid #d9d0c8; }
  header.bar h1 { font-size: 16px; margin: 0; font-weight: 700; }
  header.bar span { font-size: 12px; color: #7a5e5a; }
  .modes { margin-left: auto; display: flex; gap: 8px; }
  .modes button { font: inherit; font-size: 12px; padding: 6px 12px; border-radius: 8px; border: 1px solid #c9bcb2; background: #fbf3ec; color: #1e0b0c; cursor: pointer; }
  .modes button[aria-pressed="true"] { background: #e1141a; border-color: #e1141a; color: #fff; }
  main { padding: 24px 16px 60px; }
  .mode { margin: 0 auto 36px; max-width: 930px; }
  .mode h2 { font-size: 13px; letter-spacing: 1.5px; text-transform: uppercase; margin: 0 0 10px 2px; color: #7a5e5a; }
  .mode.dark h2 { color: #c9b6b2; }
  .frame { border-radius: 12px; padding: 24px 25px; border: 1px solid #d9d0c8; background: #ffffff; }
  .mode.dark .frame { background: #0d0d0d; border-color: #30363d; }
  .readme { max-width: 880px; margin: 0 auto; text-align: center; line-height: 0; }
  .readme .line { display: block; margin: 0 0 14px; }
  .readme a { display: inline; line-height: 0; }
  .readme img { max-width: 100%; height: auto; vertical-align: middle; }
  body.only-light .mode.dark, body.only-dark .mode.light { display: none; }
  footer.note { font-size: 11px; color: #7a5e5a; text-align: center; margin-top: 8px; }
</style>
</head>
<body>
<header class="bar">
  <h1>@${esc(config.username)} profile preview</h1>
  <span>GitHub README width: 880px</span>
  <div class="modes">
    <button data-mode="both" aria-pressed="true">Both</button>
    <button data-mode="light" aria-pressed="false">Light</button>
    <button data-mode="dark" aria-pressed="false">Dark</button>
  </div>
</header>
<main>
${['light', 'dark']
  .map(
    (mode) => `  <section class="mode ${mode}">
    <h2>${mode} mode</h2>
    <div class="frame"><div class="readme">
${layout
  .map((it) => {
    const img = (c) => `<img src="profile/cards/${c.name}-${mode}.svg" style="width:${c.w}" alt="${esc(c.alt)}">`;
    if (it.row) {
      const items = it.row.map((c) => (c.href ? `<a href="${esc(c.href)}">${img(c)}</a>` : img(c)));
      const sep = it.links ? '' : ' ';
      return `      <div class="line">${items.join(sep)}</div>`;
    }
    return `      <div class="line">${img(it)}</div>`;
  })
  .join('\n')}
    </div></div>
  </section>`
  )
  .join('\n')}
</main>
<script>
  const buttons = [...document.querySelectorAll('.modes button')];
  buttons.forEach((b) => b.addEventListener('click', () => {
    buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    document.body.classList.remove('only-light', 'only-dark');
    if (b.dataset.mode === 'light') document.body.classList.add('only-light');
    if (b.dataset.mode === 'dark') document.body.classList.add('only-dark');
  }));
</script>
</body>
</html>
`;
  await writeFile(path.join(here, '..', 'preview.html'), html);
}

// ---------------------------------------------------------------- main

await mkdir(cardsDir, { recursive: true });
const { data, isSample } = await loadData();
const photo = await photoGrid();

const alts = {
  header: `${config.shortName} - portrait and name in pixel squares`,
  about: 'Git log of recent work and learning',
  stack: `Tools: ${config.stack.join(', ')}`,
  stats: 'GitHub stats: commits, pull requests, issues, stars and repositories',
  languages: 'Most used languages by code size',
  streak: 'Contribution graph for the year with current streak and longest streak',
  'projects-heading': 'Projects',
  footer: 'git push origin main - Everything up-to-date',
};

const builders = [
  ['header', (m) => headerCard(m, photo)],
  ['about', (m) => aboutCard(m)],
  ['stack', (m) => stackCard(m)],
  ['stats', (m) => statsCard(m, data, isSample)],
  ['languages', (m) => languagesCard(m, data, isSample)],
  ['streak', (m) => streakCard(m, data, isSample)],
  ['projects-heading', (m) => projectsHeadingCard(m)],
  ...config.projects.slice(0, 4).map((p, i) => [`project-${i + 1}`, (m) => projectCard(m, p, i)]),
  ...config.links.map((l, i) => [`link-${i + 1}`, (m) => linkCard(m, l)]),
  ['footer', (m) => footerCard(m)],
];

for (const [name, build] of builders) {
  const light = await build('light');
  const dark = await build('dark');
  await writeFile(path.join(cardsDir, `${name}-light.svg`), light.svg);
  await writeFile(path.join(cardsDir, `${name}-dark.svg`), dark.svg);
  cardFiles[name] = { alt: alts[name] || name };
}

await writeFile(readmePath, buildReadme());
await writePreview();

console.log(
  `${isSample ? 'Rendered with SAMPLE data' : 'Rendered with fetched GitHub data'}: ${builders.length} cards x 2 modes -> profile/cards/, plus README.md and preview.html.`
);
