#!/usr/bin/env python3
"""Build the red LED dot-matrix hero portrait from profile/portrait.jpg.

Usage: python3 profile/dot_portrait.py
Output: assets/zaid-dot-portrait.png (2:3, 720x1080)
"""
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
SRC = HERE / "portrait.jpg"
OUT = HERE.parent / "assets" / "zaid-dot-portrait.png"

# Output size (2:3, same composition as the source photo)
OUT_W, OUT_H = 720, 1080
COLS = 128
ROWS = round(COLS * OUT_H / OUT_W)
SS = 3  # supersampling factor for crisp circular dots

# Richer red LED palette: deep burgundy -> crimson -> LED red -> warm highlight
STOPS = [
    (0.00, (28, 8, 13)),
    (0.10, (54, 11, 19)),
    (0.22, (101, 21, 31)),    # #65151F deep burgundy
    (0.40, (172, 27, 41)),
    (0.58, (230, 35, 50)),
    (0.74, (255, 48, 63)),    # #FF303F bright crimson
    (0.88, (255, 69, 69)),    # #FF4545 LED red
    (1.00, (255, 119, 112)),  # #FF7770 warm red highlight
]
WARM_HI = (255, 140, 88)  # warm orange-red for gold trim and metal


def ramp(t):
    """Interpolate the red palette for a 0..1 brightness value."""
    t = float(np.clip(t, 0.0, 1.0))
    for i in range(len(STOPS) - 1):
        t0, c0 = STOPS[i]
        t1, c1 = STOPS[i + 1]
        if t <= t1:
            f = (t - t0) / (t1 - t0)
            return tuple(int(round(c0[k] + (c1[k] - c0[k]) * f)) for k in range(3))
    return STOPS[-1][1]


def lighten(rgb, f):
    return tuple(int(round(255 - (255 - c) * (1 - f))) for c in rgb)


def mix(a, b, f):
    return tuple(int(round(a[k] + (b[k] - a[k]) * f)) for k in range(3))


def flood_background(bg_like):
    """Flood fill background-like cells from the image border."""
    rows, cols = bg_like.shape
    seen = np.zeros_like(bg_like, dtype=bool)
    stack = []
    for x in range(cols):
        for y in (0, rows - 1):
            if bg_like[y, x] and not seen[y, x]:
                seen[y, x] = True
                stack.append((y, x))
    for y in range(rows):
        for x in (0, cols - 1):
            if bg_like[y, x] and not seen[y, x]:
                seen[y, x] = True
                stack.append((y, x))
    while stack:
        y, x = stack.pop()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < rows and 0 <= nx < cols and not seen[ny, nx] and bg_like[ny, nx]:
                seen[ny, nx] = True
                stack.append((ny, nx))
    return seen


def build():
    src = Image.open(SRC).convert("RGB")
    w, h = src.size
    assert abs(w / h - 2 / 3) < 0.01, f"source must be 2:3, got {w}x{h}"

    arr = np.asarray(src, dtype=np.float32)
    r_ch = arr[:, :, 0]
    g_ch = arr[:, :, 1]
    b_ch = arr[:, :, 2]

    # Luminance with local contrast to keep eyes, glasses, beard and trim crisp
    lum = 0.299 * r_ch + 0.587 * g_ch + 0.114 * b_ch
    lum_img = Image.fromarray(np.clip(lum, 0, 255).astype(np.uint8))
    lum_img = lum_img.filter(ImageFilter.UnsharpMask(radius=1.4, percent=120, threshold=1))
    lum_img = lum_img.filter(ImageFilter.UnsharpMask(radius=10, percent=58, threshold=0))
    l = np.asarray(lum_img, dtype=np.float32) / 255.0

    # Tone curve from the original photo: lift shadows and midtones strongly,
    # then compress highlights so eyes, glasses and skin keep their detail.
    lo, hi = 0.008, 0.95
    t = np.clip((l - lo) / (hi - lo), 0.0, 1.0)
    t = np.power(t, 0.34)
    knee = 0.56
    t = np.where(t > knee, knee + (t - knee) * 0.68, t)

    # Sample each LED cell from a 4x4 sub-grid. Blend the mean with a bright
    # percentile so thin highlights (glasses frames, jewelry) survive.
    SUB = 4
    tone_img = Image.fromarray(np.clip(t * 255, 0, 255).astype(np.uint8))
    big = np.asarray(tone_img.resize((COLS * SUB, ROWS * SUB), Image.Resampling.LANCZOS), dtype=np.float32) / 255.0
    cells = big.reshape(ROWS, SUB, COLS, SUB).transpose(0, 2, 1, 3).reshape(ROWS, COLS, SUB * SUB)
    cell_mean = cells.mean(axis=2)
    cell_hi = np.percentile(cells, 94, axis=2)
    grid = np.clip(0.58 * cell_mean + 0.42 * cell_hi, 0.0, 1.0)

    # Cell color averages (for background isolation and warm gold detection)
    rgb_small = np.asarray(src.resize((COLS, ROWS), Image.Resampling.BOX), dtype=np.float32)
    cr, cg, cb = rgb_small[:, :, 0], rgb_small[:, :, 1], rgb_small[:, :, 2]
    cell_lum = 0.299 * cr + 0.587 * cg + 0.114 * cb
    bg_like = (cr > 1.45 * cg) & (cr > 1.28 * cb) & (cell_lum < 120)
    bg_mask = flood_background(bg_like)

    # Gold/warm trim signal (high red+green, low blue) for orange-red highlights
    gold = np.clip((((cr + cg) / 2.0) - cb) / 135.0, 0.0, 1.0) * (~bg_mask)
    gold_trim = np.clip((gold - 0.50) / 0.40, 0.0, 1.0)
    # Brighten metal trim a little more so the ceremonial outfit stands out
    grid = np.clip(grid + 0.12 * gold_trim * np.clip((grid - 0.42) / 0.30, 0.0, 1.0), 0.0, 1.0)
    # Keep the backdrop dark burgundy while lifting the subject's shadows
    tone = np.where(bg_mask, np.clip(grid * 0.55, 0.0, 0.36), grid)

    # Dark burgundy panel background with a subtle vignette
    yy = np.linspace(0, 1, OUT_H * SS)[:, None]
    xx = np.linspace(0, 1, OUT_W * SS)[None, :]
    vig = 1.0 - 0.4 * np.sqrt((xx - 0.45) ** 2 * 1.2 + (yy - 0.42) ** 2)
    bg = np.zeros((OUT_H * SS, OUT_W * SS, 3), dtype=np.float32)
    bg[:, :, 0] = 30 * vig + 8
    bg[:, :, 1] = 8 * vig + 2
    bg[:, :, 2] = 12 * vig + 3
    base = Image.fromarray(np.clip(bg, 0, 255).astype(np.uint8), "RGB")

    # Draw layers at supersampled size
    pitch = OUT_W * SS / COLS
    glow = Image.new("RGB", base.size, (0, 0, 0))
    bdraw = ImageDraw.Draw(base)
    gdraw = ImageDraw.Draw(glow)
    rng = random.Random(20261216)

    for row in range(ROWS):
        cy = (row + 0.5) * pitch
        for col in range(COLS):
            cx = (col + 0.5) * pitch
            v = float(tone[row, col])
            is_bg = bool(bg_mask[row, col])
            # subtle per-dot LED brightness and size variation
            jb = 1.0 + rng.uniform(-0.055, 0.055)
            jr = 1.0 + rng.uniform(-0.04, 0.04)

            # dot size carries tone; extra base size keeps dark details visible
            r = pitch * (0.12 + 0.275 * (v ** 0.76)) * jr
            color = ramp(np.clip(v * jb, 0.0, 1.0))
            # warm orange-red highlights on gold trim and bright metal
            if not is_bg and v > 0.55:
                wf = min(1.0, (v - 0.55) / 0.35) * gold_trim[row, col] * 0.58
                color = mix(color, WARM_HI, wf)
            if is_bg:
                r *= 0.75
                color = tuple(int(c * 0.85) for c in color)
            else:
                color = tuple(int(np.clip(c * jb, 0, 255)) for c in color)

            box = [cx - r, cy - r, cx + r, cy + r]
            bdraw.ellipse(box, fill=color)
            # LED lens highlight on brighter dots
            if v > 0.30:
                inner = r * 0.5
                hi = lighten(color, 0.22 * min(1.0, (v - 0.30) / 0.55))
                bdraw.ellipse([cx - inner, cy - inner, cx + inner, cy + inner], fill=hi)
            # restrained bloom source: only brighter dots glow
            if not is_bg and v > 0.26:
                gcol = tuple(int(c * min(1.0, (v - 0.18) * 1.05)) for c in color)
                gr = r * 1.15
                gdraw.ellipse([cx - gr, cy - gr, cx + gr, cy + gr], fill=gcol)

    # Downsample the crisp dot layer
    base = base.resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)
    # Soft LED bloom, kept subtle so dots and details stay sharp
    tight = glow.filter(ImageFilter.GaussianBlur(radius=1.1 * SS)).resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)
    wide = glow.filter(ImageFilter.GaussianBlur(radius=5.5 * SS)).resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)

    b = np.asarray(base, dtype=np.float32) / 255.0
    gt = np.asarray(tight, dtype=np.float32) / 255.0
    gw = np.asarray(wide, dtype=np.float32) / 255.0
    b = 1.0 - (1.0 - b) * (1.0 - np.clip(gt * 0.38 + gw * 0.24, 0, 1))
    out = Image.fromarray(np.clip(b * 255, 0, 255).astype(np.uint8), "RGB")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    # adaptive palette keeps the PNG compact for README loads
    out_q = out.quantize(colors=96, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    out_q.save(OUT, optimize=True)
    print(f"Wrote {OUT} ({OUT_W}x{OUT_H}, {OUT.stat().st_size} bytes)")


if __name__ == "__main__":
    build()
