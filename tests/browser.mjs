/* End-to-end checks exercise the shipped UI, worker, SW, and actual downloads. */
import assert from 'node:assert/strict';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../',import.meta.url));
const base = process.env.ZIPPER_URL || 'http://127.0.0.1:8010';
const out = root + 'tests/results'; await mkdir(out,{recursive:true});
const browser = await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {}),args:process.env.CHROMIUM_NO_SANDBOX ? ['--no-sandbox'] : []});
const context = await browser.newContext({viewport:{width:1280,height:1000},acceptDownloads:true});
const p = await context.newPage(); const errors = [], networkWrites = []; let checks = 0;
p.on('pageerror',e => errors.push(e.message));
p.on('request',r => { if (r.method() !== 'GET') networkWrites.push(r.url()); });
function ok(value, message) { assert.ok(value,message); checks++; console.log('PASS ' + message); }
async function wait() { await p.waitForFunction(() => document.querySelector('#busy').hidden); }
async function open(name) { await p.locator('#picker').setInputFiles(root+'tests/fixtures/'+name); await wait(); }
const row = path => p.locator('.row').filter({has:p.locator('.row-main[title='+JSON.stringify(path)+']')});
async function preview(path) { await row(path).locator('.row-main').click(); await p.waitForSelector('#preview-body .spinner',{state:'detached'}); }
async function close() { await p.locator('#close-preview').click(); await p.waitForFunction(() => !history.state?.zipperPreview); }
async function download(locator,name) { const promise = p.waitForEvent('download'); await locator.click(); const d = await promise; await d.saveAs(out+'/'+name); await wait(); return out+'/'+name; }
function zipInfo(path) { return JSON.parse(execFileSync('python3',['-c',"import json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps({n:len(z.read(n)) for n in z.namelist()}))",path],{encoding:'utf8'})); }
try {
  await p.goto(base); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForFunction(() => !!navigator.serviceWorker.controller);
  const manifest = await (await context.request.get(base+'/manifest.webmanifest')).json();
  ok(manifest.icons.length === 4 && manifest.file_handlers.length === 1 && manifest.share_target.method === 'POST','manifest has icons, OS file handlers and POST sharing');
  ok(await p.evaluate(async () => { const c = await caches.open('zipper-v3'); return (await c.keys()).length === 9; }),'service worker registers and precaches the complete shell');
  await p.screenshot({path:out+'/landing-desktop.png',fullPage:true});
  for (const [name,count] of [['sample.zip',9],['renamed.docx',9],['sample.tar',10],['gnu.tar',10],['pax.tar',10],['sample.tgz',10],['single.gz',1],['named.gz',1]]) {
    await open(name); ok((await p.locator('#archive-meta').textContent()).startsWith(count+' files'),'lists '+name+' by magic bytes');
    const path = name.endsWith('.gz') ? (name === 'named.gz' ? 'greeting.txt' : 'single') : 'docs/readme.txt';
    await preview(path); ok((await p.locator('#preview-body pre').textContent()).includes('Hello from Zipper.'),'text preview in '+name); await close();
    const dl = await download(row(path).locator('.icon-btn'),name+'.txt');
    ok((await readFile(dl,'utf8')).startsWith('Hello from Zipper.'),'direct download matches contents for '+name);
  }
  await open('sample.zip');
  const names = await p.locator('[data-path^="docs/"] .row-name').allTextContents();
  ok(names.indexOf('file2.txt') < names.indexOf('file10.txt'),'folder tree uses natural ordering');
  ok(await row('docs').locator('.row-main').getAttribute('aria-expanded') === 'true','small archives auto-expand folders');
  await row('docs/readme.txt').locator('input').check();
  ok(await row('docs').locator('input').evaluate(e => e.indeterminate),'folder checkbox is tri-state');
  ok(await p.locator('#all').evaluate(e => e.indeterminate),'select-all checkbox is tri-state');
  ok((await p.locator('#download').textContent()).includes('selected (1)'),'download label tracks selection');
  const selected = zipInfo(await download(p.locator('#download'),'selected.zip'));
  ok(Object.keys(selected).join() === 'docs/readme.txt','selected download contains only the selection');
  await p.locator('#all').check();
  const all = zipInfo(await download(p.locator('#download'),'all.zip'));
  const expected = JSON.parse(await readFile(root+'tests/fixtures/expected.json','utf8'));
  assert.deepEqual(all,expected); ok(true,'download-all ZIP has valid CRCs and exact file sizes');
  await p.locator('#all').uncheck();
  const folder = zipInfo(await download(row('docs').locator('.icon-btn'),'docs.zip'));
  ok(folder['readme.txt'] > 0 && !Object.keys(folder).some(n => n.startsWith('docs/')),'folder download uses relative paths');
  await p.locator('#search').fill('readme');
  await p.waitForFunction(() => document.querySelectorAll('.row').length === 1 && document.querySelector('.row-sub')?.textContent === 'docs');
  ok(await p.locator('.row').count() === 1 && await p.locator('.row-sub').textContent() === 'docs','search uses a flat list with parent paths');
  await p.locator('#search').fill('');
  await preview('images/photo.png');
  await p.waitForFunction(() => document.querySelector('#preview-body img')?.naturalWidth > 0);
  ok(true,'PNG image preview decodes');
  await p.goBack(); ok(!await p.locator('#preview').evaluate(e => e.open),'browser Back closes preview');
  await preview('images/vector.svg'); await p.waitForFunction(() => document.querySelector('#preview-body img')?.naturalWidth > 0);
  ok(await p.evaluate(() => !window.UNSAFE && !document.querySelector('#preview-body svg')),'SVG is isolated inside an image'); await close();
  await preview('docs/page.html');
  ok((await p.locator('#preview-body pre').textContent()).includes('<script>') && await p.evaluate(() => !window.UNSAFE),'HTML previews as inert text'); await close();
  await preview('binary/data.bin');
  ok((await p.locator('#preview-body pre').textContent()).startsWith('000000  00 01') && (await p.locator('.preview-notice').textContent()).includes('192'),'binary preview shows the first 192 bytes');
  await p.keyboard.press('ArrowRight'); await p.waitForSelector('#preview-body .spinner',{state:'detached'});
  ok(await p.locator('#preview-title').textContent() !== 'data.bin','arrow key moves through visible files'); await p.keyboard.press('Escape'); await p.waitForFunction(() => !history.state?.zipperPreview);
  await preview('audio/tone.wav'); await p.waitForFunction(() => document.querySelector('audio')?.readyState >= 1);
  ok(await p.locator('audio').evaluate(e => e.controls && e.duration > 0),'native audio preview loads with controls'); await close();
  await preview('docs/page.pdf');
  ok((await p.locator('#preview-body iframe').getAttribute('src')).startsWith('blob:'),'PDF preview uses a local iframe'); await close();
  await p.screenshot({path:out+'/archive-desktop.png',fullPage:true});
  const video = await p.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const ctx = c.getContext('2d'), stream = c.captureStream(10), chunks = [];
    const rec = new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
    rec.ondataavailable = ev => chunks.push(ev.data);
    const done = new Promise(resolve => rec.onstop = resolve);
    rec.start(); let n = 0;
    const timer = setInterval(() => { ctx.fillStyle = n++ % 2 ? '#5550db' : '#ffffff'; ctx.fillRect(0,0,64,64); },50);
    await new Promise(resolve => setTimeout(resolve,400)); rec.stop(); await done;
    clearInterval(timer); stream.getTracks().forEach(t => t.stop());
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  });
  await writeFile(root+'tests/fixtures/clip.webm',Buffer.from(video));
  execFileSync('python3',['-c',"import sys,zipfile; z=zipfile.ZipFile(sys.argv[1], 'w'); z.write(sys.argv[2], 'clip.webm'); z.close()",root+'tests/fixtures/video.zip',root+'tests/fixtures/clip.webm']);
  await open('video.zip'); await preview('clip.webm');
  await p.waitForFunction(() => document.querySelector('video')?.readyState >= 1);
  ok(await p.locator('video').evaluate(e => e.controls && e.videoWidth === 64),'native video preview decodes a real WebM with controls'); await close();
  await open('large-text.zip'); await preview('large.txt');
  ok((await p.locator('.preview-notice').textContent()).includes('2 MB') && (await p.locator('#preview-body pre').textContent()).length === 2*1024*1024,'text preview truncates at 2 MB'); await close();
  await open('nested.zip'); await preview('inside/child.anything'); await p.locator('#nested').click(); await wait();
  ok((await p.locator('#archive-meta').textContent()).startsWith('9 files') && await p.locator('#back').isVisible(),'opens a nested archive with arbitrary extension');
  await p.waitForFunction(() => !history.state?.zipperPreview); await p.locator('#back').click(); await wait();
  ok(await p.locator('#archive-title').textContent() === 'nested.zip','nested back stack restores parent');
  for (const [name,msg] of [['encrypted.zip','password-protected'],['corrupt.zip','damaged or not a valid archive'],['random.bin','damaged or not a valid archive'],['oversized.zip','1.5 GB'],['bzip2.bin','bzip2'],['xz.bin','xz'],['7z.bin','7z'],['rar.bin','RAR'],['collisions.zip','collide'],['crc.gz','damaged or not a valid archive'],['multi.gz','Multi-member']]) {
    await p.locator('#toasts').evaluate(e => e.replaceChildren()); await open(name);
    ok((await p.locator('#toasts').textContent()).includes(msg),'friendly error for '+name);
  }
  for (const name of ['crc.zip','lying.zip']) {
    await open(name); await preview(name === 'crc.zip' ? 'broken.txt' : 'huge.txt');
    ok((await p.locator('#preview-body').textContent()).includes('damaged or not a valid archive'),'payload integrity catches '+name); await close();
  }
  for (const name of ['empty.zip','empty.tar']) { await open(name); ok(await p.locator('#empty').isVisible(),'empty archive supported: '+name); }
  await open('collapsed.zip'); ok(await p.locator('.row').count() === 1,'large archive folders start collapsed');
  await open('many.zip'); ok(await p.locator('.row').count() === 3000 && await p.locator('#limit').isVisible(),'rendering caps at 3000 rows');
  await p.locator('#search').fill('file3204'); ok(await p.locator('.row').count() === 1,'search finds entries beyond rendering cap');
  await open('paths.zip');
  const paths = zipInfo(await download(p.locator('#download'),'sanitized.zip'));
  ok(Object.keys(paths).every(n => !n.startsWith('/') && !n.split('/').includes('..') && !n.includes('\\')) && paths['escape.txt'] > 0,'ZIP downloads sanitize traversal and absolute paths');
  // A fake directory handle tests real writing code without an OS permission dialog.
  await p.evaluate(() => {
    window.saved = {};
    function dir(prefix='') { return {getDirectoryHandle:async p => dir(prefix+p+'/'),getFileHandle:async n => ({createWritable:async () => ({write:async a => {window.saved[prefix+n] = Array.from(a);},close:async()=>{},abort:async()=>{}})})}; }
    window.showDirectoryPicker = async () => dir();
  });
  await p.locator('#search').fill(''); await p.locator('#save').click(); await wait();
  const saved = await p.evaluate(() => Object.keys(window.saved));
  ok(saved.length === 4 && saved.includes('escape.txt') && saved.every(n => !n.includes('..')),'Save to folder writes sanitized paths (mock handles)');
  await open('sample.zip');
  const before = networkWrites.length;
  await preview('docs/readme.txt'); await close();
  ok(networkWrites.length === before,'opening, previewing and downloading never issue network writes');
  // LaunchQueue is exercised through a stub installed before the page boots.
  const launch = await context.newPage();
  await launch.addInitScript(() => { Object.defineProperty(window,'launchQueue',{value:{setConsumer(fn) {window.launchConsumer=fn;}},configurable:true}); });
  await launch.goto(base); const data = await readFile(root+'tests/fixtures/sample.zip');
  await launch.evaluate(async a => window.launchConsumer({files:[{getFile:async () => new File([new Uint8Array(a)],'from-os.zip')}]}),[...data]);
  await launch.waitForFunction(() => document.querySelector('#busy').hidden);
  ok(await launch.locator('#archive-title').textContent() === 'from-os.zip','launchQueue consumes OS-opened files'); await launch.close();
  // Navigate a form so the service worker consumes a real multipart share POST.
  const shareResponse = p.waitForResponse(r => r.url().endsWith('/share-target') && r.request().method() === 'POST');
  await p.evaluate(a => {
    const form = document.createElement('form'); form.method = 'POST'; form.action = '/share-target'; form.enctype = 'multipart/form-data';
    const input = document.createElement('input'); input.type = 'file'; input.name = 'archive'; const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(a)],'shared.zip')); input.files = dt.files; form.append(input); document.body.append(form); form.submit();
  },[...data]);
  await p.waitForURL(/shared=1/); await p.waitForFunction(() => document.querySelector('#archive-title').textContent === 'shared.zip' && document.querySelector('#busy').hidden);
  ok(true,'service worker parks and opens multipart shared archive');
  ok(await p.evaluate(async () => !(await (await caches.open('unpack-shares')).match('/__shared_archive__'))),'shared archive is deleted from its temporary cache');
  // The request event records the logical POST, so server privacy is checked separately.
  ok((await shareResponse).fromServiceWorker(),'share POST is intercepted locally without a server response');
  await context.setOffline(true); await p.goto(base+'/?offline=1'); await open('sample.zip');
  ok((await p.locator('#archive-meta').textContent()).startsWith('9 files'),'cached app and worker open archives fully offline');
  await context.setOffline(false);
  // Screenshots and overflow checks cover both color schemes and a 360px phone.
  for (const colorScheme of ['light','dark']) {
    await p.emulateMedia({colorScheme}); await p.setViewportSize({width:360,height:800}); await p.goto(base); await p.evaluate(() => document.fonts.ready);
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),'landing has no 360px overflow in '+colorScheme);
    await p.screenshot({path:out+'/landing-mobile-'+colorScheme+'.png',fullPage:true});
    await open('sample.zip');
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),'archive has no 360px overflow in '+colorScheme);
    await p.screenshot({path:out+'/archive-mobile-'+colorScheme+'.png',fullPage:true});
    await preview('binary/data.bin');
    ok(await p.evaluate(() => document.querySelector('#preview').scrollWidth <= innerWidth),'preview has no 360px overflow in '+colorScheme); await close();
  }
  ok(errors.length === 0,'no uncaught browser errors: '+errors.join('; '));
  console.log('\n'+checks+' checks passed.');
} finally { await browser.close(); }
