"""Zipper serves an offline app shell. Archive bytes stay in the browser."""
from pathlib import Path
from flask import Flask, jsonify, redirect, send_from_directory

root = Path(__file__).resolve().parent
app = Flask(__name__, static_folder=str(root / 'static'))
# The fallback never reads a share request body or writes an uploaded file.
app.config['MAX_CONTENT_LENGTH'] = 0


@app.after_request
def headers(res):
    res.headers['X-Content-Type-Options'] = 'nosniff'
    res.headers['Referrer-Policy'] = 'no-referrer'
    res.headers['X-Frame-Options'] = 'DENY'
    res.headers['Permissions-Policy'] = 'camera=(), microphone=(), geolocation=()'
    return res


@app.get('/')
def index():
    res = send_from_directory(app.static_folder, 'index.html')
    res.headers['Cache-Control'] = 'no-cache'
    return res


@app.get('/sw.js')
def worker():
    res = send_from_directory(app.static_folder, 'sw.js', mimetype='text/javascript')
    res.headers['Service-Worker-Allowed'] = '/'
    res.headers['Cache-Control'] = 'no-cache'
    return res


@app.get('/manifest.webmanifest')
def manifest():
    res = send_from_directory(app.static_folder, 'manifest.webmanifest',
                              mimetype='application/manifest+json')
    res.headers['Cache-Control'] = 'no-cache'
    return res


@app.route('/share-target', methods=['GET', 'POST'])
def share():
    # Only an active service worker can consume shared files locally.
    return redirect('/?share-error=1', code=303)


@app.get('/healthz')
def health():
    return jsonify(status='ok')


if __name__ == '__main__':
    app.run(host='127.0.0.1', port=8010, debug=False)
