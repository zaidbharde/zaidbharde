#!/usr/bin/env python3
"""Render profile/portrait.jpg as a red LED dot matrix with the production grade.

OpenCV derives luminance and local contrast only from profile/portrait.jpg;
Pillow only draws regular circular LED cells. No face is reconstructed.
The default run applies the full production pipeline in order: hybrid LED
render, cinematic crimson grade, then the restrained midtone lift.

Usage:
  python3 profile/dot_portrait.py
  python3 profile/dot_portrait.py --all-variants
  python3 profile/dot_portrait.py --raw --variant b-hybrid --output /tmp/hybrid.png
"""
from __future__ import annotations

import argparse
import tempfile
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
SRC = HERE / "portrait.jpg"
OUT = HERE.parent / "assets" / "zaid-dot-portrait.png"
OUT_W, OUT_H = 1200, 1800
SS = 3

# All candidates use the same source and palette. Their differences are limited
# to sampling density and local tonal treatment; no identity pixels are added.
VARIANTS = {
    # A: Existing density, but improved face-only contrast.
    "a-contrast": {"cols": 144, "clahe": 2.1, "face_detail": 0.52, "edge": 0.26, "mode": "single"},
    # B: Coarse, clean facial LEDs; fine uniform LEDs; restrained background.
    "b-hybrid": {"clahe": 2.0, "face_detail": 0.46, "edge": 0.22, "mode": "hybrid",
                   "face_cols": 124, "hair_cols": 144, "uniform_cols": 168, "background_cols": 120},
    # C: More source detail retained, with intentionally subtle processing.
    "c-subtle": {"clahe": 1.55, "face_detail": 0.28, "edge": 0.12, "mode": "hybrid",
                   "face_cols": 144, "hair_cols": 156, "uniform_cols": 164, "background_cols": 132},
}
STOPS = [
    (0.00, (18, 3, 5)), (0.10, (48, 4, 7)), (0.22, (105, 7, 10)),
    (0.38, (172, 11, 13)), (0.54, (226, 20, 17)), (0.68, (255, 54, 28)),
    (0.82, (235, 78, 42)), (0.93, (205, 52, 34)), (1.00, (175, 40, 28)),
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


def outfit_mask(width: int, height: int) -> np.ndarray:
    """Soft tonal weighting over the photographed royal outfit (BODY_POLYGON).

    Spatial mask only; changes no geometry, pixels or LED centres.
    """
    mask = np.zeros((height, width), dtype=np.uint8)
    poly = (BODY_POLYGON * np.array([width, height])).astype(np.int32)
    cv2.fillPoly(mask, [poly], 1)
    mask = mask.astype(np.float32)
    return np.clip(cv2.GaussianBlur(mask, (0, 0), max(1.0, width * 0.012)), 0.0, 1.0)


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
    return np.clip((0.78 * lifted + 0.22 * enhanced) * 0.90, 0.0, 1.0)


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


# The silhouette follows the photographed coat, raised hand and Ace of Spades
# card in profile/portrait.jpg so they keep the uniform LED spacing and colour.
BODY_POLYGON = np.array([
    (0.00, 0.74), (0.10, 0.61), (0.21, 0.50), (0.33, 0.40),
    (0.45, 0.35), (0.60, 0.335), (0.635, 0.265), (0.695, 0.215),
    (0.90, 0.265), (0.96, 0.44), (1.00, 0.47),
    (1.00, 1.00), (0.00, 1.00),
], dtype=np.float32)


def region_at(x: float, y: float) -> str:
    """Classify a dot centre by photographed region, not facial inference."""
    # The fixed, soft-edged source-composition regions only choose LED spacing.
    # They do not alter shape, introduce features, or move pixels.
    face = ((x - 0.47) / 0.185) ** 2 + ((y - 0.285) / 0.155) ** 2
    if face <= 1.0:
        return "face"
    hair = ((x - 0.47) / 0.255) ** 2 + ((y - 0.145) / 0.155) ** 2
    if hair <= 1.0 and y < 0.29:
        return "hair"
    # Use the photographed garment/cape silhouette, never rectangular bands.
    if cv2.pointPolygonTest(BODY_POLYGON, (x, y), False) >= 0:
        return "uniform"
    return "background"


def render(grids: dict[str, np.ndarray], config: dict[str, float]) -> Image.Image:
    """Draw region-aware, non-overlapping circular LEDs from source samples."""
    canvas_w, canvas_h = OUT_W * SS, OUT_H * SS
    y, x = np.ogrid[:canvas_h, :canvas_w]
    distance = np.sqrt(((x - canvas_w * 0.47) / canvas_w) ** 2 + ((y - canvas_h * 0.32) / canvas_h) ** 2)
    vignette = np.clip(1.0 - 0.35 * distance, 0.58, 1.0)
    bg = np.zeros((canvas_h, canvas_w, 3), dtype=np.uint8)
    bg[..., 0] = (18 + 22 * vignette).astype(np.uint8)
    bg[..., 1] = (3 + 4 * vignette).astype(np.uint8)
    bg[..., 2] = (4 + 4 * vignette).astype(np.uint8)
    image = Image.fromarray(bg, "RGB")
    draw = ImageDraw.Draw(image)
    radii = {"face": 0.365, "hair": 0.315, "uniform": 0.285, "background": 0.255}
    for region, grid in grids.items():
        if region == "background":
            continue
        rows, cols = grid.shape
        pitch = canvas_w / cols
        colors = palette(grid)
        for row in range(rows):
            cy = (row + 0.5) * pitch
            y_norm = cy / canvas_h
            for col in range(cols):
                cx = (col + 0.5) * pitch
                if region_at(cx / canvas_w, y_norm) != region:
                    continue
                value = float(grid[row, col])
                # Every region has a positive gap. The larger face LEDs use a
                # lower sampling density, not overlapping circles.
                radius = pitch * (radii[region] + 0.025 * value)
                color = tuple(int(v) for v in colors[row, col])
                if region == "background":
                    color = tuple(int(v * 0.58) for v in color)
                draw.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill=color)
                if value > 0.55 and region != "background":
                    hi_r = radius * 0.13
                    highlight = tuple(min(255, int(v * 1.08 + 6)) for v in color)
                    draw.ellipse((cx - radius * 0.22 - hi_r, cy - radius * 0.22 - hi_r,
                                  cx - radius * 0.22 + hi_r, cy - radius * 0.22 + hi_r), fill=highlight)
    return image.resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)


def grade_existing(source: Path, output: Path) -> None:
    """Apply a restrained cinematic grade to an already-rendered LED image.

    This deliberately does not call the photo processor or LED renderer: dot
    geometry, density, face detail and all source-derived identity information
    remain exactly as in the selected hybrid image.
    """
    image = Image.open(source).convert("RGB")
    if image.size != (OUT_W, OUT_H):
        raise ValueError(f"expected {OUT_W}x{OUT_H}, got {image.size}")
    rgb = np.asarray(image, dtype=np.float32) / 255.0
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)

    omask = outfit_mask(OUT_W, OUT_H)
    # 9--10% overall value reduction with a compressed highlight shoulder.
    # It removes pale/pink LEDs while retaining readable midtone separation.
    value = hsv[..., 2]
    value = np.where(value > 0.52, 0.52 + (value - 0.52) * 0.55, value)
    # Subtle outfit-only correction: slight darkening, selective shirt highlight
    # reduction, and a small black lift to keep fabric detail.
    value = value * (1.0 - 0.07 * omask)
    shirt = ((omask > 0.4) & (value > 0.45)).astype(np.float32)
    shirt = cv2.GaussianBlur(shirt, (0, 0), 8)
    value = np.where(shirt > 0.35, np.where(value > 0.42, 0.42 + (value - 0.42) * 0.72, value), value)
    value = np.where(omask > 0.4, np.where(value < 0.15, value + 0.025, value), value)
    hsv[..., 2] = np.clip(value * 0.86, 0.0, 1.0)
    sat_mult = 1.06 * (1.0 - 0.08 * omask)
    hsv[..., 1] = np.clip(hsv[..., 1] * sat_mult, 0.0, 1.0)
    # Shift the warm red LEDs slightly toward crimson rather than orange/pink.
    hsv[..., 0] = np.where(hsv[..., 1] > 0.15, (hsv[..., 0] - 1.8) % 360.0, hsv[..., 0])
    graded = cv2.cvtColor(hsv, cv2.COLOR_HSV2RGB)

    # Preserve the face's existing readable exposure slightly more than the
    # cape/background; this is a smooth tonal blend, never a reconstruction.
    yy, xx = np.ogrid[:OUT_H, :OUT_W]
    face = (((xx / OUT_W - 0.47) / 0.185) ** 2 + ((yy / OUT_H - 0.285) / 0.155) ** 2)
    face_weight = cv2.GaussianBlur((face <= 1.0).astype(np.float32), (0, 0), 28)
    face_weight = np.clip(face_weight * 0.30, 0.0, 0.30)[..., None]
    graded = graded * (1.0 - face_weight) + rgb * face_weight

    output.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.clip(graded * 255, 0, 255).astype(np.uint8), "RGB").save(output, optimize=True)
    print(f"Graded {source} -> {output} ({OUT_W}x{OUT_H}, {output.stat().st_size} bytes)")


def lift_existing_midtones(source: Path, output: Path) -> None:
    """Gently restore readable crimson midtones in the current graded asset.

    This is a value-channel tone curve only. It is intentionally applied after
    rendering, so no LED centres, dot sizes, source pixels or layout geometry
    can change. The curve fades out in both deep burgundy and highlights.
    """
    image = Image.open(source).convert("RGB")
    if image.size != (OUT_W, OUT_H):
        raise ValueError(f"expected {OUT_W}x{OUT_H}, got {image.size}")
    rgb = np.asarray(image, dtype=np.float32) / 255.0
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    value = hsv[..., 2]
    # +5--7% around the readable crimson midtones; a smaller shadow lift aids
    # glasses, beard and embroidered detail without lifting black burgundy.
    midtone_lift = 0.062 * np.exp(-((value - 0.46) / 0.24) ** 2)
    shadow_lift = 0.022 * np.exp(-((value - 0.16) / 0.10) ** 2)
    hsv[..., 2] = np.clip(value + midtone_lift + shadow_lift, 0.0, 1.0)
    output.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.clip(cv2.cvtColor(hsv, cv2.COLOR_HSV2RGB) * 255, 0, 255).astype(np.uint8), "RGB").save(output, optimize=True)
    print(f"Lifted midtones {source} -> {output} ({OUT_W}x{OUT_H}, {output.stat().st_size} bytes)")


def enhance_existing(source: Path, output: Path) -> None:
    """Add a small subject-only contrast, clarity and LED-weight lift.

    The subject mask comes from the rendered LED texture itself: lit dot areas
    have local variance, the smooth background gradient does not. The deep
    crimson background therefore keeps its exact current values.
    """
    image = Image.open(source).convert("RGB")
    if image.size != (OUT_W, OUT_H):
        raise ValueError(f"expected {OUT_W}x{OUT_H}, got {image.size}")
    rgb = np.asarray(image, dtype=np.float32) / 255.0
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    v = hsv[..., 2]
    mean = cv2.GaussianBlur(v, (0, 0), 4.0)
    var = cv2.GaussianBlur(v * v, (0, 0), 4.0) - mean * mean
    sd = np.sqrt(np.clip(var, 0.0, None))
    subject = np.clip((sd - 0.02) / 0.04, 0.0, 1.0)
    subject = np.clip(cv2.GaussianBlur(subject, (0, 0), 9.0) * 1.25, 0.0, 1.0)

    # Local clarity: lit cells get a little brighter, dark gaps between them
    # stay dark, which sharpens the halftone without moving any LED centre.
    detail = v - cv2.GaussianBlur(v, (0, 0), 4.5)
    v2 = v + subject * 0.30 * detail
    # Gentle midtone contrast around a low pivot; it fades in deep shadow and
    # in the brightest cells so clothing detail survives and nothing blows out.
    mid = np.clip(1.0 - np.abs(v2 - 0.26) / 0.42, 0.0, 1.0)
    v2 = v2 + subject * 0.34 * mid * (v2 - 0.26)
    # Slightly stronger red LEDs on the subject, with a compressed highlight shoulder.
    v2 = v2 * (1.0 + 0.07 * subject)
    v2 = np.where(v2 > 0.64, 0.64 + (v2 - 0.64) * 0.62, v2)
    hsv[..., 2] = np.clip(v2, 0.0, 1.0)
    # Keep antique gold and crimson rich with a small subject-only saturation lift.
    hsv[..., 1] = np.clip(hsv[..., 1] * (1.0 + 0.06 * subject), 0.0, 1.0)
    out = cv2.cvtColor(hsv, cv2.COLOR_HSV2RGB)
    output.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.clip(out * 255, 0, 255).astype(np.uint8), "RGB").save(output, optimize=True)
    print(f"Enhanced subject {source} -> {output} ({OUT_W}x{OUT_H}, {output.stat().st_size} bytes)")


def cinematic_existing(source: Path, output: Path) -> None:
    """Final subtle grade: slightly lower subject exposure and deeper burgundy shadows.

    Geometry, dot centres, crop and framing are untouched. Reductions are soft in
    deep shadow and in the hottest cells so clothing detail and gold embroidery
    stay readable; the darkest gaps keep their floor.
    """
    image = Image.open(source).convert("RGB")
    if image.size != (OUT_W, OUT_H):
        raise ValueError(f"expected {OUT_W}x{OUT_H}, got {image.size}")
    rgb = np.asarray(image, dtype=np.float32) / 255.0
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    mean = cv2.GaussianBlur(v, (0, 0), 4.0)
    var = cv2.GaussianBlur(v * v, (0, 0), 4.0) - mean * mean
    sd = np.sqrt(np.clip(var, 0.0, None))
    subject = np.clip((sd - 0.02) / 0.04, 0.0, 1.0)
    subject = np.clip(cv2.GaussianBlur(subject, (0, 0), 9.0) * 1.25, 0.0, 1.0)

    # About 9--11% lower exposure on the subject: a bit more on bright red
    # cells, less in deep shadow so black fabric keeps its detail.
    floor = np.clip(v / 0.20, 0.0, 1.0)
    bright = np.clip((v - 0.25) / 0.35, 0.0, 1.0)
    exposure = 1.0 - subject * (0.085 + 0.025 * bright) * (0.45 + 0.55 * floor)
    v2 = v * exposure

    # Deepen low crimson toward dark burgundy: a small hue step toward magenta
    # and a slight value tail, applied to the whole portrait background too.
    shadow = np.clip(1.0 - np.abs(v2 - 0.14) / 0.16, 0.0, 1.0)
    h2 = (h - 2.4 * shadow) % 360.0
    v2 = np.maximum(v2 - 0.012 * shadow, 0.0)

    # Restrain the hottest red cells and their saturation slightly, then keep a
    # soft highlight shoulder so the LED dots never read as too bright.
    hot = subject * np.clip((v2 - 0.42) / 0.26, 0.0, 1.0)
    hsv[..., 1] = np.clip(s * (1.0 - 0.08 * hot), 0.0, 1.0)
    v2 = np.where(v2 > 0.58, 0.58 + (v2 - 0.58) * 0.82, v2)
    hsv[..., 2] = np.clip(v2, 0.0, 1.0)
    hsv[..., 0] = h2
    out = cv2.cvtColor(hsv, cv2.COLOR_HSV2RGB)
    output.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.clip(out * 255, 0, 255).astype(np.uint8), "RGB").save(output, optimize=True)
    print(f"Cinematic grade {source} -> {output} ({OUT_W}x{OUT_H}, {output.stat().st_size} bytes)")


def build(variant: str, output: Path) -> None:
    bgr = cv2.imread(str(SRC), cv2.IMREAD_COLOR)
    if bgr is None:
        raise FileNotFoundError(f"Could not read {SRC}")
    height, width = bgr.shape[:2]
    if abs(width / height - 2 / 3) >= 0.01:
        raise ValueError(f"source must be 2:3, got {width}x{height}")
    config = VARIANTS[variant]
    luminance = process_photo(bgr, config)
    if config["mode"] == "single":
        # Variant A deliberately keeps the current uniform LED density.
        grid = sample_cells(luminance, int(config["cols"]))
        grids = {region: grid for region in ("face", "hair", "uniform", "background")}
    else:
        grids = {region: sample_cells(luminance, int(config[f"{region}_cols"]))
                 for region in ("face", "hair", "uniform", "background")}
    output.parent.mkdir(parents=True, exist_ok=True)
    render(grids, config).save(output, optimize=True)
    print(f"Wrote {output} ({OUT_W}x{OUT_H}, {output.stat().st_size} bytes; {variant})")


def build_final(variant: str, output: Path) -> None:
    """Run the complete production pipeline: render, crimson grade, midtone lift."""
    with tempfile.TemporaryDirectory() as tmp:
        raw = Path(tmp) / "render.png"
        graded = Path(tmp) / "graded.png"
        lifted = Path(tmp) / "lifted.png"
        enhanced = Path(tmp) / "enhanced.png"
        build(variant, raw)
        grade_existing(raw, graded)
        lift_existing_midtones(graded, lifted)
        enhance_existing(lifted, enhanced)
        cinematic_existing(enhanced, output)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--variant", choices=VARIANTS, default="c-subtle")
    parser.add_argument("--output", type=Path, default=OUT)
    parser.add_argument("--all-variants", action="store_true")
    parser.add_argument("--raw", action="store_true", help="write the ungraded hybrid render only")
    parser.add_argument("--grade-existing", action="store_true", help="grade an existing hybrid render without rerendering dots")
    parser.add_argument("--lift-midtone", action="store_true", help="apply a non-global midtone curve to an existing graded image")
    parser.add_argument("--input", type=Path, help="existing image to grade (defaults to the production asset)")
    args = parser.parse_args()
    if args.grade_existing and args.lift_midtone:
        parser.error("use only one post-processing operation at a time")
    if args.raw and (args.grade_existing or args.lift_midtone):
        parser.error("--raw cannot be combined with post-processing flags")
    if args.grade_existing:
        grade_existing(args.input or OUT, args.output)
    elif args.lift_midtone:
        lift_existing_midtones(args.input or OUT, args.output)
    elif args.all_variants:
        review = HERE.parent / "assets" / "portrait-review"
        for name in VARIANTS:
            build_final(name, review / f"zaid-dot-portrait-{name}.png")
    elif args.raw:
        build(args.variant, args.output)
    else:
        build_final(args.variant, args.output)


if __name__ == "__main__":
    main()
