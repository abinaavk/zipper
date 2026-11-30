"""Create real, reproducible archive fixtures. Run with the test requirements."""
from pathlib import Path
import bz2
import gzip
import io
import json
import lzma
import struct
import tarfile
import wave
import zipfile
import pyzipper

root = Path(__file__).resolve().parents[1]
out = root / 'tests' / 'fixtures'
out.mkdir(exist_ok=True)
png = (root / 'static' / 'icon-192.png').read_bytes()
text = b'Hello from Unpack.\nYour files stay on this device.\n'
bin_data = bytes(range(256))
# A real PCM WAV validates the native audio element without external media.
audio = io.BytesIO()
with wave.open(audio, 'wb') as w:
    w.setparams((1, 2, 8000, 0, 'NONE', 'not compressed'))
    w.writeframes(b'\0\0' * 800)
# A minimal valid one-page PDF, including byte-accurate xref offsets.
objs = [b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>', b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>', b'<< /Length 0 >>\nstream\n\nendstream']
pdf = bytearray(b'%PDF-1.4\n'); offsets = [0]
for i, obj in enumerate(objs, 1):
    offsets.append(len(pdf)); pdf.extend(('%d 0 obj\n' % i).encode() + obj + b'\nendobj\n')
xref = len(pdf)
pdf.extend(b'xref\n0 5\n0000000000 65535 f \n')
for pos in offsets[1:]:
    pdf.extend(('%010d 00000 n \n' % pos).encode())
pdf.extend(('trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % xref).encode())
files = {'docs/readme.txt':text, 'docs/file2.txt':b'two', 'docs/file10.txt':b'ten', 'images/photo.png':png, 'binary/data.bin':bin_data, 'audio/tone.wav':audio.getvalue(), 'docs/page.pdf':bytes(pdf), 'docs/page.html':b'<h1>Safe as text</h1><script>window.UNSAFE=1</script>', 'images/vector.svg':b'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>window.UNSAFE=1</script><rect width="40" height="40" fill="indigo"/></svg>'}

def zip_bytes(items, comp=zipfile.ZIP_DEFLATED):
    b = io.BytesIO()
    with zipfile.ZipFile(b, 'w', comp) as z:
        for n, data in items.items():
            z.writestr(n, data)
    return b.getvalue()

z = zip_bytes(files)
(out / 'sample.zip').write_bytes(z)
(out / 'renamed.docx').write_bytes(z)
(out / 'nested.zip').write_bytes(zip_bytes({'inside/child.anything':z, 'note.txt':b'nested'}))
(out / 'single.gz').write_bytes(gzip.compress(text))
b = io.BytesIO()
with gzip.GzipFile(filename='greeting.txt', mode='wb', fileobj=b) as g:
    g.write(text)
(out / 'named.gz').write_bytes(b.getvalue())
for fmt, name in [(tarfile.USTAR_FORMAT,'sample.tar'), (tarfile.GNU_FORMAT,'gnu.tar'), (tarfile.PAX_FORMAT,'pax.tar')]:
    b = io.BytesIO()
    with tarfile.open(fileobj=b, mode='w', format=fmt) as t:
        for n, data in files.items():
            inf = tarfile.TarInfo(n); inf.size = len(data); t.addfile(inf,io.BytesIO(data))
        n = ('long-directory/' * 10 + 'prefix.txt') if fmt == tarfile.USTAR_FORMAT else 'folder/' + 'é' * 90 + '.txt'
        inf = tarfile.TarInfo(n); inf.size = len(text); t.addfile(inf,io.BytesIO(text))
        inf = tarfile.TarInfo('link'); inf.type = tarfile.SYMTYPE; inf.linkname = '/etc/passwd'; t.addfile(inf)
        inf = tarfile.TarInfo('device'); inf.type = tarfile.CHRTYPE; t.addfile(inf)
    (out / name).write_bytes(b.getvalue())
(out / 'sample.tgz').write_bytes(gzip.compress((out / 'sample.tar').read_bytes()))
with pyzipper.AESZipFile(out / 'encrypted.zip', 'w', encryption=pyzipper.WZ_AES) as zf:
    zf.setpassword(b'fixture-only'); zf.writestr('secret.txt',text)
(out / 'corrupt.zip').write_bytes(b'PK\x03\x04damaged')
(out / 'random.bin').write_bytes(b'not an archive')
(out / 'bzip2.bin').write_bytes(bz2.compress(text))
(out / 'xz.bin').write_bytes(lzma.compress(text))
(out / '7z.bin').write_bytes(b'7z\xbc\xaf\x27\x1c' + bytes(26))
(out / 'rar.bin').write_bytes(b'Rar!\x1a\x07\x01\0' + bytes(32))
(out / 'large-text.zip').write_bytes(zip_bytes({'large.txt':b'x' * (2*1024*1024+31)}))
(out / 'many.zip').write_bytes(zip_bytes({'file%d.txt' % i: str(i).encode() for i in range(3205)}))
(out / 'collapsed.zip').write_bytes(zip_bytes({'folder/file%d.txt' % i:b'x' for i in range(251)}))
(out / 'paths.zip').write_bytes(zip_bytes({'../../escape.txt':text, '/absolute/file.txt':b'ok', 'C:\\temp\\file.txt':b'windows', 'con.txt':b'reserved'}))
(out / 'collisions.zip').write_bytes(zip_bytes({'a/../file.txt':b'a','a/file.txt':b'b'}))
b = bytearray(zip_bytes({'huge.txt':text})); pos = b.index(b'PK\x01\x02'); struct.pack_into('<I',b,pos+24,1500000001); (out / 'oversized.zip').write_bytes(b)
b = bytearray(zip_bytes({'huge.txt':text})); pos = b.index(b'PK\x01\x02'); struct.pack_into('<I',b,pos+24,1); (out / 'lying.zip').write_bytes(b)
b = bytearray(zip_bytes({'broken.txt':text},zipfile.ZIP_STORED)); b[40] ^= 64; (out / 'crc.zip').write_bytes(b)
b = bytearray(gzip.compress(text)); b[-8] ^= 64; (out / 'crc.gz').write_bytes(b)
(out / 'multi.gz').write_bytes(gzip.compress(text)+gzip.compress(text))
(out / 'empty.zip').write_bytes(zip_bytes({}))
(out / 'empty.tar').write_bytes(bytes(10240))
(out / 'expected.json').write_text(json.dumps({n:len(v) for n,v in files.items()}))
print('Created %d fixtures in %s' % (len(list(out.iterdir())), out))
