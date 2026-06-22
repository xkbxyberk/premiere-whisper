#!/usr/bin/env python3
"""Generates the PNG icons referenced by manifest.json.

Draws a rounded blue (#2680eb) square with two white "caption line" bars,
which fits the subtitle/caption purpose of this plugin. Pure standard
library only (zlib + struct), so no external dependencies are needed.
"""
import os
import struct
import zlib

ACCENT = (0x26, 0x80, 0xEB)   # #2680eb
LINE = (0xE3, 0xE3, 0xE3)     # #e3e3e3


def encode_png(width, height, pixels):
    def chunk(tag, data):
        body = tag + data
        return (
            struct.pack(">I", len(data))
            + body
            + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)
        )

    raw = bytearray()
    for y in range(height):
        raw.append(0)  # filter type 0 (none)
        for x in range(width):
            r, g, b, a = pixels[y * width + x]
            raw += bytes((r, g, b, a))

    sig = b"\x89PNG\r\n\x1a\n"
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)  # 8-bit RGBA
    idat = zlib.compress(bytes(raw), 9)
    return sig + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def in_rounded_rect(x, y, w, h, radius):
    if x < radius and y < radius:
        return (radius - x) ** 2 + (radius - y) ** 2 <= radius ** 2
    if x >= w - radius and y < radius:
        return (x - (w - radius - 1)) ** 2 + (radius - y) ** 2 <= radius ** 2
    if x < radius and y >= h - radius:
        return (radius - x) ** 2 + (y - (h - radius - 1)) ** 2 <= radius ** 2
    if x >= w - radius and y >= h - radius:
        return (x - (w - radius - 1)) ** 2 + (y - (h - radius - 1)) ** 2 <= radius ** 2
    return True


def make_icon(size):
    radius = max(2, int(size * 0.22))
    # Two caption bars near the lower half.
    bar1 = (int(size * 0.22), int(size * 0.42), int(size * 0.78), int(size * 0.54))
    bar2 = (int(size * 0.22), int(size * 0.62), int(size * 0.62), int(size * 0.74))
    pixels = []
    for y in range(size):
        for x in range(size):
            if not in_rounded_rect(x, y, size, size, radius):
                pixels.append((0, 0, 0, 0))  # transparent outside the rounded square
                continue
            in_bar1 = bar1[0] <= x < bar1[2] and bar1[1] <= y < bar1[3]
            in_bar2 = bar2[0] <= x < bar2[2] and bar2[1] <= y < bar2[3]
            if in_bar1 or in_bar2:
                pixels.append((LINE[0], LINE[1], LINE[2], 255))
            else:
                pixels.append((ACCENT[0], ACCENT[1], ACCENT[2], 255))
    return encode_png(size, size, pixels)


def write(path, size):
    with open(path, "wb") as f:
        f.write(make_icon(size))
    print("wrote", path)


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    targets = [
        ("dark.png", 23),
        ("dark@2x.png", 46),
        ("light.png", 23),
        ("light@2x.png", 46),
        ("plugin-icon.png", 48),
        ("plugin-icon@2x.png", 96),
    ]
    for name, size in targets:
        write(os.path.join(here, name), size)


if __name__ == "__main__":
    main()
