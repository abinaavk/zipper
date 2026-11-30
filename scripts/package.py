"""Package complete source files, fixtures, and evidence without local state."""
from pathlib import Path
import hashlib
import zipfile

root = Path(__file__).resolve().parents[1]
paths = []
for base in ['static', 'deploy', 'scripts', 'tests']:
    for p in (root / base).rglob('*'):
        if p.is_file() and not any(s in p.parts for s in ['node_modules', '__pycache__']):
            paths.append(p)
paths += [root / n for n in ['app.py', 'requirements.txt', 'README.md', '.gitignore']]
paths.sort()
out = root / 'dist'
out.mkdir(exist_ok=True)
checksums = '\n'.join(hashlib.sha256(p.read_bytes()).hexdigest() + '  ' + str(p.relative_to(root)) for p in paths) + '\n'
(out / 'SHA256SUMS.txt').write_text(checksums)
with zipfile.ZipFile(out / 'zipper-complete.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    for p in paths:
        z.write(p, 'zipper/' + str(p.relative_to(root)))
    z.write(out / 'SHA256SUMS.txt', 'zipper/SHA256SUMS.txt')
print(str(out / 'zipper-complete.zip'))
print('%d complete files plus checksums' % len(paths))
