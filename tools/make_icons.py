"""Draws the home-screen icons (a red bumper plate on black) as PNGs.

Run from the project folder:  python3 tools/make_icons.py
Uses only the Python standard library.
"""
import math
import os
import struct
import zlib

BG = (18, 18, 18)
LAYERS = [  # (radius as a fraction of the icon size, colour), drawn outside in
    (0.40, (215, 38, 46)),    # plate
    (0.305, (150, 22, 30)),   # raised ring
    (0.29, (215, 38, 46)),    # plate face
    (0.13, (214, 214, 208)),  # steel hub
    (0.06, BG),               # bar hole
]


def pixel(x, y, size):
    cx = cy = size / 2
    d = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
    r, g, b = BG
    for frac, col in LAYERS:
        a = max(0.0, min(1.0, frac * size - d + 0.5))  # smooth edge
        if a:
            r, g, b = (r + (col[0] - r) * a, g + (col[1] - g) * a, b + (col[2] - b) * a)
    return bytes((round(r), round(g), round(b)))


def write_png(path, size):
    raw = b''.join(b'\x00' + b''.join(pixel(x, y, size) for x in range(size)) for y in range(size))

    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)

    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)


if __name__ == '__main__':
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs', 'icons')
    os.makedirs(out, exist_ok=True)
    for s in (180, 192, 512):
        write_png(os.path.join(out, f'icon-{s}.png'), s)
        print('wrote', f'docs/icons/icon-{s}.png')
