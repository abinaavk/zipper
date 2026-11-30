#!/usr/bin/env bash
# The runner owns only its own Gunicorn process; an external server is reused.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p tests/results
python3 tests/make_fixtures.py
python3 scripts/verify_server.py | tee tests/results/server.log
unpack_pid=''
cleanup() {
    if [ -n "$unpack_pid" ]; then
        kill "$unpack_pid" 2>/dev/null || true
        wait "$unpack_pid" 2>/dev/null || true
    fi
}
trap cleanup EXIT
if [ -z "${UNPACK_URL:-}" ]; then
    python3 - <<'PYTEST'
import socket
s = socket.socket()
try:
    s.bind(('127.0.0.1', 8011))
except OSError:
    raise SystemExit('Test port 8011 is busy. Set UNPACK_URL to reuse an existing server.')
finally:
    s.close()
PYTEST
    export UNPACK_URL=http://127.0.0.1:8011
    python3 -m gunicorn -w 2 -b 127.0.0.1:8011 --no-control-socket --access-logfile /dev/null app:app > tests/results/gunicorn.log 2>&1 &
    unpack_pid=$!
    # Bounded startup check; do not mistake some other process for this server.
    python3 - <<'PY'
import time
import urllib.request
for i in range(50):
    try:
        with urllib.request.urlopen('http://127.0.0.1:8011/healthz', timeout=1) as r:
            assert r.status == 200
        break
    except Exception:
        time.sleep(0.1)
else:
    raise SystemExit('Gunicorn did not become healthy')
PY
    kill -0 "$unpack_pid"
fi
node tests/browser.mjs | tee tests/results/browser.log
node tests/packing.mjs | tee tests/results/packing.log
