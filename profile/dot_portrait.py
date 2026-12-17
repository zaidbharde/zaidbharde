#!/usr/bin/env python3
"""Build the red LED dot-matrix hero portrait from profile/portrait.jpg.

Deterministic pipeline: OpenCV for photo processing, Pillow for round LED
rendering. The original photo is the only source of shape and identity.

Usage: python3 profile/dot_portrait.py
Output: assets/zaid-dot-portrait.png (2:3, 1024x1536)
"""
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
SRC = HERE / "portrait.jpg"
OUT = HERE.parent / "assets" / "zaid-dot-portrait.png"

# Output size (2:3, same composition as the source photo)
OUT_W, OUT_H = 1024, 1536
COLS = 96
ROWS = round(COLS * OUT_H / OUT_W)
SS = 3  # supersampling factor for crisp round dots

# LED palette: deep burgundy shadows -> crimson mids -> bright red ->
# controlled warm orange-red highlights.
STOPS = [
    (0.00, (20, 4, 7)),
    (0.10, (54, 5, 8)),
    (0.22, (118, 8, 11)),
    (0.36, (190, 12, 13)),
    (0.50, (238, 20, 15)),
    (0.62, (255, 42, 22)),
    (0.74, (255, 72, 32)),
    (0.82, (255, 106, 46)),
    (0.88, (255, 138, 64)),
    (0.93, (255, 168, 88)),
    (0.97, (255, 194, 112)),
    (1.00, (255, 214, 136)),
]

# Soft subject outline (source-pixel coordinates) keeps the lifted tones on the
# face and uniform, and holds the backdrop folds in deep burgundy.
SUBJECT_POLY = [
    (0, 860), (25, 800), (105, 760), (180, 705), (235, 655), (285, 605),
    (335, 560), (385, 525), (315, 425), (275, 360), (240, 280), (222, 180),
    (236, 100), (282, 45), (350, 10), (450, -10), (540, 8), (612, 44),
    (672, 95), (712, 170), (730, 260), (726, 360), (702, 432), (662, 505),
    (605, 560), (665, 545), (760, 555), (850, 548), (940, 555), (1024, 560),
    (1024, 1536), (0, 1536),
]
BG_GRID_FACTOR = 0.18


def ramp(t):
    """Interpolate the LED palette for a 0..1 brightness value."""
    t = float(np.clip(t, 0.0, 1.0))
    for i in range(len(STOPS) - 1):
        t0, c0 = STOPS[i]
        t1, c1 = STOPS[i + 1]
        if t <= t1:
            f = (t - t0) / (t1 - t0)
            return tuple(int(round(c0[k] + (c1[k] - c0[k]) * f)) for k in range(3))
    return STOPS[-1][1]


def build():
    bgr = cv2.imread(str(SRC), cv2.IMREAD_COLOR)
    if bgr is None:
        raise FileNotFoundError(f"Could not read {SRC}")
    h, w = bgr.shape[:2]
    assert abs(w / h - 2 / 3) < 0.01, f"source must be 2:3, got {w}x{h}"

    # ---- OpenCV photo processing (identity from the original pixels only) ----
    gray_u8 = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    gray = gray_u8.astype(np.float32) / 255.0

    # Local shadow/midtone lift for eyes, beard, glasses and embroidery.
    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8)).apply(gray_u8).astype(np.float32) / 255.0
    lc = 0.70 * gray + 0.30 * clahe

    # Fine and medium local contrast to keep facial edges and gold trim crisp.
    fine = cv2.GaussianBlur(lc, (0, 0), 1.1)
    mid = cv2.GaussianBlur(lc, (0, 0), 10.0)
    enh = np.clip(lc + 0.72 * (lc - fine) + 0.20 * (lc - mid), 0.0, 1.0)

    # Tone curve: dark anchor keeps the drape/background burgundy; midtones
    # lift for face readability; soft shoulder protects highlights.
    lo, hi = 0.060, 0.94
    t = np.clip((enh - lo) / (hi - lo), 0.0, 1.0)
    t = np.power(t, 0.58)
    knee = 0.94
    t = np.where(t > knee, knee + (t - knee) * 0.85, t)

    # Sample each LED cell from a 5x5 sub-grid. Blend the mean with a bright
    # percentile so thin glasses frames, chains and embroidery survive.
    SUB = 5
    big = cv2.resize(t, (COLS * SUB, ROWS * SUB), interpolation=cv2.INTER_AREA)
    cells = big.reshape(ROWS, SUB, COLS, SUB).transpose(0, 2, 1, 3).reshape(ROWS, COLS, SUB * SUB)
    cell_mean = cells.mean(axis=2)
    cell_hi = np.percentile(cells, 94, axis=2)
    grid = np.clip(0.68 * cell_mean + 0.32 * cell_hi, 0.0, 1.0)

    # Controlled cell-level local contrast makes thin metal frames, chain
    # links and embroidery read clearly against bright skin or cloth.
    grid_blur = cv2.GaussianBlur(grid.astype(np.float32), (0, 0), 0.9)
    grid = np.clip(grid + 0.65 * (grid - grid_blur), 0.0, 1.0)

    # Soft subject mask: keep the backdrop dark while face and uniform stay lit.
    mask = np.zeros((h, w), dtype=np.uint8)
    cv2.fillPoly(mask, [np.array(SUBJECT_POLY, dtype=np.int32)], 255)
    mask = cv2.GaussianBlur(mask, (0, 0), 22).astype(np.float32) / 255.0
    cell_mask = cv2.resize(mask, (COLS, ROWS), interpolation=cv2.INTER_AREA)
    grid = grid * (BG_GRID_FACTOR + (1.0 - BG_GRID_FACTOR) * cell_mask)

    # ---- Pillow rendering ----
    # Deep burgundy panel background with a subtle vignette.
    yy = np.linspace(0, 1, OUT_H * SS, dtype=np.float32)[:, None]
    xx = np.linspace(0, 1, OUT_W * SS, dtype=np.float32)[None, :]
    vig = 1.0 - 0.42 * np.sqrt(((xx - 0.44) * 1.15) ** 2 + ((yy - 0.38) * 0.95) ** 2)
    vig = np.clip(vig, 0.0, 1.0)
    bg = np.zeros((OUT_H * SS, OUT_W * SS, 3), dtype=np.float32)
    bg[:, :, 0] = 23 * vig + 6
    bg[:, :, 1] = 5 * vig + 2
    bg[:, :, 2] = 6 * vig + 2
    base = Image.fromarray(np.clip(bg, 0, 255).astype(np.uint8), "RGB")
    glow = Image.new("RGB", base.size, (0, 0, 0))
    bdraw = ImageDraw.Draw(base)
    gdraw = ImageDraw.Draw(glow)

    pitch = OUT_W * SS / COLS
    hole_dark = (14, 3, 4)

    for row in range(ROWS):
        cy = (row + 0.5) * pitch
        for col in range(COLS):
            cx = (col + 0.5) * pitch
            v = float(grid[row, col])
            color = ramp(v)

            if v < 0.075:
                # Faint ambient burgundy dots keep the panel grid without noise.
                r = pitch * 0.215
                dim = tuple(int(round(c * 0.72)) for c in color)
                bdraw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=dim)
                continue

            # Consistent round LED size with a small tonal grow; never overlaps.
            r = pitch * (0.320 + 0.150 * (v ** 0.55))
            box = [cx - r, cy - r, cx + r, cy + r]
            bdraw.ellipse(box, fill=color)

            # Round LED lens: bright outer ring with a dark center.
            inner = r * 0.37
            centre = tuple(int(round(hole_dark[k] + (color[k] - hole_dark[k]) * 0.22)) for k in range(3))
            bdraw.ellipse([cx - inner, cy - inner, cx + inner, cy + inner], fill=centre)

            # Restrained bloom from brighter LEDs only.
            if v > 0.30:
                gcol = tuple(int(c * min(0.82, (v - 0.22) * 1.05)) for c in color)
                gr = r * 1.12
                gdraw.ellipse([cx - gr, cy - gr, cx + gr, cy + gr], fill=gcol)

    # Downsample the crisp dot layer, then add a soft two-stage LED bloom.
    base = base.resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)
    tight = glow.filter(ImageFilter.GaussianBlur(radius=1.0 * SS)).resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)
    wide = glow.filter(ImageFilter.GaussianBlur(radius=5.0 * SS)).resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)

    b = np.asarray(base, dtype=np.float32) / 255.0
    gt = np.asarray(tight, dtype=np.float32) / 255.0
    gw = np.asarray(wide, dtype=np.float32) / 255.0
    b = 1.0 - (1.0 - b) * (1.0 - np.clip(gt * 0.32 + gw * 0.18, 0.0, 1.0))
    out = Image.fromarray(np.clip(b * 255, 0, 255).astype(np.uint8), "RGB")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    out_q = out.quantize(colors=192, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    out_q.save(OUT, optimize=True)
    print(f"Wrote {OUT} ({OUT_W}x{OUT_H}, {OUT.stat().st_size} bytes)")


if __name__ == "__main__":
    build()
