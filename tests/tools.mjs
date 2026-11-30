/* Check the screenshot-inspired navigation through real pickers and archive output. */
import assert from 'node:assert/strict';
import {readFile, mkdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../',import.meta.url)), out = root+'tests/results';
const base = process.env.ZIPPER_URL || 'http://127.0.0.1:8010';
await mkdir(out,{recursive:true});
const browser = await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {}),args:process.env.CHROMIUM_NO_SANDBOX ? ['--no-sandbox'] : []});
const context = await browser.newContext({acceptDownloads:true});
const p = await context.newPage(), errors=[], requests=[]; let checks=0;
p.on('pageerror',e=>errors.push(e.message)); p.on('request',r=>requests.push(r));
function ok(v,s) { assert.ok(v,s); checks++; console.log('PASS '+s); }
async function wait() { await p.waitForFunction(()=>document.querySelector('#busy').hidden); }
async function menu() { await p.locator('#tools-open').click(); }
async function choose(locator,name) { const picker=p.waitForEvent('filechooser'); await locator.click(); await (await picker).setFiles(root+'tests/fixtures/'+name); await wait(); }
const item=tool=>p.locator('#tools [data-tool="'+tool+'"]');
try {
  await p.goto(base); await p.evaluate(()=>navigator.serviceWorker.ready); await p.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await menu(); ok(await p.locator('#tools').evaluate(e=>e.open) && await p.locator('#tools-open').getAttribute('aria-expanded') === 'true','header opens an accessible tools dialog');
  for(let i=0;i<12;i++) await p.keyboard.press('Tab');
  ok(await p.evaluate(()=>document.querySelector('#tools').contains(document.activeElement)),'keyboard focus stays inside the open menu');
  await p.keyboard.press('Escape'); await p.waitForFunction(()=>document.querySelector('#tools-open').getAttribute('aria-expanded') === 'false');
  ok(await p.locator('#tools-open').evaluate(e=>e===document.activeElement),'Escape closes menu and returns focus');
  await menu(); await p.locator('#tools-close').click(); ok(!await p.locator('#tools').evaluate(e=>e.open),'close button dismisses menu');
  await menu(); await p.mouse.click(2,2); ok(!await p.locator('#tools').evaluate(e=>e.open),'backdrop dismisses menu');
  await menu(); await item('zip').click();
  ok(await p.locator('#packing').isVisible() && await p.locator('#pack-format').inputValue() === 'zip','Create ZIP opens the ZIP packing tool');
  await p.locator('#pack-picker').setInputFiles(root+'tests/fixtures/packing-project/notes/readme.txt'); await wait();
  await menu(); await item('gz').click();
  ok(await p.locator('.pack-row').count() === 1 && await p.locator('#pack-format').inputValue() === 'gz','GZIP shortcut selects its format and preserves queued files');
  await menu(); await choose(item('open'),'sample.zip');
  ok(await p.locator('#archive-title').textContent() === 'sample.zip' && !await p.locator('#tools').evaluate(e=>e.open),'Unzip uses the native picker and opens the viewer');
  await menu(); await item('zip').click();
  ok(await p.locator('.pack-row').count() === 1,'returning through menu preserves the packing queue');
  await p.locator('#mode-open').click(); ok(await p.locator('#archive-title').textContent() === 'sample.zip','current archive survives menu navigation');
  await menu(); await choose(item('view'),'single.gz');
  ok(await p.locator('#archive-meta').textContent().then(t=>t.startsWith('1 files')),'View archive opens a supported non-ZIP archive');
  for(const name of ['sample.tar','sample.tgz','single.gz']) {
    await menu(); await choose(item('convert'),name);
    ok(await p.locator('#convert-note').isVisible(),'conversion guidance stays visible for '+name);
    const dl=p.waitForEvent('download'); await p.locator('#download').click(); const d=await dl; const path=out+'/converted-'+name+'.zip'; await d.saveAs(path); await wait();
    execFileSync('python3',['-c',"import sys,zipfile,tarfile,gzip; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; src=sys.argv[2]; expected={m.name:t.extractfile(m).read() for t in [tarfile.open(src)] for m in t if m.isfile()} if not src.endswith('single.gz') else {'single':gzip.open(src,'rb').read()}; assert {n:z.read(n) for n in z.namelist() if not n.endswith('/')} == expected",path,root+'tests/fixtures/'+name]);
    ok(true,'conversion produces a byte-exact ZIP for '+name);
  }
  await p.locator('#mode-pack').click(); ok(await p.locator('#convert-note').isHidden(),'switching tools clears conversion guidance');
  for(const theme of ['light','dark']) for(const width of [360,390,1280]) {
    await p.setViewportSize({width,height:800}); await p.emulateMedia({colorScheme:theme}); await p.goto(base);
    ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'home fits '+width+'px in '+theme+' mode');
    await p.screenshot({path:out+'/tools-home-'+width+'-'+theme+'.png',fullPage:true});
    await menu();
    ok(await p.locator('#tools').evaluate(e=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().left>=0 && e.getBoundingClientRect().right<=innerWidth),'menu fits '+width+'px in '+theme+' mode');
    ok(await p.locator('#tools button').evaluateAll(es=>es.every(e=>e.getBoundingClientRect().height>=44)),'menu touch targets are at least 44px at '+width+'px in '+theme);
    await p.screenshot({path:out+'/tools-menu-'+width+'-'+theme+'.png'}); await p.keyboard.press('Escape');
  }
  await context.setOffline(true); await p.goto(base+'/?offline-tools=1'); await menu(); await item('gz').click();
  ok(await p.locator('#packing').isVisible() && await p.locator('#pack-format').inputValue()==='gz','tools menu works offline');
  await p.goto(base); await choose(p.locator('.quick-tools [data-tool="view"]'),'sample.zip');
  ok(await p.locator('#archive-title').textContent()==='sample.zip','home shortcut opens an archive offline through the native picker');
  ok(requests.every(r=>r.method()==='GET' && new URL(r.url()).origin===base),'navigation and conversion make no uploads or external requests');
  ok(errors.length===0,'no uncaught browser errors');
  console.log('\n'+checks+' checks passed.');
} finally { await browser.close(); }
