#!/usr/bin/env python3
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
ICONSET = ASSETS / "grokcode-icon.iconset"
PNG = ASSETS / "grokcode-icon.png"
ICNS = ASSETS / "grokcode-icon.icns"


def rounded_rect_mask(size: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def draw_icon(size: int = 1024) -> Image.Image:
    scale = size / 1024
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    base = Image.new("RGBA", (size, size), (3, 3, 3, 255))
    draw = ImageDraw.Draw(base)

    # Subtle graphite grid.
    step = int(72 * scale)
    for pos in range(-size, size * 2, step):
        alpha = 5 if pos % (step * 2) == 0 else 2
        draw.line((pos, 0, pos + size, size), fill=(255, 255, 255, alpha), width=max(1, int(1 * scale)))
        draw.line((pos, size, pos + size, 0), fill=(255, 255, 255, alpha), width=max(1, int(1 * scale)))

    # Monochrome orbital slash mark, intentionally not the official xAI/Grok logo.
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow)
    gdraw.ellipse(
        (int(274 * scale), int(190 * scale), int(750 * scale), int(666 * scale)),
        outline=(255, 255, 255, 150),
        width=int(20 * scale),
    )
    gdraw.line(
        (int(690 * scale), int(168 * scale), int(338 * scale), int(686 * scale)),
        fill=(255, 255, 255, 235),
        width=int(46 * scale),
    )
    base.alpha_composite(glow.filter(ImageFilter.GaussianBlur(int(9 * scale))))

    draw = ImageDraw.Draw(base)
    draw.ellipse(
        (int(274 * scale), int(190 * scale), int(750 * scale), int(666 * scale)),
        outline=(235, 235, 235, 255),
        width=int(14 * scale),
    )
    draw.line(
        (int(690 * scale), int(168 * scale), int(338 * scale), int(686 * scale)),
        fill=(255, 255, 255, 255),
        width=int(34 * scale),
    )
    draw.line(
        (int(690 * scale), int(168 * scale), int(338 * scale), int(686 * scale)),
        fill=(3, 3, 3, 255),
        width=int(12 * scale),
    )

    # Terminal prompt base.
    prompt = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    pdraw = ImageDraw.Draw(prompt)
    pdraw.rounded_rectangle(
        (int(275 * scale), int(705 * scale), int(749 * scale), int(812 * scale)),
        radius=int(28 * scale),
        fill=(13, 13, 13, 245),
        outline=(70, 70, 70, 255),
        width=int(3 * scale),
    )
    pdraw.line(
        (int(350 * scale), int(738 * scale), int(390 * scale), int(758 * scale), int(350 * scale), int(778 * scale)),
        fill=(244, 247, 251, 255),
        width=int(14 * scale),
    )
    pdraw.line(
        (int(430 * scale), int(780 * scale), int(524 * scale), int(780 * scale)),
        fill=(244, 244, 244, 255),
        width=int(14 * scale),
    )
    base.alpha_composite(prompt)

    mask = rounded_rect_mask(size, int(224 * scale))
    img.alpha_composite(base)
    img.putalpha(mask)
    return img


def save_iconset(source: Image.Image) -> None:
    ICONSET.mkdir(parents=True, exist_ok=True)
    sizes = [
        (16, "icon_16x16.png"),
        (32, "icon_16x16@2x.png"),
        (32, "icon_32x32.png"),
        (64, "icon_32x32@2x.png"),
        (128, "icon_128x128.png"),
        (256, "icon_128x128@2x.png"),
        (256, "icon_256x256.png"),
        (512, "icon_256x256@2x.png"),
        (512, "icon_512x512.png"),
        (1024, "icon_512x512@2x.png"),
    ]
    for px, name in sizes:
        source.resize((px, px), Image.Resampling.LANCZOS).save(ICONSET / name)


def main() -> None:
    ASSETS.mkdir(parents=True, exist_ok=True)
    icon = draw_icon()
    icon.save(PNG)
    save_iconset(icon)
    subprocess.run(["iconutil", "-c", "icns", str(ICONSET), "-o", str(ICNS)], check=True)
    print(f"Wrote {PNG}")
    print(f"Wrote {ICNS}")


if __name__ == "__main__":
    main()
