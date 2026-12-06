# Zipper

Browser archive viewer and packer — Flask and JavaScript; archive contents stay on your device.

**Tech stack:** Python, Flask, vanilla JavaScript, Web Workers, fflate and service worker.

**Status:** TODO — owner to confirm active / finished / archived. See the existing verification notes for current implementation limits.


Source: [abinaavk/zipper](https://github.com/abinaavk/zipper).

A free, public archive viewer and packer. Open an archive to browse, preview and download files, or choose files and folders to create a ZIP or GZIP entirely in your browser. No account, database, analytics, CDN, or archive upload. Flask serves the application; a local browser worker handles archives.

## Run locally

Use Python 3.10 or newer on Ubuntu Server or Raspberry Pi OS (64-bit recommended).

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python app.py
```

Open **http://127.0.0.1:8010**. For a production-like local run:

```bash
gunicorn -w 2 -b 127.0.0.1:8010 --no-control-socket --access-logfile /dev/null app:app
```

No frontend build or Node dependency is needed to run the app. HTTPS or localhost is needed for service workers and directory access. A phone accessing a plain HTTP LAN address can browse archives, but cannot use all PWA features.

## Features

- ZIP and ZIP-based packages regardless of extension: ZIP, JAR, WAR, APK, AAB, IPA, EPUB, WHL, XPI, DOCX, XLSX, PPTX, ODT, ODS, ODP.
- TAR, TAR.GZ/TGZ, and single-file GZ, detected from bytes. TAR supports ustar prefixes, GNU long names, and byte-counted UTF-8 pax records, including global records.
- Folders first, natural sorting, folder counts/sizes, collapse controls, automatic expansion for at most 250 files, tri-state selection, select all, and live flat-path search.
- At most 3,000 rows render at once; search still finds any indexed file. Search `/` focuses the search field.
- Full-screen image (including SVG as an image), native video/audio, PDF, text/code, and binary hex previews. Text truncates at 2 MiB; hex shows 192 bytes. HTML is inert text.
- Previous/next visible files with arrow keys, Escape, and phone/browser Back. Nested archive opening supports eight levels and an explicit parent back button.
- Direct file downloads; folder ZIPs with relative paths; selected/all ZIPs generated with fflate. Supported browsers can save files directly into a chosen directory.
- Light/dark themes, 44px controls, mobile layouts, safe-area support, status overlays, errors, and visible focus indicators.
- Offline app shell, install instructions, OS file handlers via `launchQueue`, and Android multipart share-target handling where supported.

## Archive tools

The home screen has a large **Select archive to unzip** button and shortcuts for **Create ZIP**, **View archive**, **Convert to ZIP**, and **Create GZIP**. The header menu groups the same tools for quick access on a phone, with keyboard and Escape support. Switching tools keeps the current archive and packing queue.

**Convert to ZIP** opens a TAR, TAR.GZ/TGZ or single-file GZ in the viewer. Choose **Download all** to create a ZIP with its files and paths. Select individual files first to convert only those files. This menu exposes the supported browser workflows; ZIP editing, merging, splitting, password tools and RAR/7z/BZ2/XZ/ISO conversion are not implemented.

## Create an archive

Choose **Create archive**, then **Add files** (multiple files) or **Add folder**. Folder selection includes the selected folder name and all of its files with relative subfolder paths. Add more batches, review paths and sizes, remove individual files, or clear the queue. File drops add all dropped files in this view; use **Add folder** for folders. Switching back to **Open archive** preserves both the queue and current viewer until the tab closes or reloads.

Choose a download name and format, then **Create and download**. A progress overlay keeps the page responsive while locally vendored fflate compresses file slices in a worker. The result offers **Download again** and **View archive** for checking the output without uploading it.

- **ZIP** is the default for multiple files and folders, with DEFLATE compression and UTF-8 paths. Files retain their exact bytes, including empty files. It is an ordinary ZIP, not ZIP64, and does not encrypt files.
- **GZIP** compresses exactly one file, without folder paths. ASCII source basenames are included in the gzip header; for Unicode source names, the header name is omitted for compatibility and viewers use the download basename instead. Choose ZIP to retain Unicode names exactly.
- The complete queue is checked before reading bytes: a maximum of 60,000 files, 1.5 GB total input and 1.5 GB output, safe relative paths, and no duplicate, case-insensitive, or file/folder path collisions. An invalid addition leaves the existing queue intact. Sanitized names appear in the queue; resolve collisions by removing or renaming source files.
- Folder selection depends on the browser’s directory input support; file selection remains available everywhere. Empty directories, symlinks, filesystem permissions and original timestamps are not retained. Archives are built in memory, so practical limits are much lower on phones; there is no cancellation, split output or streaming download to disk. This flow creates ZIP and single-file GZIP; it does not create TAR/TGZ or password-protected archives.
- The queue and result stay in this tab’s memory. Reloading clears them. After an initial successful visit, packing and viewing work offline with no network requests for file contents.

## Files

```text
app.py
requirements.txt
README.md
static/
  index.html
  style.css
  app.js                 UI and local archive worker
  sw.js                  Offline caching and local share interception
  manifest.webmanifest
  fflate.min.js          Pinned fflate 0.8.3 UMD distribution
  fflate.LICENSE         Upstream MIT license
  icon.svg
  icon-192.png
  icon-512.png
  icon-maskable-512.png
scripts/
  generate_icons.py      Python standard library only
  package.py             Reproducible source handoff and checksum list
  verify_server.py       Route/header/fallback checks
  test.sh                Run fixture, server, and browser checks
deploy/
  zipper.service
  nginx.conf
tests/
  make_fixtures.py
  browser.mjs
  tools.mjs              Tools menu, native pickers, conversion integrity and mobile layouts
  branding.mjs           Branding and upgrade from the previous PWA cache
  packing.mjs            ZIP/GZIP creation, paths, privacy, offline and mobile checks
  package.json
  package-lock.json
  requirements.txt
  fixtures/              Generated real archive fixtures
  results/               Verification report, downloads, and screenshots
```

## Deployment

These commands assume the complete project has been copied to `/opt/zipper`. Create the service user and install the OS dependencies:

```bash
sudo apt update
sudo apt install python3 python3-venv nginx
sudo useradd --system --home /opt/zipper --shell /usr/sbin/nologin zipper
sudo python3 -m venv /opt/zipper/.venv
sudo /opt/zipper/.venv/bin/python -m pip install -r /opt/zipper/requirements.txt
sudo chown -R root:zipper /opt/zipper
sudo chmod -R u=rwX,g=rX,o= /opt/zipper
sudo cp /opt/zipper/deploy/zipper.service /etc/systemd/system/zipper.service
sudo cp /opt/zipper/deploy/nginx.conf /etc/nginx/sites-available/zipper
sudo ln -s /etc/nginx/sites-available/zipper /etc/nginx/sites-enabled/zipper
sudo nginx -t
sudo systemctl daemon-reload
sudo systemctl enable --now zipper
sudo systemctl reload nginx
curl --fail http://127.0.0.1:8080/healthz
```

For an existing Unpack deployment, stop and disable `unpack.service` before enabling `zipper.service`, copy the project into `/opt/zipper`, and replace the old Nginx site link with the Zipper site. Do not run both services on port 8010. If the Zipper service user or Nginx symlink already exists, reuse it. Inspect failures with `sudo journalctl -u zipper -n 50`. Gunicorn runs two workers on `127.0.0.1:8010`. The supplied Nginx listener is only on `127.0.0.1:8080`, ready for a same-host tunnel. Adjust existing Nginx sites if they conflict. The server never needs archive storage or a writable application directory. Gunicorn's optional control socket is disabled so the hardened service does not need a writable home directory.

The configuration disables HTTP access logs; it does not install analytics. Your hosting provider or Cloudflare may retain network metadata under their policies. No archive bytes are sent by normal file-open, preview, or download operations.

### Cloudflare Tunnel

Install `cloudflared` using Cloudflare's instructions for your CPU architecture. Create a named tunnel under your account and configure its public hostname to point to **http://127.0.0.1:8080**. A local tunnel configuration has an ingress entry for your chosen hostname with that service address, followed by a catch-all `http_status:404` entry. Install/run the tunnel as a system service and enable HTTPS for the public hostname. No inbound router port forwarding is needed.

Keep tunnel credentials outside this repository with restrictive file permissions. Do not point the tunnel at Flask's development server. Avoid Cloudflare caching rules that override `no-cache` for `/`, `/sw.js`, or the manifest; let the service worker manage the app shell. Keep `/share-target` same-origin and allow installed-browser service worker interception.

For a public deployment, confirm the manifest and `/sw.js` load over HTTPS, install once, then try opening the installed app in airplane mode. File handlers, share targets, installation prompts, and directory selection depend on browser and OS support.

## Privacy and safety decisions

- The ZIP central directory is walked before extraction. Encryption flags, compression methods, declared sizes, offsets and central records are checked. ZIP CRCs and GZ CRC/size are verified when bytes are extracted.
- Archives with more than **1,500,000,000 bytes (decimal 1.5 GB)** declared unpacked content are refused. Compressed input also has that cap. Streaming decompression checks actual output against the limit and declared size. The cap is a refusal threshold, not a promise that a phone can process files that large.
- TAR metadata is validated with checksums and bounds. Symlinks, hard links, devices and FIFOs are skipped. Sparse TAR entries are refused.
- Paths drop empty, `.` and `..` segments, normalize separators, remove dangerous Windows filename characters and reserved device names, and reject exact path/file-folder collisions. The directory writer sanitizes again. Existing files in a folder you choose can be replaced; choose an empty destination when preserving existing files matters. A directory save is sequential and can leave already-written files if it fails or is interrupted.
- No archive content is inserted with `innerHTML`. SVG uses `<img>`, HTML uses `textContent`, and PDFs have an explicit PDF blob MIME type. Blob URLs are revoked after use.
- Single-file GZ names use the gzip filename header where present, otherwise the original filename without `.gz`/`.gzip`.
- For Android sharing, the active service worker intercepts the multipart POST, caches one local file, redirects to `/?shared=1`, and the page deletes that cache entry before opening. A failed pickup can leave that one local file until another share or site-data clearing. Shared files never enter the server handler in a controlled installed app. Nginx's fallback immediately redirects without proxying the body; Flask's fallback never reads or saves it. Opening/installing the app once is required before sharing.
- Security response headers include `nosniff`, `no-referrer`, and `DENY` framing. No CSP blocks local blob previews.

## Limitations

7z, RAR, bzip2 and xz are detected and explained, but not decompressed. Password-protected ZIPs, split ZIPs, ZIP64, self-extracting ZIP executables, sparse TAR, multi-member gzip, and ZIP compression other than store/DEFLATE are unsupported. Zip-based documents are browsed as archives; there is no Office or EPUB document renderer. Archive permissions and timestamps are not preserved in new ZIPs.

Archives are kept in memory, including the current nested stack. Large archives and long filenames can exhaust a device well below the 1.5 GB limit. There is no streaming-to-disk ZIP export or cancellation control. Browser media codecs and native PDF viewers vary; download is always available when a preview cannot decode. Directory export cannot bypass OS filename rules, case-insensitive name conflicts, disk quotas, or permission prompts. In the viewer, only the first file in a multi-file drop, share, or OS launch is opened. In the packing view, all dropped files are added to the queue.

Offline use requires a successful initial app-shell cache. A new service worker waits until existing tabs close; this avoids replacing the active service worker during archive work. Cached shell files use stale-while-revalidate, so close/reopen after updates. The current Zipper release uses `zipper-v4` and removes old `unpack-*` and `zipper-*` app-shell caches on activation. The internal `unpack-shares` handoff and its header remain compatible so a pending local share survives the rename. The PWA identity (`id`, start URL and scope) stays `/` for existing installations. Native install/share/file-association behavior needs a real-device check; headless tests validate the API plumbing and local share interception, not an Android or iOS system sheet.

## Development and verification

Regenerate icons without Pillow or an image build tool:

```bash
python3 scripts/generate_icons.py
```

Install test dependencies, including Node.js 20 or newer (production does not need these):

```bash
. .venv/bin/activate
python -m pip install -r tests/requirements.txt
npm ci --prefix tests
npx --prefix tests playwright install --with-deps chromium
bash scripts/test.sh
```

The runner creates actual ZIP, TAR, TGZ, GZ, nested and encrypted archives, plus malformed, oversized, checksum, path-traversal, Unicode pax/GNU and rendering-cap fixtures. Browser tests use Playwright against Gunicorn, reopen generated downloads with Python's `zipfile` CRC verification, exercise previews/navigation/selection, check manifest/service worker/local multipart sharing and offline use, and check no horizontal overflow at **360px in both themes**. The packing suite checks real files/folders, byte-exact ZIP/GZIP downloads, sanitized paths and collision refusal, selection editing, switching tools, offline creation and phone layouts. Directory-write handles and launchQueue input are stubbed; real browser DOM, archive parsing, writes to those handles and all downloads are exercised. The branding suite starts a temporary loopback server and upgrades the published Unpack PWA to Zipper on the same origin, checking waiting activation, cache cleanup, pending-share pickup, install identity and offline viewing. It requires a Git checkout containing baseline commit `9a51709ad0509188c6d10826717ae247a0d57140`; use a full clone for this suite. Results and screenshots are written under `tests/results/`.

Set `ZIPPER_URL` to use an already-running server. Optional constrained-environment overrides: `PLAYWRIGHT_MODULE`, `CHROMIUM_PATH`, and `CHROMIUM_NO_SANDBOX=1` (only for an isolated test container). Fonts and system libraries must be installed for useful screenshots.

**After every shell/script/style/icon change, bump `VER` in `static/sw.js` and the expected cache names in all three browser suites.** Keep the shell list current. Refresh dependency pins deliberately and repeat the tests. fflate is vendored from [the upstream package](https://github.com/101arrowz/fflate) with its license retained. PWA support follows the browser's [share-target](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/share_target) and [file-handling](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/file_handlers) APIs.

Suggested next step: deploy to your HTTPS tunnel hostname, then test install, Android sharing, iOS Back and Safari preview behavior on a real phone.

## Reuse

TODO: Confirm whether this project is intended for reuse and choose a project license. Existing dependency/font/vendor notices keep their own terms; they do not license this entire repository.
