/* Upgrade the real published PWA on one origin, including a pending local share. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../',import.meta.url));
const baseline = '9a51709ad0509188c6d10826717ae247a0d57140';
let upgraded = false, checks = 0;
function ok(value,message) { assert.ok(value,message); checks++; console.log('PASS '+message); }
const mime = {'.js':'text/javascript','.html':'text/html','.webmanifest':'application/manifest+json','.css':'text/css','.svg':'image/svg+xml','.png':'image/png'};
const server = createServer(async (req,res) => {
  const url = new URL(req.url,'http://localhost');
  const path = url.pathname === '/' ? 'static/index.html' : url.pathname === '/sw.js' ? 'static/sw.js' : url.pathname === '/manifest.webmanifest' ? 'static/manifest.webmanifest' : url.pathname.slice(1);
  if (req.method !== 'GET' || !/^static\/[\w.-]+$/.test(path)) { res.writeHead(404); res.end(); return; }
  try {
    const bytes = upgraded ? await readFile(root+path) : execFileSync('git',['show',baseline+':'+path],{cwd:root});
    res.writeHead(200,{'Content-Type':mime[path.slice(path.lastIndexOf('.'))] || 'application/octet-stream','Cache-Control':'no-store','Service-Worker-Allowed':'/'}); res.end(bytes);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const base = 'http://127.0.0.1:'+server.address().port;
const browser = await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {}),args:process.env.CHROMIUM_NO_SANDBOX ? ['--no-sandbox'] : []});
try {
  const context = await browser.newContext(); let p = await context.newPage(); const errors=[];
  context.on('page',page => page.on('pageerror',e => errors.push(e.message)));
  await p.goto(base); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForFunction(() => !!navigator.serviceWorker.controller);
  ok((await p.title()).startsWith('Unpack'),'upgrade begins with the published Unpack app');
  ok(await p.evaluate(async () => (await caches.keys()).includes('unpack-v2')),'published worker has its old shell cache');
  const data = [...await readFile(root+'tests/fixtures/sample.zip')];
  await p.evaluate(async a => {
    const cache = await caches.open('unpack-shares');
    await cache.put('/__shared_archive__',new Response(new Uint8Array(a),{headers:{'X-Unpack-Name':'pending.zip'}}));
    await (await caches.open('unpack-v1')).put('/obsolete',new Response('old shell'));
    await (await caches.open('zipper-v3')).put('/obsolete',new Response('old Zipper shell'));
    await (await caches.open('other-app')).put('/keep',new Response('unrelated'));
  },data);
  upgraded = true;
  await p.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await p.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration()).waiting);
  ok(await p.evaluate(async () => (await navigator.serviceWorker.getRegistration()).active.state === 'activated'),'new worker waits while the old app tab stays open');
  await p.close(); p = await context.newPage(); await p.goto(base);
  await p.waitForFunction(async () => { const keys=await caches.keys(); return keys.includes('zipper-v4') && !keys.includes('unpack-v2'); });
  await p.reload();
  ok(await p.title() === 'Zipper — a little less zipped','landing title changes to Zipper after activation');
  ok(await p.locator('.brand').innerText() === 'zipper.' && await p.locator('.brand').getAttribute('aria-label') === 'Zipper home','visible and accessible branding use Zipper');
  const manifest = await (await context.request.get(base+'/manifest.webmanifest')).json();
  ok(manifest.name === 'Zipper — Private Archive Viewer' && manifest.short_name === 'Zipper','install manifest uses Zipper');
  ok(manifest.id === '/' && manifest.scope === '/' && manifest.start_url === '/','existing installed PWA identity is preserved');
  ok(await p.evaluate(async () => (await (await caches.open('zipper-v4')).keys()).length === 9),'new worker caches the complete nine-file shell');
  ok(await p.evaluate(async () => { const k=await caches.keys(); return !k.includes('unpack-v1') && !k.includes('unpack-v2') && !k.includes('zipper-v3') && k.includes('other-app'); }),'activation removes old shells and preserves unrelated caches');
  ok(await p.evaluate(async () => !!await (await caches.open('unpack-shares')).match('/__shared_archive__')),'pending private share survives cache migration');
  await p.goto(base+'/?shared=1');
  await p.waitForFunction(() => document.querySelector('#archive-title').textContent === 'pending.zip' && document.querySelector('#busy').hidden);
  ok(await p.title() === 'pending.zip — Zipper','pending share opens with Zipper viewer branding');
  ok(await p.evaluate(async () => !await (await caches.open('unpack-shares')).match('/__shared_archive__')),'legacy pending share is deleted after pickup');
  await p.locator('#mode-pack').click();
  ok(await p.title() === 'Create an archive — Zipper','packing title uses Zipper');
  await p.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  ok((await p.locator('#toasts').innerText()).includes('Zipper is installed.'),'installation toast uses Zipper');
  await context.setOffline(true); await p.goto(base);
  ok(await p.title() === 'Zipper — a little less zipped','migrated app opens offline with Zipper branding');
  await p.locator('#picker').setInputFiles(root+'tests/fixtures/sample.zip');
  await p.waitForFunction(() => !document.querySelector('#archive').hidden && document.querySelector('#busy').hidden);
  ok(await p.title() === 'sample.zip — Zipper','migrated offline viewer still opens archives');
  ok(errors.length === 0,'no uncaught errors during migration');
  console.log('\n'+checks+' checks passed.');
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
