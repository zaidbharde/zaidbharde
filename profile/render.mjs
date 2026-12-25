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
    `@keyframes pop{0%{opacity:0;transform:scale(.3)}5%{opacity:1;transform:scale(1.08)}7%{opacity:1;transform:scale(1)}96%{opacity:1;transform:scale(1)}98%{opacity:0;transform:scale(.3)}100%{opacity:0;transform:scale(.3)}}` +
    `@keyframes rise{0%{opacity:0;transform:translateY(10px)}5%{opacity:1;transform:translateY(0)}96%{opacity:1;transform:translateY(0)}98%{opacity:0;transform:translateY(-6px)}100%{opacity:0;transform:translateY(-6px)}}` +
    `@keyframes drop{0%{opacity:0;transform:translateY(-46px)}4%{opacity:1;transform:translateY(5px)}6%{opacity:1;transform:translateY(0)}96%{opacity:1;transform:translateY(0)}98%{opacity:0;transform:translateY(-30px)}100%{opacity:0;transform:translateY(-30px)}}` +
    `@keyframes flip{0%{opacity:0;transform:scaleX(.05) scaleY(.7)}5%{opacity:1;transform:scaleX(1.1) scaleY(1.04)}7%{opacity:1;transform:scaleX(1) scaleY(1)}96%{opacity:1;transform:scaleX(1) scaleY(1)}98%{opacity:0;transform:scaleX(.05) scaleY(.7)}100%{opacity:0;transform:scaleX(.05) scaleY(.7)}}` +
    `.pop{animation:pop ${T}s cubic-bezier(.22,.61,.36,1) infinite both}.rise{animation:rise ${T}s cubic-bezier(.22,.61,.36,1) infinite both}.drop{animation:drop ${T}s cubic-bezier(.22,.61,.36,1) infinite both}.flip{animation:flip ${T}s cubic-bezier(.22,.61,.36,1) infinite both}` +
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

// ---------------------------------------------------------------- portrait + name grid (header)

const MOBILE_HEADER_QUERY = '(max-width: 720px)';

async function portraitData() {
  // Permanent red LED dot-matrix asset built by profile/dot_portrait.py.
  return readFile(path.join(here, config.dotPortrait));
}

const CARD_W = 448;
const CARD_H = 672;
const SPADE_PATH =
  'M0,-50 C-10,-32 -46,-10 -46,14 C-46,32 -32,42 -18,42 C-10,42 -4,37 0,28 C-2,38 -8,46 -18,52 L18,52 C8,46 2,38 0,28 C4,37 10,42 18,42 C32,42 46,32 46,14 C46,-10 10,-32 0,-50 Z';
const HERO_REVEAL_DELAY = 8.2;

function deckDefs(photoUri) {
  return (
    `<linearGradient id="cardGold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8a642a"/><stop offset=".25" stop-color="#d9b36a"/><stop offset=".5" stop-color="#ffe9b8"/><stop offset=".75" stop-color="#c9a15a"/><stop offset="1" stop-color="#7d5a24"/></linearGradient>` +
    `<linearGradient id="cardBase" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a0c10"/><stop offset=".55" stop-color="#140609"/><stop offset="1" stop-color="#090405"/></linearGradient>` +
    `<radialGradient id="cardBackGlow" cx=".5" cy=".42" r=".62"><stop offset="0" stop-color="#45101a"/><stop offset=".55" stop-color="#1b070c"/><stop offset="1" stop-color="#0a0406"/></radialGradient>` +
    `<radialGradient id="iconGlow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#e8c98a" stop-opacity=".22"/><stop offset="1" stop-color="#e8c98a" stop-opacity="0"/></radialGradient>` +
    `<pattern id="cardLattice" width="30" height="30" patternUnits="userSpaceOnUse"><path d="M15,0 L30,15 L15,30 L0,15 Z" fill="none" stroke="#d9b36a" stroke-width=".8" opacity=".2"/><circle cx="15" cy="15" r="1.3" fill="#d9b36a" opacity=".32"/></pattern>` +
    `<clipPath id="portraitClip"><rect x="-208" y="-312" width="416" height="624" rx="14"/></clipPath>` +
    `<path id="spadeGlyph" d="${SPADE_PATH}"/>` +
    `<g id="cornerIndex"><rect x="-207" y="-313" width="50" height="72" rx="11" fill="#0a0406" opacity=".8"/>` +
      `<text x="-182" y="-288" text-anchor="middle" font-size="28" font-weight="700" fill="url(#cardGold)">A</text>` +
      `<use href="#spadeGlyph" transform="translate(-182 -263) scale(.22)" fill="url(#cardGold)"/>` +
    `</g>` +
    `<g id="portraitArt">` +
      `<rect x="-224" y="-336" width="448" height="672" rx="26" fill="url(#cardBase)"/>` +
      `<image href="${photoUri}" x="-208" y="-312" width="416" height="624" preserveAspectRatio="xMidYMid meet" clip-path="url(#portraitClip)"/>` +
      `<rect x="-208" y="-312" width="416" height="624" rx="14" fill="none" stroke="url(#cardGold)" stroke-width="2" opacity=".8"/>` +
      `<rect x="-221" y="-333" width="442" height="666" rx="24" fill="none" stroke="url(#cardGold)" stroke-width="3"/>` +
      `<rect x="-213" y="-325" width="426" height="650" rx="19" fill="none" stroke="url(#cardGold)" stroke-width="1" opacity=".6"/>` +
      `<use href="#cornerIndex"/>` +
      `<use href="#cornerIndex" transform="rotate(180)"/>` +
    `</g>` +
    `<g id="cardBackArt">` +
      `<rect x="-224" y="-336" width="448" height="672" rx="26" fill="url(#cardBackGlow)"/>` +
      `<rect x="-210" y="-322" width="420" height="644" rx="18" fill="url(#cardLattice)"/>` +
      `<rect x="-210" y="-322" width="420" height="644" rx="18" fill="none" stroke="url(#cardGold)" stroke-width="1.5" opacity=".75"/>` +
      `<rect x="-221" y="-333" width="442" height="666" rx="24" fill="none" stroke="url(#cardGold)" stroke-width="3"/>` +
      `<rect x="-213" y="-325" width="426" height="650" rx="19" fill="none" stroke="url(#cardGold)" stroke-width="1" opacity=".6"/>` +
      `<circle cx="0" cy="-26" r="118" fill="#0d0507" stroke="url(#cardGold)" stroke-width="2.5"/>` +
      `<circle cx="0" cy="-26" r="104" fill="none" stroke="url(#cardGold)" stroke-width="1" opacity=".65"/>` +
      `<use href="#spadeGlyph" transform="translate(0 -30) scale(1.42)" fill="url(#cardGold)"/>` +
      `<path d="M-72,148 H-24 M24,148 H72" stroke="url(#cardGold)" stroke-width="1.2" opacity=".7" fill="none"/>` +
      `<path d="M0,138 l8,10 -8,10 -8,-10 z" fill="url(#cardGold)"/>` +
      `<text x="0" y="198" text-anchor="middle" font-size="24" font-weight="700" letter-spacing="9" fill="url(#cardGold)">ZAID</text>` +
      `<path d="M-92,228 H92" stroke="url(#cardGold)" stroke-width="1" opacity=".55" fill="none"/>` +
      `<use href="#spadeGlyph" transform="translate(-180 -290) scale(.26)" fill="url(#cardGold)" opacity=".9"/>` +
      `<use href="#spadeGlyph" transform="translate(180 -290) scale(.26)" fill="url(#cardGold)" opacity=".9"/>` +
      `<use href="#spadeGlyph" transform="translate(-180 290) rotate(180) scale(.26)" fill="url(#cardGold)" opacity=".9"/>` +
      `<use href="#spadeGlyph" transform="translate(180 290) rotate(180) scale(.26)" fill="url(#cardGold)" opacity=".9"/>` +
    `</g>`
  );
}

function devCardMarkup(k, side, iconKey, label, staticTransform) {
  const icon = icons[iconKey];
  const sx = side * 158;
  return (
    `<g class="card-pos dev-card deck-card-${k}" opacity="0" transform="${staticTransform}">` +
      `<rect x="-224" y="-336" width="448" height="672" rx="26" fill="url(#cardBase)"/>` +
      `<rect x="-221" y="-333" width="442" height="666" rx="24" fill="none" stroke="url(#cardGold)" stroke-width="3"/>` +
      `<rect x="-213" y="-325" width="426" height="650" rx="19" fill="none" stroke="url(#cardGold)" stroke-width="1" opacity=".6"/>` +
      `<circle cx="${sx}" cy="-112" r="78" fill="url(#iconGlow)"/>` +
      `<path d="${icon.path}" fill="url(#cardGold)" transform="translate(${r(sx - 46)} -158) scale(${r(92 / 24)})"/>` +
      `<text x="${sx}" y="-32" text-anchor="middle" font-size="16" font-weight="700" letter-spacing="3" fill="url(#cardGold)" opacity=".9">${esc(label)}</text>` +
      `<path d="M${sx - 32},-12 H${sx + 32}" stroke="url(#cardGold)" stroke-width="1" opacity=".6" fill="none"/>` +
      `<use href="#spadeGlyph" transform="translate(${side * 180} -292) scale(.24)" fill="url(#cardGold)" opacity=".85"/>` +
      `<use href="#spadeGlyph" transform="translate(${side * 180} 292) rotate(180) scale(.24)" fill="url(#cardGold)" opacity=".85"/>` +
    `</g>`
  );
}

const poseCss = (p) =>
  `translate(${r(p.px)}px,${r(p.py)}px) rotate(${r(p.rot)}deg) scale(${r(p.s)}) translate(0px,-336px)`;

function buildHeroDeck(card, { fcx, fcy, finalW, mobile, photoUri }) {
  const sF = finalW / CARD_W;
  const fanS = sF * 0.56;
  const finalPivotY = fcy + (CARD_H / 2) * sF;
  const fanY = mobile ? 620 : 640;
  const restY = fanY + (mobile ? 70 : 90);
  const preFlipS = sF * 0.72;
  const preFlipY = fcy + (mobile ? 16 : 12) + (CARD_H / 2) * preFlipS;
  const I = 10;
  const pct = (t) => r((t / I) * 100);
  const finalPose = { px: fcx, py: finalPivotY, rot: 0, s: sF };
  const staticTransform = `translate(${r(fcx)},${r(finalPivotY)}) rotate(0) scale(${r(sF)}) translate(0,-336)`;
  const startRots = [-32, 24, -12, 28, -20];
  const fallWindows = [[0.0, 1.48], [0.24, 1.70], [0.44, 1.90], [0.30, 1.76], [0.08, 1.54]];
  const fanStarts = [3.68, 3.76, 3.84, 3.76, 3.68];

  card.track('A');
  card.track('ZAID');
  card.track('PYTSRSLX');
  card.defs.push(deckDefs(photoUri));

  const frame = (t, o, p, ease) =>
    `${pct(t)}%{opacity:${o};transform:${poseCss(p)}${ease ? `;animation-timing-function:${ease}` : ''}}`;
  const css = [];
  for (let k = 0; k < 5; k++) {
    const o = k - 2;
    const start = { px: fcx + o * (mobile ? 112 : 156), py: -60, rot: startRots[k], s: fanS };
    const land = { px: fcx + o * 2, py: restY - k * 1.6, rot: 11, s: fanS };
    const landOver = { ...land, py: land.py + 6, rot: 13 };
    const upright = { px: fcx + o * 1.5, py: fanY - k * 1.2, rot: 0, s: fanS };
    const fan = { px: fcx, py: fanY, rot: o * 11, s: fanS };
    const [fs, fe] = fallWindows[k];
    const fanStart = fanStarts[k];
    const fanEnd = fanStart + 1.05;
    const frames = [[0, 0, start]];
    if (fs > 0) frames.push([fs, 0, start]);
    frames.push([fs + 0.12, 1, start, 'cubic-bezier(.36,0,.78,.62)']);
    frames.push([fe, 1, landOver, 'cubic-bezier(.22,.8,.3,1)']);
    frames.push([fe + 0.14, 1, land]);
    frames.push([2.2, 1, land, 'cubic-bezier(.25,.7,.25,1)']);
    frames.push([3.4, 1, upright]);
    frames.push([fanStart, 1, upright, 'cubic-bezier(.22,.86,.3,1)']);
    frames.push([fanEnd, 1, fan]);
    if (k === 2) {
      const preFlip = { px: fcx, py: preFlipY, rot: 0, s: preFlipS };
      const finalOver = { px: fcx, py: finalPivotY, rot: 0, s: sF * 1.012 };
      frames.push([5.75, 1, fan, 'cubic-bezier(.2,.78,.25,1)']);
      frames.push([6.65, 1, preFlip]);
      frames.push([8.2, 1, preFlip, 'cubic-bezier(.22,.8,.28,1)']);
      frames.push([9.0, 1, finalOver]);
      frames.push([9.2, 1, finalPose]);
      frames.push([10, 1, finalPose]);
    } else {
      const collapse = { px: fcx + o * 10, py: fanY - 12, rot: o * 4, s: fanS * 0.9 };
      const collapseEnd = 6.38 + Math.abs(o) * 0.05;
      frames.push([5.75, 1, fan, 'cubic-bezier(.4,0,.3,1)']);
      frames.push([collapseEnd, 0, collapse]);
      frames.push([10, 0, collapse]);
    }
    css.push(`@keyframes deckCard${k}{${frames.map(([t, o2, p, ease]) => frame(t, o2, p, ease)).join('')}}`);
  }
  css.push(
    `@media (prefers-reduced-motion: no-preference){` +
      `.card-pos{transform-box:view-box;transform-origin:0 0;animation-duration:10s;animation-fill-mode:both;animation-iteration-count:1;animation-timing-function:linear}` +
      [0, 1, 2, 3, 4].map((k) => `.deck-card-${k}{animation-name:deckCard${k}}`).join('') +
      `.flip-intro,.flip-loop{transform-box:fill-box;transform-origin:center}` +
      `.flip-intro{animation:flipIntro 10s linear 1 both}` +
      `.back-intro-vis{animation:introBackVis 10s linear 1 both}` +
      `.portrait-intro-vis{animation:introPortraitVis 10s linear 1 both}` +
      `.flip-loop{animation:loopFlip 6s linear 15s infinite both}` +
      `.portrait-loop-vis{animation:loopPortraitVis 6s linear 15s infinite both}` +
      `.back-loop-vis{animation:loopBackVis 6s linear 15s infinite both}` +
      `.hero-right{animation:heroReveal 10s linear 1 both}` +
      `@keyframes flipIntro{0%,67%{transform:scaleX(1);animation-timing-function:cubic-bezier(.55,0,.85,.4)}74%{transform:scaleX(.02);animation-timing-function:cubic-bezier(.15,.65,.3,1)}82%,100%{transform:scaleX(1)}}` +
      `@keyframes introBackVis{0%,73.9%{opacity:1}74%,100%{opacity:0}}` +
      `@keyframes introPortraitVis{0%,73.9%{opacity:0}74%,100%{opacity:1}}` +
      `@keyframes loopFlip{0%,5%{transform:scaleX(1);animation-timing-function:cubic-bezier(.55,0,.85,.4)}10%{transform:scaleX(.02);animation-timing-function:cubic-bezier(.15,.65,.3,1)}16%,21%{transform:scaleX(1);animation-timing-function:cubic-bezier(.55,0,.85,.4)}26%{transform:scaleX(.02);animation-timing-function:cubic-bezier(.15,.65,.3,1)}32%,100%{transform:scaleX(1)}}` +
      `@keyframes loopPortraitVis{0%,9.9%{opacity:1}10%,25.9%{opacity:0}26%,100%{opacity:1}}` +
      `@keyframes loopBackVis{0%,9.9%{opacity:0}10%,25.9%{opacity:1}26%,100%{opacity:0}}` +
      `@keyframes heroReveal{0%,82%{opacity:0}86%,100%{opacity:1}}` +
    `}`
  );
  card.css.push(css.join(''));

  const sides = [
    [0, -1, 'siPython', 'PY'],
    [4, 1, 'siLinux', 'LX'],
    [1, -1, 'siTypescript', 'TS'],
    [3, 1, 'siRust', 'RS'],
  ];
  for (const [k, side, iconKey, label] of sides) {
    card.add(devCardMarkup(k, side, iconKey, label, staticTransform));
  }
  card.add(
    `<g class="card-pos deck-card-2" transform="${staticTransform}">` +
      `<g class="flip-intro">` +
        `<g class="back-intro-vis"><use href="#cardBackArt"/></g>` +
        `<g class="portrait-intro-vis"><g class="flip-loop">` +
          `<g class="portrait-loop-vis"><use href="#portraitArt"/></g>` +
          `<g class="back-loop-vis" opacity="0"><use href="#cardBackArt"/></g>` +
        `</g></g>` +
      `</g>` +
    `</g>`
  );
}

function nameGrid(card, { nx0, ny0, nCell, nGap, T, baseDelay = 0 }) {
  const c = card.c;
  const L = c.levels;
  const name = (config.shortName || config.username).toUpperCase().slice(0, 8);
  const letters = [...name].map((ch) => PIXEL[ch] || PIXEL[' ']);
  const cols = letters.length * 5 + (letters.length - 1);
  const pad = 2;
  const nStep = nCell + nGap;
  const nameW = (cols + pad * 2) * nStep - nGap;
  const nameH = 7 * nStep - nGap;
  card.css.push(
    `@media (prefers-reduced-motion: no-preference){` +
      `@keyframes nl{0%,6%{fill:${L[1]};opacity:.5;transform:scale(.78);animation-timing-function:cubic-bezier(.22,.61,.36,1)}10%{fill:${L[4]};opacity:1;transform:scale(1.12)}14%,94%{fill:${L[4]};opacity:1;transform:scale(1)}97%,100%{fill:${L[1]};opacity:.5;transform:scale(.78)}}` +
      `.nl{animation:nl ${T}s cubic-bezier(.22,.61,.36,1) infinite both}` +
      `@keyframes sweep{0%,28%{opacity:0;transform:translateX(0);animation-timing-function:cubic-bezier(.22,.61,.36,1)}34%{opacity:.38}46%{transform:translateX(${nameW + 40}px);opacity:.3;animation-timing-function:cubic-bezier(.22,.61,.36,1)}52%,100%{opacity:0;transform:translateX(${nameW + 40}px)}}` +
      `.sweep{animation:sweep ${T}s cubic-bezier(.22,.61,.36,1) infinite both}` +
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
        const delay = r(baseDelay + 0.8 + (gx + pad) * 0.05);
        nameParts.push(
          `<rect class="nl" x="${r(x)}" y="${r(y)}" width="${nCell}" height="${nCell}" rx="${r(nCell * 0.22)}" fill="${L[4]}" style="animation-delay:${delay}s"/>`
        );
      } else {
        const roll = nrnd();
        const lvl = roll < 0.55 ? 0 : 1;
        const delay = r(baseDelay + 0.1 + ((gx + pad) * 0.03 + row * 0.012));
        nameParts.push(
          `<rect class="pop" x="${r(x)}" y="${r(y)}" width="${nCell}" height="${nCell}" rx="${r(nCell * 0.22)}" fill="${L[lvl]}" style="animation-delay:${delay}s"/>`
        );
      }
    }
  }
  card.defs.push(
    `<linearGradient id="sweepGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff5a6a" stop-opacity="0"/><stop offset="0.35" stop-color="#ff6b7a" stop-opacity="0.22"/><stop offset="0.5" stop-color="#ffe7e2" stop-opacity="0.34"/><stop offset="0.65" stop-color="#ff6b7a" stop-opacity="0.22"/><stop offset="1" stop-color="#ff5a6a" stop-opacity="0"/></linearGradient>`
  );
  card.add(nameParts.join(''));
  card.add(
    `<rect class="sweep" x="${r(nx0 - 20)}" y="${r(ny0 - 6)}" width="40" height="${r(nameH + 12)}" rx="6" fill="url(#sweepGrad)" opacity="0" style="animation-delay:${baseDelay}s"/>`
  );
  return { nameW, nameH };
}

async function headerCard(mode, photoUri) {
  const c = config.colors[mode];
  const T = 12;
  const card = new Card(1280, 760, mode);
  card.css.push(motion(T));

  // Left: 448px 2:3 card area (48,44)-(496,716) held by the Ace of Spades deck intro.
  buildHeroDeck(card, { fcx: 272, fcy: 380, finalW: 448, mobile: false, photoUri });

  // right: name + intro, vertically balanced with the portrait; revealed by the existing ZAID animation after the intro
  const nx = 536;
  const base = HERO_REVEAL_DELAY;
  card.add(`<g class="hero-right">`);
  card.add(card.text(nx, 166, '// whoami', { size: 16, fill: c.muted, ls: 0.5, cls: 'rise', style: `animation-delay:${r(base + 0.1)}s` }));
  nameGrid(card, { nx0: nx, ny0: 196, nCell: 14, nGap: 3, T, baseDelay: base });

  const lines = wrapText(config.role, 38, 2);
  lines.forEach((line, i) => {
    card.add(card.text(nx, 390 + i * 40, line, { size: 30, weight: 700, fill: c.text, cls: 'rise', style: `animation-delay:${r(base + 1.4 + i * 0.12)}s` }));
  });
  card.add(card.text(nx, 498, config.location, { size: 18, fill: c.muted, ls: 3, cls: 'rise', style: `animation-delay:${r(base + 1.7)}s` }));
  card.add(`<rect x="${nx}" y="514" width="12" height="12" rx="3" fill="${c.accent}" class="pop" style="animation-delay:${r(base + 1.9)}s"/>`);
  card.add(card.text(nx + 22, 526, `@${config.username}`, { size: 17, fill: c.muted, cls: 'rise', style: `animation-delay:${r(base + 1.95)}s` }));
  card.add(`</g>`);

  return { svg: await card.finish('Full portrait and introduction'), w: 1280, h: 760 };
}

async function headerMobileCard(mode, photoUri) {
  const c = config.colors[mode];
  const T = 12;
  const card = new Card(640, 1040, mode);
  card.css.push(motion(T));

  // stacked layout for narrow screens: 384x576 card area (128,44)-(512,620) held by the Ace of Spades deck intro
  buildHeroDeck(card, { fcx: 320, fcy: 332, finalW: 384, mobile: true, photoUri });

  const base = HERO_REVEAL_DELAY;
  card.add(`<g class="hero-right">`);
  card.add(card.text(320, 674, '// whoami', { size: 15, fill: c.muted, ls: 0.5, anchor: 'middle', cls: 'rise', style: `animation-delay:${r(base + 0.1)}s` }));
  nameGrid(card, { nx0: 125.5, ny0: 696, nCell: 12, nGap: 2.5, T, baseDelay: base });

  const lines = wrapText(config.role, 34, 2);
  lines.forEach((line, i) => {
    card.add(card.text(320, 858 + i * 36, line, { size: 27, weight: 700, fill: c.text, anchor: 'middle', cls: 'rise', style: `animation-delay:${r(base + 1.4 + i * 0.12)}s` }));
  });
  card.add(card.text(320, 952, config.location, { size: 19, fill: c.muted, ls: 2.5, anchor: 'middle', cls: 'rise', style: `animation-delay:${r(base + 1.7)}s` }));
  const handle = `@${config.username}`;
  const handleW = handle.length * 10.4;
  const hx = (640 - (12 + 10 + handleW)) / 2;
  card.add(`<rect x="${r(hx)}" y="974" width="12" height="12" rx="3" fill="${c.accent}" class="pop" style="animation-delay:${r(base + 1.9)}s"/>`);
  card.add(card.text(r(hx + 22), 986, handle, { size: 17, fill: c.muted, cls: 'rise', style: `animation-delay:${r(base + 1.95)}s` }));
  card.add(`</g>`);

  return { svg: await card.finish('Full portrait and introduction'), w: 640, h: 1040 };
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

  const year = new Date(data.fetchedAt || Date.now()).getUTCFullYear();
  const dateRange = `${year}-01-01 to ${year}-12-31`;
  card.add(card.text(606, 44, dateRange, { size: 11, fill: c.muted, anchor: 'end' }));
  if (isSample) sampleLabel(card, 606, 44);

  const s = data.stats;
  const items = [
    { label: 'Total\nContributions', value: s.totalContributions },
    { label: 'Pull\nRequests', value: s.prs },
    { label: 'Issues', value: s.issues },
    { label: 'Stars', value: s.stars },
    { label: 'Public\nRepos', value: s.repos },
  ];
  const maxVal = Math.max(1, ...items.map((i) => i.value));
  const maxBlocks = 7;
  const block = 22;
  const bGap = 3;
  const bStep = block + bGap;
  const baseY = 300;

  // Fixed 5-column grid over the inner area (24px horizontal padding each side).
  const pad = 24;
  const innerW = 630 - 2 * pad;
  const colGap = 20;
  const colW = (innerW - 4 * colGap) / 5;
  const colStep = colW + colGap;
  const x0 = pad;

  // Labels all start at the same vertical position; room reserved for two lines.
  const labelStartY = baseY + 34;
  const labelLineHeight = 18;

  items.forEach((item, i) => {
    const cx = r(x0 + i * colStep + colW / 2);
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
    const topBarY = blocks > 0 ? baseY - blocks * bStep + bGap : baseY;
    const numY = topBarY - 26;
    colParts.push(
      card.text(cx, numY, String(item.value), { size: 26, weight: 700, fill: c.text, anchor: 'middle', cls: 'rise', style: `animation-delay:${r(0.3 + i * 0.2 + blocks * 0.09)}s` })
    );

    // Intentionally broken two-line labels; every label starts at labelStartY.
    const labelLines = item.label.split('\n');
    labelLines.forEach((line, lineIdx) => {
      colParts.push(
        card.text(cx, labelStartY + lineIdx * labelLineHeight, line, { size: 12, fill: c.muted, anchor: 'middle', cls: 'rise', style: `animation-delay:${r(0.45 + i * 0.2 + lineIdx * 0.1)}s` })
      );
    });
    card.add(colParts.join(''));
  });

  return { svg: await card.finish('GitHub stats: commit contributions, pull requests, issues, stars and public repositories'), w: 630, h: 390 };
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
      `@keyframes hot{0%,2%{opacity:.28;transform:scale(.72)}6%{opacity:1;transform:scale(1.45)}10%,96%{opacity:1;transform:scale(1)}98%,100%{opacity:.28;transform:scale(.72)}}` +
        `.hot{animation:hot ${T}s linear infinite both}`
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
  const year = new Date(data.fetchedAt || Date.now()).getUTCFullYear();
  const panels = [
    { label: 'Total Contributions (all types)', value: String(data.contributions.total), sub: `${days[0]?.date || ''} to ${days[days.length - 1]?.date || ''}  •  ${year}` },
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

  return { svg: await card.finish('Contribution graph with total contributions (all types), current streak and longest streak'), w: 1280, h: 380 };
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
    stats: { totalContributions: 164, prs: 9, issues: 6, stars: 14, repos: 24 },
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

function headerPic(alt) {
  return (
    `<picture>\n` +
    `  <source media="${MOBILE_HEADER_QUERY} and (prefers-color-scheme: dark)" srcset="profile/cards/header-mobile-dark.svg">\n` +
    `  <source media="${MOBILE_HEADER_QUERY}" srcset="profile/cards/header-mobile-light.svg">\n` +
    `  <source media="(prefers-color-scheme: dark)" srcset="profile/cards/header-dark.svg">\n` +
    `  <img src="profile/cards/header-light.svg" width="100%" alt="${esc(alt)}">\n</picture>`
  );
}

function buildReadme() {
  const a = cardFiles;
  const center = (s) => `<p align="center">\n${s}\n</p>`;
  const parts = [];
  parts.push('<!-- Red LED dot-matrix portrait asset: assets/zaid-dot-portrait.png (embedded into the hero cards for reliable GitHub rendering) -->');
  parts.push('');
  parts.push(headerPic(a.header.alt));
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
  .readme picture { display: block; }
  @media (max-width: 520px) {
    header.bar { flex-wrap: wrap; gap: 10px 12px; padding: 12px 16px; }
    header.bar span { display: none; }
    header.bar h1 { font-size: 14px; }
    .modes { margin-left: 0; width: 100%; }
    .modes button { flex: 1; }
  }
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
    const img = (c) => {
      if (c.name === 'header') {
        return `<picture><source media="${MOBILE_HEADER_QUERY}" srcset="profile/cards/header-mobile-${mode}.svg"><img src="profile/cards/header-${mode}.svg" style="width:${c.w}" alt="${esc(c.alt)}"></picture>`;
      }
      return `<img src="profile/cards/${c.name}-${mode}.svg" style="width:${c.w}" alt="${esc(c.alt)}">`;
    };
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
const photoUri = `data:image/png;base64,${(await portraitData()).toString('base64')}`;

const alts = {
  header: `${config.shortName} - cinematic Ace of Spades card intro with red LED dot-matrix portrait and introduction`,
  about: 'Git log of recent work and learning',
  stack: `Tools: ${config.stack.join(', ')}`,
  stats: 'GitHub stats: commit contributions, pull requests, issues, stars and public repositories',
  languages: 'Most used languages by code size',
  streak: 'Contribution graph with total contributions (all types), current streak and longest streak',
  'projects-heading': 'Projects',
  footer: 'git push origin main - Everything up-to-date',
};

const builders = [
  ['header', (m) => headerCard(m, photoUri)],
  ['header-mobile', (m) => headerMobileCard(m, photoUri)],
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
