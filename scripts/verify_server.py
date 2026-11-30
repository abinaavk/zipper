"""Check production route semantics without starting an extra HTTP server."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app import app

c = app.test_client()
for url in ['/', '/sw.js', '/manifest.webmanifest', '/healthz', '/static/app.js', '/missing']:
    r = c.get(url)
    for key, value in [('X-Content-Type-Options', 'nosniff'), ('Referrer-Policy', 'no-referrer'), ('X-Frame-Options', 'DENY')]:
        assert r.headers[key] == value, (url, key)
    if url in ['/', '/sw.js']:
        assert r.headers['Cache-Control'] == 'no-cache'
    print('PASS headers: ' + url)
assert c.get('/sw.js').headers['Service-Worker-Allowed'] == '/'
assert c.get('/sw.js').mimetype == 'text/javascript'
assert c.get('/manifest.webmanifest').mimetype == 'application/manifest+json'
assert c.get('/healthz').json == {'status': 'ok'}
# No fallback handler may call form parsing, read an archive, or retain its body.
r = c.post('/share-target', data=b'archive bytes must never be parsed', content_type='application/octet-stream')
assert r.status_code == 303 and r.headers['Location'] == '/?share-error=1'
assert c.post('/').status_code == 405
print('PASS routes, MIME types, root SW scope, and body-free share fallback')
