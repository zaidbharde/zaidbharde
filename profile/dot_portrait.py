#!/usr/bin/env python3
"""Render the original photograph as a red LED dot matrix.

OpenCV derives luminance and local contrast only from profile/portrait.jpg;
Pillow only draws regular circular LED cells. No face is reconstructed.

Usage:
  python3 profile/dot_portrait.py
  python3 profile/dot_portrait.py --all-variants
  python3 profile/dot_portrait.py --variant detail --output /tmp/detail.png
"""
from __future__ import annotations

import argparse
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
SRC = HERE / "portrait.jpg"
OUT = HERE.parent / "assets" / "zaid-dot-portrait.png"
OUT_W, OUT_H = 1200, 1800
SS = 3

# All variants use the same source and palette. "clarity" is selected after
# reduced-size review because it preserves thin dark facial detail cleanly.
VARIANTS = {
    "balanced": {"cols": 144, "clahe": 1.8, "face_detail": 0.34, "edge": 0.18, "radius": 0.345},
    "clarity": {"cols": 144, "clahe": 2.0, "face_detail": 0.48, "edge": 0.27, "radius": 0.335},
    "detail": {"cols": 156, "clahe": 2.1, "face_detail": 0.54, "edge": 0.31, "radius": 0.315},
}
STOPS = [
    (0.00, (18, 3, 5)), (0.10, (48, 4, 7)), (0.22, (105, 7, 10)),
    (0.38, (172, 11, 13)), (0.54, (226, 20, 17)), (0.68, (255, 54, 28)),
    (0.82, (255, 112, 58)), (0.93, (255, 166, 90)), (1.00, (255, 211, 136)),
]


def palette(values: np.ndarray) -> np.ndarray:
    """Map luminance to the LED palette without dithering."""
    positions = np.array([p for p, _ in STOPS], dtype=np.float32)
    colors = np.array([c for _, c in STOPS], dtype=np.float32)
    result = np.empty(values.shape + (3,), dtype=np.uint8)
    for channel in range(3):
        result[..., channel] = np.interp(values, positions, colors[:, channel]).round().astype(np.uint8)
    return result


def face_mask(width: int, height: int) -> np.ndarray:
    """Soft tonal weighting around the photographed face, never a face edit."""
    mask = np.zeros((height, width), dtype=np.float32)
    cv2.ellipse(mask, (int(width * 0.47), int(height * 0.235)),
                (int(width * 0.245), int(height * 0.205)), 0, 0, 360, 1.0, -1)
    return cv2.GaussianBlur(mask, (0, 0), width * 0.025)


def process_photo(bgr: np.ndarray, config: dict[str, float]) -> np.ndarray:
    """Use local contrast to separate original eyes, glasses, beard and jaw."""
    gray_u8 = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    gray = gray_u8.astype(np.float32) / 255.0
    clahe = cv2.createCLAHE(clipLimit=config["clahe"], tileGridSize=(12, 12)).apply(gray_u8).astype(np.float32) / 255.0
    fmask = face_mask(gray.shape[1], gray.shape[0])

    # CLAHE is strongest only in the face: broad lighting stays natural while
    # fine facial features do not collapse during cell sampling.
    local_weight = 0.22 + config["face_detail"] * fmask
    local = gray * (1.0 - local_weight) + clahe * local_weight
    fine = cv2.GaussianBlur(local, (0, 0), 1.0)
    medium = cv2.GaussianBlur(local, (0, 0), 8.0)
    detail = (local - fine) * config["edge"] + (local - medium) * 0.14
    enhanced = np.clip(local + detail * (0.65 + 0.65 * fmask), 0.0, 1.0)

    # Lift shadows/midtones but compress highlights so facial planes and
    # uniform embroidery remain separately readable.
    lifted = np.where(enhanced < 0.62, np.power(enhanced, 0.76), enhanced)
    return np.clip(0.78 * lifted + 0.22 * enhanced, 0.0, 1.0)


def sample_cells(luminance: np.ndarray, cols: int) -> np.ndarray:
    """Area sampling preserves dark strokes; restrained highs retain highlights."""
    rows = round(cols * OUT_H / OUT_W)
    sub = 6
    scaled = cv2.resize(luminance, (cols * sub, rows * sub), interpolation=cv2.INTER_AREA)
    cells = scaled.reshape(rows, sub, cols, sub).transpose(0, 2, 1, 3).reshape(rows, cols, sub * sub)
    mean = cells.mean(axis=2)
    high = np.percentile(cells, 82, axis=2)
    grid = 0.88 * mean + 0.12 * high
    # Prevent neighbouring face dots becoming a single flat patch when GitHub
    # rescales the SVG-embedded image.
    base = cv2.GaussianBlur(grid.astype(np.float32), (0, 0), 0.75)
    return np.clip(grid + 0.24 * (grid - base), 0.0, 1.0)


def render(grid: np.ndarray, config: dict[str, float]) -> Image.Image:
    """Draw consistently spaced, non-overlapping circular LEDs."""
    rows, cols = grid.shape
    canvas_w, canvas_h = OUT_W * SS, OUT_H * SS
    y, x = np.ogrid[:canvas_h, :canvas_w]
    distance = np.sqrt(((x - canvas_w * 0.47) / canvas_w) ** 2 + ((y - canvas_h * 0.32) / canvas_h) ** 2)
    vignette = np.clip(1.0 - 0.35 * distance, 0.58, 1.0)
    bg = np.zeros((canvas_h, canvas_w, 3), dtype=np.uint8)
    bg[..., 0] = (13 + 15 * vignette).astype(np.uint8)
    bg[..., 1] = (2 + 3 * vignette).astype(np.uint8)
    bg[..., 2] = (3 + 3 * vignette).astype(np.uint8)
    image = Image.fromarray(bg, "RGB")
    draw = ImageDraw.Draw(image)
    pitch = canvas_w / cols
    colors = palette(grid)

    for row in range(rows):
        cy = (row + 0.5) * pitch
        for col in range(cols):
            value = float(grid[row, col])
            cx = (col + 0.5) * pitch
            # Radius remains below 40% of pitch at every brightness: every LED
            # retains a physical gap at 250px, 300px and 350px display widths.
            radius = pitch * (config["radius"] + 0.035 * value)
            color = tuple(int(v) for v in colors[row, col])
            draw.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill=color)
            # Tiny off-centre lens highlight, deliberately no dark centre.
            if value > 0.48:
                hi_r = radius * 0.17
                highlight = tuple(min(255, int(v * 1.10 + 8)) for v in color)
                draw.ellipse((cx - radius * 0.23 - hi_r, cy - radius * 0.23 - hi_r,
                              cx - radius * 0.23 + hi_r, cy - radius * 0.23 + hi_r), fill=highlight)
    return image.resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)


def build(variant: str, output: Path) -> None:
    bgr = cv2.imread(str(SRC), cv2.IMREAD_COLOR)
    if bgr is None:
        raise FileNotFoundError(f"Could not read {SRC}")
    height, width = bgr.shape[:2]
    if abs(width / height - 2 / 3) >= 0.01:
        raise ValueError(f"source must be 2:3, got {width}x{height}")
    config = VARIANTS[variant]
    grid = sample_cells(process_photo(bgr, config), int(config["cols"]))
    output.parent.mkdir(parents=True, exist_ok=True)
    render(grid, config).save(output, optimize=True)
    print(f"Wrote {output} ({OUT_W}x{OUT_H}, {output.stat().st_size} bytes; {variant}, {int(config['cols'])} columns)")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--variant", choices=VARIANTS, default="clarity")
    parser.add_argument("--output", type=Path, default=OUT)
    parser.add_argument("--all-variants", action="store_true")
    args = parser.parse_args()
    if args.all_variants:
        review = HERE.parent / "assets" / "portrait-review"
        for name in VARIANTS:
            build(name, review / f"zaid-dot-portrait-{name}.png")
    else:
        build(args.variant, args.output)


if __name__ == "__main__":
    main()
