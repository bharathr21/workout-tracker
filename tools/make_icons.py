"""Makes the home-screen icons from docs/icons/app-icon.png.

The source picture has a black frame with its own rounded corners. iPhone rounds
icons itself, so this crops to the light square, paints the black corners in the
neighbouring colour, and saves the 180, 192 and 512 px icons the app uses.

Run from the project folder:  python3 tools/make_icons.py
Needs Pillow (pip3 install pillow).
"""
import os
from collections import deque

from PIL import Image

ICONS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs', 'icons')
SRC = os.path.join(ICONS, 'app-icon.png')
FRAME = 120   # brightness (0-255) below which a pixel at the edge counts as frame
GROW = 3      # extra pixels painted around the frame, to cover its soft edge


def lum(p):
    return (p[0] * 299 + p[1] * 587 + p[2] * 114) // 1000


def crop_to_square(im):
    w, h = im.size
    px = im.load()
    xs = [x for x in range(w) if lum(px[x, h // 2]) > FRAME]
    ys = [y for y in range(h) if lum(px[w // 2, y]) > FRAME]
    side = min(xs[-1] - xs[0], ys[-1] - ys[0]) + 1
    inset = max(2, round(side * 0.004))  # drop the soft edge of the square
    return im.crop((xs[0] + inset, ys[0] + inset, xs[0] + side - inset, ys[0] + side - inset))


def fill_corners(im):
    w, h = im.size
    px = im.load()
    reach = int(w * 0.35)
    filled = set()
    for cx, cy in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
        # the background just inside this corner sets what counts as dark here
        inward = int(w * 0.15)
        bx, by = (cx + inward if cx == 0 else cx - inward), (cy + inward if cy == 0 else cy - inward)
        cutoff = lum(px[bx, by]) * 0.6
        corner = set()
        todo = deque([(cx, cy)])
        while todo:
            x, y = todo.popleft()
            if (x, y) in corner or not (0 <= x < w and 0 <= y < h):
                continue
            if abs(x - cx) > reach or abs(y - cy) > reach or lum(px[x, y]) >= cutoff:
                continue
            corner.add((x, y))
            todo.extend(((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))
        for _ in range(GROW):  # widen a little to cover the soft edge
            corner |= {(x + dx, y + dy) for x, y in corner for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))
                       if 0 <= x + dx < w and 0 <= y + dy < h}
        filled |= corner
    # paint each filled pixel with the first clean pixel further in along its row
    for x, y in filled:
        step = 1 if x < w // 2 else -1
        nx = x
        while (nx, y) in filled:
            nx += step
        nx = min(max(nx + step * 3, 0), w - 1)
        px[x, y] = px[nx, y]
    return len(filled)


def main():
    im = crop_to_square(Image.open(SRC).convert('RGB'))
    n = fill_corners(im)
    for size in (180, 192, 512):
        im.resize((size, size), Image.LANCZOS).save(os.path.join(ICONS, f'icon-{size}.png'), optimize=True)
        print(f'wrote docs/icons/icon-{size}.png')
    print(f'cropped to {im.size[0]} px, repainted {n} corner pixels')


if __name__ == '__main__':
    main()
