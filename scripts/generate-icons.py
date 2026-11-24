"""Generate simple ladder-style PNG icons for the extension (stdlib only)."""
import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "icons"
OUT.mkdir(parents=True, exist_ok=True)


def png_chunk(tag: bytes, data: bytes) -> bytes:
    payload = tag + data
    return struct.pack(">I", len(data)) + payload + struct.pack(">I", zlib.crc32(payload) & 0xFFFFFFFF)


def make_icon(size: int, path: Path) -> None:
    bg = (28, 35, 49, 255)        # dark slate
    rail = (255, 255, 255, 255)   # white
    rung = (96, 165, 250, 255)    # blue
    top = (250, 204, 21, 255)     # yellow highlight

    pixels = [[bg for _ in range(size)] for _ in range(size)]

    def fill(x0, y0, x1, y1, color):
        for y in range(max(0, y0), min(size, y1)):
            for x in range(max(0, x0), min(size, x1)):
                pixels[y][x] = color

    rail_x = [round(size * 0.28), round(size * 0.68)]
    rail_w = max(1, round(size * 0.07))
    for x in rail_x:
        fill(x, round(size * 0.14), x + rail_w, round(size * 0.88), rail)

    rung_h = max(1, round(size * 0.08))
    for index, frac in enumerate((0.28, 0.50, 0.72)):
        y = round(size * frac)
        color = top if index == 0 else rung
        fill(rail_x[0], y, rail_x[1] + rail_w, y + rung_h, color)

    raw = b"".join(b"\x00" + b"".join(bytes(px) for px in row) for row in pixels)
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    data = b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", ihdr) + png_chunk(b"IDAT", zlib.compress(raw, 9)) + png_chunk(b"IEND", b"")
    path.write_bytes(data)


for dimension in (16, 48, 128):
    make_icon(dimension, OUT / f"icon{dimension}.png")

print(f"Wrote icons to {OUT}")
