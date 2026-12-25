"""Generate Windows desktop application icons and NSIS installer bitmaps."""

from math import cos, pi, sin
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
BUILD_DIR = ROOT / "build"
PUBLIC_DIR = ROOT / "public"
BUILD_DIR.mkdir(parents=True, exist_ok=True)
PUBLIC_DIR.mkdir(parents=True, exist_ok=True)

BG = (13, 15, 18, 255)
PANEL = (22, 26, 32, 255)
BEZEL = (44, 52, 66, 255)
AMBER = (245, 158, 11, 255)
RED = (239, 68, 68, 255)
CYAN = (56, 189, 248, 255)
WHITE = (238, 241, 245, 255)


def draw_emblem(size: int) -> Image.Image:
    """Render crisp motorsport tachometer emblem at target square size."""
    ss = max(size * 2, 512)
    img = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    pad = int(ss * 0.04)
    # Outer rounded badge
    radius = int(ss * 0.22)
    draw.rounded_rectangle([pad, pad, ss - pad, ss - pad], radius=radius, fill=BG, outline=BEZEL, width=max(4, ss // 42))

    cx = ss // 2
    cy = int(ss * 0.52)
    r_outer = int(ss * 0.36)
    r_arc = int(ss * 0.31)
    arc_box = [cx - r_arc, cy - r_arc, cx + r_arc, cy + r_arc]

    # Inner dial recess
    draw.ellipse([cx - r_outer, cy - r_outer, cx + r_outer, cy + r_outer], fill=PANEL, outline=(37, 43, 54, 255), width=max(3, ss // 64))

    # Track arc (135 deg to 405 deg)
    draw.arc(arc_box, start=135, end=405, fill=(46, 54, 68, 255), width=max(8, ss // 20))
    # Active cyan sweep
    draw.arc(arc_box, start=135, end=312, fill=CYAN, width=max(6, ss // 26))
    # Amber caution & crimson redline
    draw.arc(arc_box, start=312, end=360, fill=AMBER, width=max(8, ss // 20))
    draw.arc(arc_box, start=360, end=405, fill=RED, width=max(8, ss // 20))

    # Tick marks
    for i in range(11):
        deg = 135 + i * 27
        rad = deg * pi / 180.0
        inner_r = r_arc - ss * (0.075 if i % 2 == 0 else 0.045)
        outer_r = r_arc - ss * 0.015
        x1 = cx + cos(rad) * inner_r
        y1 = cy + sin(rad) * inner_r
        x2 = cx + cos(rad) * outer_r
        y2 = cy + sin(rad) * outer_r
        color = RED if i >= 9 else AMBER if i >= 7 else WHITE
        draw.line([(x1, y1), (x2, y2)], fill=color, width=max(2, ss // 85))

    # Needle pointing aggressively near 78% RPM
    n_rad = 338 * pi / 180.0
    tip_r = r_arc - ss * 0.03
    tail_r = ss * 0.08
    perp = n_rad + pi / 2.0
    half_w = ss * 0.022
    needle_pts = [
        (cx - cos(n_rad) * tail_r + cos(perp) * half_w, cy - sin(n_rad) * tail_r + sin(perp) * half_w),
        (cx + cos(n_rad) * tip_r, cy + sin(n_rad) * tip_r),
        (cx - cos(n_rad) * tail_r - cos(perp) * half_w, cy - sin(n_rad) * tail_r - sin(perp) * half_w),
    ]
    draw.polygon(needle_pts, fill=AMBER)

    # Center hub cap
    hub_r = int(ss * 0.065)
    draw.ellipse([cx - hub_r, cy - hub_r, cx + hub_r, cy + hub_r], fill=BG, outline=WHITE, width=max(3, ss // 72))
    dot_r = int(ss * 0.022)
    draw.ellipse([cx - dot_r, cy - dot_r, cx + dot_r, cy + dot_r], fill=AMBER)

    # Bottom shift bar accents
    bar_w = int(ss * 0.055)
    bar_h = int(ss * 0.024)
    gap = int(ss * 0.018)
    total_w = 5 * bar_w + 4 * gap
    bx0 = cx - total_w // 2
    by0 = int(ss * 0.80)
    bar_colors = [(34, 197, 94, 255), (34, 197, 94, 255), AMBER, AMBER, RED]
    for idx, col in enumerate(bar_colors):
        x = bx0 + idx * (bar_w + gap)
        draw.rounded_rectangle([x, by0, x + bar_w, by0 + bar_h], radius=max(2, bar_h // 3), fill=col)

    return img.resize((size, size), Image.Resampling.LANCZOS)


def generate_sidebar_bmp() -> None:
    w, h = 164, 314
    img = Image.new("RGB", (w, h), (13, 15, 18))
    draw = ImageDraw.Draw(img)
    # Vertical gradient sheen
    for y in range(h):
        shade = int(13 + (y / h) * 10)
        draw.line([(0, y), (w, y)], fill=(shade, shade + 2, shade + 6))
    draw.rectangle([w - 2, 0, w, h], fill=(37, 43, 54))
    draw.rectangle([0, 0, w, 4], fill=(245, 158, 11))

    emblem = draw_emblem(112).convert("RGBA")
    img.paste(emblem, ((w - 112) // 2, 48), emblem)

    font = ImageFont.load_default()
    draw.text((w // 2, 186), "REALISTIC ENGINE", fill=(238, 241, 245), anchor="mm", font=font)
    draw.text((w // 2, 202), "SIMULATOR", fill=(245, 158, 11), anchor="mm", font=font)
    draw.line([(28, 224), (w - 28, 224)], fill=(44, 52, 66), width=1)
    draw.text((w // 2, 244), "20 Modeled Engines", fill=(154, 164, 178), anchor="mm", font=font)
    draw.text((w // 2, 260), "48 kHz Acoustic DSP", fill=(56, 189, 248), anchor="mm", font=font)
    draw.text((w // 2, 276), "Windows 10 / 11 Setup", fill=(108, 118, 134), anchor="mm", font=font)

    img.save(BUILD_DIR / "installerSidebar.bmp", format="BMP")


def generate_header_bmp() -> None:
    w, h = 150, 57
    img = Image.new("RGB", (w, h), (18, 21, 26))
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, h - 2, w, h], fill=(245, 158, 11))
    emblem = draw_emblem(42).convert("RGBA")
    img.paste(emblem, (w - 50, (h - 42) // 2 - 1), emblem)
    font = ImageFont.load_default()
    draw.text((10, 20), "ENGINE SIM", fill=(238, 241, 245), font=font)
    draw.text((10, 34), "SETUP WIZARD", fill=(154, 164, 178), font=font)
    img.save(BUILD_DIR / "installerHeader.bmp", format="BMP")


def main() -> None:
    icon_512 = draw_emblem(512)
    icon_512.save(BUILD_DIR / "icon.png", format="PNG")
    icon_512.save(
        BUILD_DIR / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    draw_emblem(64).save(PUBLIC_DIR / "favicon.png", format="PNG")
    generate_sidebar_bmp()
    generate_header_bmp()
    print("Generated build/icon.png, build/icon.ico, build/installerSidebar.bmp, build/installerHeader.bmp, public/favicon.png")


if __name__ == "__main__":
    main()
