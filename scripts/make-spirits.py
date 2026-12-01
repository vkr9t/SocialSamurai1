"""Build the six Ronin spirit images from the master artwork.

Only the purple glow is recoloured (crescent, eyes, emblem, purple light on the armour). It is
rotated toward each spirit's colour in OKLab, which keeps every pixel's lightness, so the black
armour and silver highlights stay neutral and the colours stay clean (a CSS hue-rotate shifts
everything and muddies it).

usage:  python -I scripts/make-spirits.py <master.png>      (run from the repo root)
needs:  pip install numpy pillow
writes: public/brand/samurai-hq.webp (2120 px master), public/brand/spirits/<key>.webp (2120 px)
        and <key>-1k.webp (1060 px) for every spirit below.
The master is the Real-ESRGAN x4 upscale of public/brand/samurai.webp (see docs/WEBSITE.md).
"""
import os
import sys
import numpy as np
from PIL import Image

# key: (target colour, chroma multiplier for the glow, overall lightness multiplier)
SPIRITS = {
    'strategist': ('#45A8FF', 1.05, 1.0),
    'hunter': ('#7628FF', 1.0, 1.0),
    'creator': ('#FF3FD2', 1.1, 1.02),
    'warrior': ('#FF3344', 1.15, 1.0),
    'sensei': ('#FFB22E', 1.15, 1.04),
    'ronin': ('#B8E4FF', 0.35, 0.88),
}
BRAND_PURPLE = '#7628FF'


def srgb_to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def to_oklab(rgb):
    r, g, b = [srgb_to_linear(rgb[..., i]) for i in range(3)]
    l = np.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    m = np.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    s = np.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    return np.stack([
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ], -1)


def from_oklab(lab):
    L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
    m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
    s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3
    r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
    g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
    bb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    return np.stack([linear_to_srgb(r), linear_to_srgb(g), linear_to_srgb(bb)], -1)


def hue_of(hex_colour):
    rgb = np.array([int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5)], np.float64)
    lab = to_oklab(rgb[None, None])[0, 0]
    return np.arctan2(lab[2], lab[1])


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def recolour(lab, target, chroma_mul, light_mul):
    a, b = lab[..., 1], lab[..., 2]
    chroma = np.hypot(a, b)
    hue = np.arctan2(b, a)
    src = hue_of(BRAND_PURPLE)
    # How "purple glow" a pixel is: coloured enough, and near the art's violet hue
    d = np.angle(np.exp(1j * (hue - src)))
    weight = smoothstep(0.015, 0.06, chroma) * (1 - smoothstep(0.7, 1.2, np.abs(d)))
    new_hue = hue + weight * (hue_of(target) - src)
    new_chroma = chroma * (1 + weight * (chroma_mul - 1))
    out = lab.copy()
    out[..., 0] = lab[..., 0] * light_mul
    out[..., 1] = new_chroma * np.cos(new_hue)
    out[..., 2] = new_chroma * np.sin(new_hue)
    return out


def main():
    master = Image.open(sys.argv[1]).convert('RGB')
    os.makedirs('public/brand/spirits', exist_ok=True)
    master.save('public/brand/samurai-hq.webp', quality=90, method=6)
    rgb = np.asarray(master).astype(np.float64) / 255
    lab = to_oklab(rgb)
    for key, (colour, chroma_mul, light_mul) in SPIRITS.items():
        out = from_oklab(recolour(lab, colour, chroma_mul, light_mul))
        img = Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8))
        img.save(f'public/brand/spirits/{key}.webp', quality=88, method=6)
        img.resize((img.width // 2, img.height // 2), Image.Resampling.LANCZOS).save(f'public/brand/spirits/{key}-1k.webp', quality=86, method=6)
        print('wrote', key)


if __name__ == '__main__':
    main()
