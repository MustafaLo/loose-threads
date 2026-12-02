"""Draws the desktop app icon (three linked thought cards and the red dot from the title) and the menu-bar icon.

Writes desktop/src-tauri/icons/source.png (1024px; `npx tauri icon` turns it into the icon set) and tray.png (a 44px
black-and-clear template image, which macOS tints for light and dark menu bars).
Run: python3 tools/make-icons.py
"""

import math
import os
import struct
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "desktop", "src-tauri", "icons")


def rounded_box(x, y, cx, cy, hw, hh, r):
    """Signed distance to a rounded rectangle centred on (cx, cy)."""
    qx = abs(x - cx) - hw + r
    qy = abs(y - cy) - hh + r
    return math.hypot(max(qx, 0), max(qy, 0)) + min(max(qx, qy), 0) - r


def segment(x, y, ax, ay, bx, by):
    px, py, dx, dy = x - ax, y - ay, bx - ax, by - ay
    t = max(0, min(1, (px * dx + py * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - dx * t, py - dy * t)


def blend(under, over, alpha):
    return tuple(u + (o - u) * alpha for u, o in zip(under, over))


def render(size, shade, samples):
    rows = []
    step = 1 / samples
    for py in range(size):
        row = bytearray(b"\x00")
        for px in range(size):
            total = [0.0, 0.0, 0.0, 0.0]
            for sy in range(samples):
                for sx in range(samples):
                    rgba = shade(px + (sx + 0.5) * step, py + (sy + 0.5) * step)
                    for i in range(3):
                        total[i] += rgba[i] * rgba[3]
                    total[3] += rgba[3]
            a = total[3]
            row += bytes([*(round(min(255, total[i] / a)) if a else 0 for i in range(3)), round(a / (samples * samples) * 255)])
        rows.append(bytes(row))
    return rows


def write_png(path, size, rows):
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b""))


BG = (7, 8, 10)
INK = (232, 236, 242)
HOT = (255, 59, 59)
# Cards: centre x, centre y, half width, half height (1024 grid).
CARDS = [(400, 400, 150, 62), (640, 600, 128, 56), (380, 700, 104, 50)]
THREADS = [(0, 1), (0, 2), (1, 2)]


def icon(x, y):
    """RGBA: colour 0..255, alpha 0..1."""
    edge = rounded_box(x, y, 512, 512, 412, 412, 185)
    if edge > 1:
        return (0, 0, 0, 0)
    color = BG
    border = max(0, 1 - abs(edge + 3) / 3)
    color = blend(color, INK, border * 0.12)
    for a, b in THREADS:
        d = segment(x, y, CARDS[a][0], CARDS[a][1], CARDS[b][0], CARDS[b][1])
        color = blend(color, INK, max(0, min(1, 5 - d)) * 0.38)
    for cx, cy, hw, hh in CARDS:
        d = rounded_box(x, y, cx, cy, hw, hh, 14)
        if d < 0:
            color = BG
        color = blend(color, INK, max(0, min(1, 6 - abs(d))) * 0.82)
    for cx, cy, hw, _ in CARDS[:2]:
        for i, width in enumerate((0.62, 0.4)):
            d = rounded_box(x, y, cx - hw * (1 - width) + 0, cy - 14 + i * 28, hw * width - 30, 5, 5)
            color = blend(color, INK, max(0, min(1, 0.5 - d)) * 0.4)
    dot = math.hypot(x - 716, y - 330) - 36
    color = blend(color, HOT, max(0, min(1, 0.5 - dot)))
    return (*color, max(0, min(1, 0.5 - edge)))


TRAY_DOTS = [(13, 14), (31, 20), (17, 31)]


def tray(x, y):
    a = 0.0
    for i, j in ((0, 1), (0, 2), (1, 2)):
        d = segment(x, y, *TRAY_DOTS[i], *TRAY_DOTS[j])
        a = max(a, max(0, min(1, 1.6 - d)) * 0.75)
    for cx, cy in TRAY_DOTS:
        a = max(a, max(0, min(1, 5 - math.hypot(x - cx, y - cy))))
    return (0, 0, 0, a)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    write_png(os.path.join(OUT, "tray.png"), 44, render(44, tray, 4))
    write_png(os.path.join(OUT, "source.png"), 1024, render(1024, icon, 2))
