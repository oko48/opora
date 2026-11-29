"""Генерация иконок «Опора»: зелёная галочка на фоне #0f1115. Только stdlib (zlib/struct).
Запуск: python3 make_icons.py  → icon-192.png, icon-512.png рядом со скриптом."""
import os
import struct
import zlib

BG = (0x0f, 0x11, 0x15)
FG = (0x4a, 0xde, 0x80)
HERE = os.path.dirname(os.path.abspath(__file__))


def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return ((px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2) ** 0.5


def make(size, path):
    # Галочка в безопасной зоне maskable-иконки
    p = [(x * size, y * size) for x, y in [(0.30, 0.52), (0.44, 0.66), (0.71, 0.37)]]
    half = size * 0.055
    rows = []
    for y in range(size):
        row = bytearray(b'\x00')  # фильтр строки: none
        for x in range(size):
            px, py = x + 0.5, y + 0.5
            d = min(seg_dist(px, py, *p[0], *p[1]), seg_dist(px, py, *p[1], *p[2]))
            a = max(0.0, min(1.0, half - d + 0.5))  # сглаживание
            row += bytes(round(BG[i] + (FG[i] - BG[i]) * a) for i in range(3))
        rows.append(bytes(row))

    def chunk(t, data):
        return struct.pack('>I', len(data)) + t + data + struct.pack('>I', zlib.crc32(t + data) & 0xffffffff)

    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(b''.join(rows), 9))
           + chunk(b'IEND', b''))
    with open(path, 'wb') as f:
        f.write(png)


if __name__ == '__main__':
    for s in (192, 512):
        make(s, os.path.join(HERE, f'icon-{s}.png'))
    print('ok')
