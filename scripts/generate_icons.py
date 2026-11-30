"""Generate all app icons with only Python's standard library."""
from pathlib import Path
import struct
import zlib

root = Path(__file__).resolve().parents[1] / 'static'
svg = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#5550db"/><g fill="#fff"><path d="M232 112h24v24h-24zm24 24h24v24h-24zm-24 24h24v24h-24zm24 24h24v24h-24zm-24 24h24v24h-24zm24 24h24v24h-24z"/><path fill-rule="evenodd" d="M224 264h64a12 12 0 0 1 12 12v100a24 24 0 0 1-24 24h-40a24 24 0 0 1-24-24V276a12 12 0 0 1 12-12zm16 32v56h32v-56z"/></g></svg>'''
(root / 'icon.svg').write_text(svg)


def chunk(tag, data):
    return struct.pack('!I', len(data)) + tag + data + struct.pack('!I', zlib.crc32(tag + data))


def png(n, mask=False):
    # Rasterize the same zipper glyph with a safe-zone margin for maskable icons.
    rows = bytearray()
    for y in range(n):
        rows.append(0)
        for x in range(n):
            a = (x + 0.5) * 512 / n
            b = (y + 0.5) * 512 / n
            dx = max(112 - a, a - 400, 0)
            dy = max(112 - b, b - 400, 0)
            inside = mask or dx * dx + dy * dy <= 112 * 112
            tooth = any(232 + (i % 2) * 24 <= a < 256 + (i % 2) * 24 and 112 + i * 24 <= b < 136 + i * 24 for i in range(6))
            pull = 212 <= a < 300 and 264 <= b < 400 and not (240 <= a < 272 and 296 <= b < 352)
            col = (255, 255, 255, 255) if tooth or pull else (85, 80, 219, 255 if inside else 0)
            rows.extend(col)
    hdr = struct.pack('!2I5B', n, n, 8, 6, 0, 0, 0)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', hdr) + chunk(b'IDAT', zlib.compress(bytes(rows), 9)) + chunk(b'IEND', b'')


for name, size, mask in [('icon-192.png', 192, False), ('icon-512.png', 512, False), ('icon-maskable-512.png', 512, True)]:
    (root / name).write_bytes(png(size, mask))
print('Generated SVG, 192px, 512px, and maskable 512px icons.')
