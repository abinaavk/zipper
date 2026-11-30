/* Exercise browser-only creation using real files, Python decoders and the shipped viewer. */
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir, open} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../',import.meta.url)), out = root+'tests/results';
const base = process.env.ZIPPER_URL || 'http://127.0.0.1:8010';
await mkdir(out,{recursive:true});
const dir = root+'tests/fixtures/packing-project', loose = root+'tests/fixtures/packing-loose';
await mkdir(dir+'/notes',{recursive:true}); await mkdir(dir+'/images',{recursive:true}); await mkdir(loose,{recursive:true});
const contents = {
  'notes/readme.txt':Buffer.from('Packed privately.\nHello, 世界!\n'),
  'notes/café-世界.txt':Buffer.from('Unicode paths stay intact.\n'),
  'images/photo.png':Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jV5kAAAAASUVORK5CYII=','base64'),
  'empty.txt':Buffer.alloc(0),
  'binary.bin':Buffer.from(Array.from({length:700123},(_,i) => i*73%256))
};
for (const [n,b] of Object.entries(contents)) await writeFile(dir+'/'+n,b);
await writeFile(loose+'/extra.txt','Another batch.');
const huge = await open(loose+'/too-big.bin','w'); await huge.truncate(1500000001); await huge.close();
const hash = b => createHash('sha256').update(b).digest('hex');
function zipInfo(path) {
  return JSON.parse(execFileSync('python3',['-c',"import json,sys,zipfile,hashlib; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps({n:hashlib.sha256(z.read(n)).hexdigest() for n in z.namelist()}))",path],{encoding:'utf8'}));
}
const expected = prefix => Object.fromEntries(Object.entries(contents).map(([n,b]) => [prefix+n,hash(b)]));
const browser = await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {}),args:process.env.CHROMIUM_NO_SANDBOX ? ['--no-sandbox'] : []});
const context = await browser.newContext({viewport:{width:1280,height:1000},acceptDownloads:true});
const p = await context.newPage(), errors = [], requests = []; let checks = 0;
p.on('pageerror',e => errors.push(e.message)); p.on('request',r => requests.push({url:r.url(),method:r.method()}));
function ok(value,message) { assert.ok(value,message); checks++; console.log('PASS '+message); }
async function wait() { await p.waitForFunction(() => document.querySelector('#busy').hidden); }
async function files(paths) { await p.locator('#pack-picker').setInputFiles(paths); await wait(); }
async function folder() { await p.locator('#pack-dir').setInputFiles(dir); await wait(); }
async function clear() { if (await p.locator('#pack-clear').isEnabled()) await p.locator('#pack-clear').click(); await p.locator('#pack-format').selectOption('zip'); }
async function create(name) {
  const dl = p.waitForEvent('download'); await p.locator('#pack-create').click(); const d = await dl;
  await d.saveAs(out+'/'+name); await wait(); return {path:out+'/'+name,name:d.suggestedFilename()};
}
async function inject(es) {
  await p.evaluate(es => {
    const dt = new DataTransfer();
    for (const e of es) {
      const f = new File([e.text || 'safe bytes'],e.name);
      if (e.path) Object.defineProperty(f,'webkitRelativePath',{value:e.path});
      dt.items.add(f);
    }
    const input = document.querySelector('#pack-picker'); input.files = dt.files; input.dispatchEvent(new Event('change'));
  },es); await wait();
}
try {
  await p.goto(base); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForFunction(() => !!navigator.serviceWorker.controller);
  await p.locator('#mode-pack').click();
  ok(await p.locator('#packing').isVisible() && await p.locator('#pack-create').isDisabled(),'create mode starts with an accessible empty queue');
  await files(Object.keys(contents).map(n => dir+'/'+n));
  ok(await p.locator('.pack-row').count() === 5 && await p.locator('#pack-summary').textContent() === '5 files · 700.3 KB','multiple real files show queue count and total bytes');
  await p.locator('#pack-name').fill('../../my-files.zip');
  const zipped = await create('packed-files.zip');
  assert.deepEqual(zipInfo(zipped.path),Object.fromEntries(Object.entries(contents).map(([n,b]) => [n.split('/').pop(),hash(b)])));
  ok(zipped.name === 'my-files.zip','ZIP is byte-exact for text, Unicode, PNG, empty and multi-chunk binary files; download name is safe');
  await p.locator('#pack-view').click(); await wait();
  ok((await p.locator('#archive-meta').textContent()).startsWith('5 files') && await p.locator('#packing').isHidden(),'new ZIP opens in the existing viewer');
  await p.locator('.row-main[title="readme.txt"]').click(); await p.waitForSelector('#preview-body pre');
  ok((await p.locator('#preview-body pre').textContent()).includes('Hello, 世界!'),'created text previews correctly');
  await p.locator('#close-preview').click(); await p.waitForFunction(() => !history.state?.zipperPreview);
  await p.locator('#mode-pack').click(); ok(await p.locator('.pack-row').count() === 5,'switching tools preserves the packing queue');
  await p.locator('#mode-open').click(); ok(await p.locator('#archive-title').textContent() === 'my-files.zip','switching tools preserves the viewer');
  await p.locator('#mode-pack').click();
  const again = p.waitForEvent('download'); await p.locator('#pack-again').click(); const d = await again; await d.saveAs(out+'/packed-again.zip');
  ok(hash(await readFile(out+'/packed-again.zip')) === hash(await readFile(zipped.path)),'download again reuses the verified archive');
  await p.locator('.pack-row button').first().click();
  ok(await p.locator('.pack-row').count() === 4 && await p.locator('#pack-result').isHidden(),'removing a file updates queue and clears the previous result');
  await p.locator('#pack-format').selectOption('gz');
  ok(await p.locator('#pack-create').isDisabled() && (await p.locator('#pack-format-note').textContent()).includes('exactly one'),'GZIP clearly requires exactly one file');
  await clear(); await folder(); await files(loose+'/extra.txt');
  const packedFolder = await create('packed-folder.zip');
  assert.deepEqual(zipInfo(packedFolder.path),{...expected('packing-project/'),'extra.txt':hash(Buffer.from('Another batch.'))});
  ok(true,'folder picker preserves selected root, nested folders and Unicode paths across added batches');
  await files(loose+'/extra.txt');
  ok(await p.locator('.pack-row').count() === 6 && (await p.locator('#toasts').textContent()).includes('collide'),'duplicate additions are refused without changing the existing queue');
  await inject([{name:'packing-project'}]);
  ok(await p.locator('.pack-row').count() === 6 && (await p.locator('#toasts').textContent()).includes('conflicting file and folder'),'file/folder conflicts are refused');
  await files(loose+'/too-big.bin');
  ok(await p.locator('.pack-row').count() === 6 && (await p.locator('#toasts').textContent()).includes('1.5 GB'),'oversized real file is refused from metadata before reading bytes');
  await clear(); await inject([{name:'a:b.txt'},{name:'a?b.txt'}]);
  ok(await p.locator('.pack-row').count() === 0,'paths colliding after sanitizing reject the entire new batch');
  await inject([{name:'Report.txt'},{name:'report.txt'}]);
  ok(await p.locator('.pack-row').count() === 0,'case-insensitive filename collisions are refused');
  await inject([{name:'a.txt',path:'Folder/a.txt'},{name:'b.txt',path:'folder/b.txt'}]);
  ok(await p.locator('.pack-row').count() === 0,'case-insensitive folder aliases are refused');
  await inject([{name:'evil.txt',path:'../../safe\\..\\CON.txt',text:'sanitized bytes'},{name:'proto.txt',path:'__proto__/constructor.txt',text:'ordinary path'}]);
  const safeZip = zipInfo((await create('packed-safe.zip')).path);
  assert.deepEqual(safeZip,{'safe/_CON.txt':hash(Buffer.from('sanitized bytes')),'__proto__/constructor.txt':hash(Buffer.from('ordinary path'))});
  ok(true,'traversal, separators and reserved names sanitize to safe relative ZIP paths without prototype-key loss');
  await clear();
  await p.evaluate(() => {
    const dt = new DataTransfer(); dt.items.add(new File(['first drop'],'drop-one.txt')); dt.items.add(new File([new Uint8Array([0,1,255])],'drop-two.bin'));
    window.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));
  }); await wait();
  assert.deepEqual(zipInfo((await create('packed-drop.zip')).path),{'drop-one.txt':hash(Buffer.from('first drop')),'drop-two.bin':hash(Buffer.from([0,1,255]))});
  ok(true,'packing-mode drop includes every dropped file with exact bytes');
  await p.evaluate(() => {
    const dt = new DataTransfer(); dt.items.add(new File(['ignored'],'folder'));
    // Native folder dragging is unavailable headlessly; stub the browser entry API.
    const proto = Object.getPrototypeOf(dt.items[0]), get = proto.webkitGetAsEntry;
    proto.webkitGetAsEntry = () => ({isDirectory:true});
    try { window.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true})); }
    finally { proto.webkitGetAsEntry = get; }
  });
  ok(await p.locator('.pack-row').count() === 2 && (await p.locator('#toasts').textContent()).includes('Use Add folder'),'folder drops direct users to the folder picker without adding partial content');
  await clear(); await files(dir+'/notes/readme.txt'); await p.locator('#pack-format').selectOption('gz'); await p.locator('#pack-name').fill('compressed.gz');
  const gz = await create('packed-single.gz');
  const raw = execFileSync('python3',['-c','import gzip,sys; sys.stdout.buffer.write(gzip.decompress(open(sys.argv[1],"rb").read()))',gz.path]);
  ok(gz.name === 'compressed.gz' && hash(raw) === hash(contents['notes/readme.txt']),'single-file GZIP decodes byte-exactly with Python');
  await p.locator('#pack-view').click(); await wait();
  ok(await p.locator('.row-main[title="readme.txt"]').count() === 1,'GZIP retains the ASCII source filename inside');
  await p.locator('#mode-pack').click(); await clear(); await files(dir+'/empty.txt'); await p.locator('#pack-format').selectOption('gz');
  const empty = await create('packed-empty.gz');
  ok(execFileSync('python3',['-c','import gzip,sys; print(len(gzip.decompress(open(sys.argv[1],"rb").read())))',empty.path],{encoding:'utf8'}).trim() === '0','empty-file GZIP is valid');
  await clear(); await files(dir+'/notes/café-世界.txt'); await p.locator('#pack-format').selectOption('gz'); await p.locator('#pack-name').fill('世界');
  await create('packed-unicode.gz'); await p.locator('#pack-view').click(); await wait();
  ok(await p.locator('.row-main[title="世界"]').count() === 1,'Unicode GZIP uses its safe output basename when no portable header name exists');
  await p.locator('#mode-pack').click(); await clear();
  await context.setOffline(true); await p.goto(base+'/?offline-packing=1'); await p.locator('#mode-pack').click(); await folder();
  const offline = await create('packed-offline.zip'); assert.deepEqual(zipInfo(offline.path),expected('packing-project/'));
  ok(true,'cached app, worker and local fflate create a byte-exact ZIP completely offline');
  await clear(); await files(dir+'/notes/readme.txt'); await p.locator('#pack-format').selectOption('gz');
  const offlineGz = await create('packed-offline.gz');
  ok(execFileSync('python3',['-c','import gzip,sys; print(len(gzip.decompress(open(sys.argv[1],"rb").read())))',offlineGz.path],{encoding:'utf8'}).trim() === String(contents['notes/readme.txt'].length),'GZIP creation also works offline');
  await context.setOffline(false);
  ok(requests.every(r => r.method === 'GET' && r.url.startsWith(base+'/')),'packing makes no upload requests or external connections');
  ok(await p.evaluate(async () => (await caches.keys()).includes('zipper-v3')),'updated app shell is cached as zipper-v3');
  for (const colorScheme of ['light','dark']) {
    await p.emulateMedia({colorScheme}); await p.setViewportSize({width:360,height:800}); await clear();
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),'empty packing layout fits 360px in '+colorScheme);
    await folder(); await inject([{name:'long.txt',path:'long-folder/'+('long-name-'.repeat(20))+'.txt'}]); await p.locator('#pack-name').fill('my-phone-archive');
    await create('packed-mobile-'+colorScheme+'.zip');
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),'queue, long paths, form and download result fit 360px in '+colorScheme);
    ok(await p.locator('.pack-row button').first().evaluate(e => { const r=e.getBoundingClientRect(); return r.width >= 44 && r.height >= 44 && e.hasAttribute('aria-label'); }),'queue removal has a labelled 44px touch target in '+colorScheme);
    await p.evaluate(() => window.scrollTo(0,0));
    await p.screenshot({path:out+'/packing-mobile-'+colorScheme+'.png',fullPage:true});
  }
  await p.setViewportSize({width:1280,height:1000}); await p.emulateMedia({colorScheme:'light'}); await p.evaluate(() => window.scrollTo(0,0)); await p.screenshot({path:out+'/packing-desktop.png',fullPage:true});
  ok(errors.length === 0,'packing has no uncaught browser errors: '+errors.join('; '));
  console.log('\n'+checks+' packing checks passed.');
} finally { await browser.close(); }
