#!/usr/bin/env python3
"""產生零用記的 PWA 圖示。可重複執行。"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "icons"
FONT = "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc"
GREEN = (14, 107, 82)
CREAM = (244, 239, 228)
DEEP = (8, 58, 46)


def draw_icon(size: int, maskable: bool) -> Image.Image:
    image = Image.new("RGB", (size, size), GREEN)
    draw = ImageDraw.Draw(image)
    pad = int(size * (0.23 if maskable else 0.12))
    draw.ellipse((pad, pad, size - pad - 1, size - pad - 1), fill=CREAM)
    font_size = int(size * (0.34 if maskable else 0.42))
    font = ImageFont.truetype(FONT, font_size)
    text = "記"
    box = draw.textbbox((0, 0), text, font=font)
    width = box[2] - box[0]
    height = box[3] - box[1]
    x = (size - width) / 2 - box[0]
    y = (size - height) / 2 - box[1] - size * 0.015
    draw.text((x, y), text, font=font, fill=DEEP)
    return image


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    specs = {
        "favicon-32.png": (32, False),
        "icon-180.png": (180, False),
        "icon-192.png": (192, False),
        "icon-512.png": (512, False),
        "icon-maskable-512.png": (512, True),
    }
    for name, (size, maskable) in specs.items():
        draw_icon(size, maskable).save(OUT / name, "PNG")
        print(f"{name} {size}x{size}")


if __name__ == "__main__":
    main()
