#!/usr/bin/env python3
"""Build the red LED dot-matrix hero portrait from profile/portrait.jpg.

Usage: python3 profile/dot_portrait.py
Output: assets/zaid-dot-portrait.png (2:3, 720x1080)
"""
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
SS = 3  # supersampling factor for crisp dots
MID_LIFT = 0.085  # subtle midtone lift, deep shadows and highlights stay anchored

# Clean red LED palette: deep burgundy -> crimson -> bright red -> warm highlight
STOPS = [
    (0.00, (24, 6, 9)),
    (0.12, (48, 7, 11)),
    (0.28, (90, 9, 14)),
    (0.48, (152, 12, 18)),
    (0.68, (208, 18, 24)),
    (0.84, (248, 40, 44)),
    (0.94, (255, 76, 73)),
    (1.00, (255, 116, 110)),
]
WARM_ACCENT = (255, 124, 80)  # small warm orange-red accents on gold trim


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


def build():
    src = Image.open(SRC).convert("RGB")
    w, h = src.size
    assert abs(w / h - 2 / 3) < 0.01, f"source must be 2:3, got {w}x{h}"

    # Luminance with local contrast to keep glasses, beard and gold trim crisp
    gray = np.asarray(src, dtype=np.float32)
    lum = 0.299 * gray[:, :, 0] + 0.587 * gray[:, :, 1] + 0.114 * gray[:, :, 2]
    lum_img = Image.fromarray(np.clip(lum, 0, 255).astype(np.uint8))
    lum_img = lum_img.filter(ImageFilter.UnsharpMask(radius=1.6, percent=85, threshold=2))
    lum_img = lum_img.filter(ImageFilter.UnsharpMask(radius=14, percent=28, threshold=1))
    lum = np.asarray(lum_img, dtype=np.float32) / 255.0

    # Tone curve: keep the face in the crimson range and hold the highlights
    # for metal trim, so facial features and glasses stay readable.
    lo, hi = 0.02, 0.88
    t = np.clip((lum - lo) / (hi - lo), 0.0, 1.0)
    t = np.power(t, 1.02)
    # gentle contrast curve
    t = np.clip(t - 0.06 * np.sin(2 * np.pi * t), 0.0, 1.0)

    # Sample each LED cell from a 4x4 sub-grid. Blend the mean with a bright
    # percentile so thin highlights (glasses frames, jewelry) survive.
    SUB = 4
    tone_img = Image.fromarray(np.clip(t * 255, 0, 255).astype(np.uint8))
    big = np.asarray(tone_img.resize((COLS * SUB, ROWS * SUB), Image.Resampling.LANCZOS), dtype=np.float32) / 255.0
    cells = big.reshape(ROWS, SUB, COLS, SUB).transpose(0, 2, 1, 3).reshape(ROWS, COLS, SUB * SUB)
    cell_mean = cells.mean(axis=2)
    cell_hi = np.percentile(cells, 88, axis=2)
    grid = np.clip(0.68 * cell_mean + 0.32 * cell_hi, 0.0, 1.0)

    # Subtle midtone lift only: zero at pure black, negligible in deep shadows
    # and highlights, about +12% in the middle.
    bump = np.power(np.clip(4.0 * grid * (1.0 - grid), 0.0, 1.0), 1.4)
    grid = np.clip(grid + MID_LIFT * bump, 0.0, 1.0)

    # Gold/warm trim signal from the original photo for restrained accents
    small = np.asarray(src.resize((COLS, ROWS), Image.Resampling.BOX), dtype=np.float32)
    gold = np.clip((((small[:, :, 0] + small[:, :, 1]) / 2.0) - small[:, :, 2]) / 135.0, 0.0, 1.0)
    gold_trim = np.clip((gold - 0.55) / 0.35, 0.0, 1.0)

    # dark burgundy panel background with a subtle vignette
    bg = np.zeros((OUT_H * SS, OUT_W * SS, 3), dtype=np.float32)
    yy = np.linspace(0, 1, OUT_H * SS)[:, None]
    xx = np.linspace(0, 1, OUT_W * SS)[None, :]
    vig = 1.0 - 0.4 * np.sqrt((xx - 0.45) ** 2 * 1.2 + (yy - 0.42) ** 2)
    bg[:, :, 0] = 30 * vig + 8
    bg[:, :, 1] = 8 * vig + 2
    bg[:, :, 2] = 11 * vig + 3
    base = Image.fromarray(np.clip(bg, 0, 255).astype(np.uint8), "RGB")

    # Draw layers at supersampled size
    pitch = OUT_W * SS / COLS
    glow = Image.new("RGB", base.size, (0, 0, 0))
    bdraw = ImageDraw.Draw(base)
    gdraw = ImageDraw.Draw(glow)

    for row in range(ROWS):
        cy = (row + 0.5) * pitch
        for col in range(COLS):
            cx = (col + 0.5) * pitch
            v = float(grid[row, col])
            # dot size carries tone; dark areas stay as tiny dim LEDs
            r = pitch * (0.045 + 0.34 * (v ** 0.78))
            color = ramp(v)
            # dim ambient dots so the background reads as a panel, not empty
            if v < 0.10:
                color = tuple(int(c * 0.5) for c in color)
            # small warm orange-red accents on bright gold trim only
            if v > 0.62:
                wf = min(1.0, (v - 0.62) / 0.32) * gold_trim[row, col] * 0.22
                color = mix(color, WARM_ACCENT, wf)
            box = [cx - r, cy - r, cx + r, cy + r]
            bdraw.ellipse(box, fill=color)
            # LED lens highlight on brighter dots
            if v > 0.30:
                inner = r * 0.5
                hi = lighten(color, 0.22 * min(1.0, (v - 0.30) / 0.55))
                bdraw.ellipse([cx - inner, cy - inner, cx + inner, cy + inner], fill=hi)
            # bloom source: only brighter dots glow
            if v > 0.18:
                gcol = tuple(int(c * min(1.0, (v - 0.12) * 1.15)) for c in color)
                gr = r * 1.18
                gdraw.ellipse([cx - gr, cy - gr, cx + gr, cy + gr], fill=gcol)

    # Downsample the crisp dot layer
    base = base.resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)
    # Two-stage LED bloom: tight halo + wide haze
    tight = glow.filter(ImageFilter.GaussianBlur(radius=1.1 * SS)).resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)
    wide = glow.filter(ImageFilter.GaussianBlur(radius=5.5 * SS)).resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)

    b = np.asarray(base, dtype=np.float32) / 255.0
    gt = np.asarray(tight, dtype=np.float32) / 255.0
    gw = np.asarray(wide, dtype=np.float32) / 255.0
    # screen blend the glow onto the dots
    b = 1.0 - (1.0 - b) * (1.0 - np.clip(gt * 0.55 + gw * 0.38, 0, 1))
    out = Image.fromarray(np.clip(b * 255, 0, 255).astype(np.uint8), "RGB")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    # adaptive palette keeps the PNG compact for README loads
    out_q = out.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    out_q.save(OUT, optimize=True)
    print(f"Wrote {OUT} ({OUT_W}x{OUT_H}, {OUT.stat().st_size} bytes)")


if __name__ == "__main__":
    build()
