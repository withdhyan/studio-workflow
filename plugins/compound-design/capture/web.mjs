#!/usr/bin/env node
// web.mjs - capture every route x device x state cell of a web project: a PNG, an axe-core result and a manifest entry.
// Extracted from K's scripts/parity/render-mock.mjs (devices, states by hash/query/eval/click, frames, CDP playback
// rate, reduced motion), with axe in the same run.
//
//   node capture/web.mjs [--profile .cd/profile.json] [--project <dir>] [--run <id>] [--evidence-dir <dir>]
//        [--build] [--serve-dir <dir> | --url http://127.0.0.1:PORT/] [--routes /,/about/] [--devices 393x852@3,...]
//        [--states default,empty] [--wait ms] [--viewport-only] [--no-axe] [--color-scheme light|dark]
//        [--reduced-motion] [--frames N --every ms] [--playback-rate r] [--font-hosts a.com,b.com]
//
// Safety (plan H3): every request that is not to 127.0.0.1 is aborted (context.route, which covers every page and
// popup; WebSockets are closed; service workers are blocked) and listed in the manifest. The profile may allow font
// hosts only. Chromium is the pinned build in $CD_CACHE_DIR/browsers (default ~/.cache/cd): there is no Brave or
// Chrome fallback. No playwright there means exit 3 with the setup command.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { launchArgs, FONT_HOST_TYPES, loadProfile, expandTilde, expandTildeWords, cacheDir, evidenceDir, parseDevice, parseState, cellId, newRunId } from './lib.mjs';
import { initManifest, addTool, addCell, addBlocked, addAllowed } from './manifest.mjs';

const DEFAULT_DEVICES = ['393x852@3', '834x1194@2', '1440x900@1'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.gif': 'image/gif', '.mp4': 'video/mp4' };

function usage(msg) {
  if (msg) console.error(`web: ${msg}`);
  console.error('usage: web.mjs [--profile f] [--project dir] [--run id] [--evidence-dir d] [--build] [--serve-dir d | --url u]\n' +
    '  [--routes a,b] [--devices WxH@S,...] [--states s,...] [--wait ms] [--viewport-only] [--no-axe]\n' +
    '  [--color-scheme light|dark] [--reduced-motion] [--frames N --every ms] [--playback-rate r] [--font-hosts a,b]');
  process.exit(2);
}

function parseArgs(argv) {
  const o = { wait: 250, every: 100, frames: 0 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => { if (i + 1 >= argv.length) usage(`${a} needs a value`); return argv[++i]; };
    const list = () => next().split(',').map((s) => s.trim()).filter(Boolean);
    switch (a) {
      case '--profile': o.profile = next(); break;
      case '--project': o.project = next(); break;
      case '--run': o.run = next(); break;
      case '--evidence-dir': o.evidence = next(); break;
      case '--build': o.build = true; break;
      case '--serve-dir': o.serveDir = next(); break;
      case '--url': o.url = next(); break;
      case '--routes': o.routes = list(); break;
      case '--devices': o.devices = list(); break;
      case '--states': o.states = list(); break;
      case '--wait': o.wait = Number(next()); break;
      case '--viewport-only': o.viewportOnly = true; break;
      case '--no-axe': o.noAxe = true; break;
      case '--color-scheme': o.colorScheme = next(); break;
      case '--reduced-motion': o.reduced = true; break;
      case '--frames': o.frames = Number(next()); break;
      case '--every': o.every = Number(next()); break;
      case '--playback-rate': o.rate = Number(next()); break;
      case '--font-hosts': o.fontHosts = list(); break;
      case '-h': case '--help': usage();
      default: usage(`unknown argument ${a}`);
    }
  }
  return o;
}

function loadTools() {
  const dir = cacheDir();
  // Must be set BEFORE playwright loads (it reads the browsers path at import), and it overrides anything inherited.
  process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(dir, 'browsers');
  try {
    const req = createRequire(path.join(dir, 'package.json'));
    const pw = req('playwright');
    const axe = req('@axe-core/playwright');
    const ver = (m) => JSON.parse(readFileSync(path.join(dir, 'node_modules', m, 'package.json'), 'utf8')).version;
    return { chromium: pw.chromium, AxeBuilder: axe.AxeBuilder || axe.default, versions: { playwright: ver('playwright'), '@axe-core/playwright': ver('@axe-core/playwright'), 'axe-core': ver('axe-core') } };
  } catch (e) {
    console.error(`web: playwright or axe not found in ${dir} (${String(e.message).split('\n')[0]}). Run capture/setup.sh.`);
    process.exit(3);
  }
}

function serve(root) {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      try {
        const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
        const f0 = path.resolve(root, '.' + p);
        if (f0 !== root && !f0.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
        let f = f0;
        for (const cand of [f0, path.join(f0, 'index.html'), f0 + '.html']) {   // pretty URLs like GitHub Pages
          try { if ((await stat(cand)).isFile()) { f = cand; break; } } catch { /* next */ }
        }
        const body = await readFile(f);
        res.writeHead(200, { 'content-type': TYPES[path.extname(f).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        res.end(body);
      } catch { res.writeHead(404).end(); }
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const isLocal = (u) => u.hostname === '127.0.0.1';

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const projectDir = path.resolve(expandTilde(o.project || '.'));
  const profileFile = o.profile || (existsSync(path.join(projectDir, '.cd/profile.json')) ? path.join(projectDir, '.cd/profile.json') : null);
  const profile = profileFile ? loadProfile(profileFile) : {};
  const web = profile.web || {};
  const kill = setTimeout(() => { console.error('web: hard timeout'); process.exit(4); }, Number(process.env.CD_CAPTURE_TIMEOUT_MS) || 600_000);

  const build = o.build ? expandTildeWords(web.build) : null;
  if (o.build && !build) usage('--build needs web.build in the profile');
  if (build) {
    const r = spawnSync('sh', ['-c', build], { cwd: projectDir, stdio: ['ignore', 2, 2] });
    if (r.status !== 0) { console.error(`web: build failed (${build})`); process.exit(5); }
  }

  const serveDir = o.serveDir ? path.resolve(projectDir, expandTilde(o.serveDir)) : web.serve_dir ? path.resolve(projectDir, web.serve_dir) : null;
  const urlSpec = o.url || web.url || null;
  if (urlSpec && !/^http:\/\/127\.0\.0\.1(:\d+)?(\/|$)/.test(urlSpec)) usage(`--url must be http://127.0.0.1... (got ${urlSpec}); web captures stay on this Mac`);
  if (!serveDir && !urlSpec) usage('nothing to capture: pass --serve-dir or --url (or set web.serve_dir / web.url in the profile)');
  if (serveDir && !existsSync(serveDir)) usage(`serve dir ${serveDir} does not exist (build first? --build)`);

  const routes = o.routes || web.routes || ['/'];
  const devices = (o.devices || web.devices || DEFAULT_DEVICES).map(parseDevice);
  const fontHosts = o.fontHosts || web.font_hosts || [];
  const atlas = (route) => (o.states ? o.states : profile.states?.[route] || ['default']).map(parseState);

  const projectName = path.basename(projectDir);
  const run = o.run || newRunId();
  const evDir = o.evidence ? path.resolve(expandTilde(o.evidence)) : evidenceDir(profile, projectDir);
  const runDir = path.join(evDir, run);
  const outDir = path.join(runDir, 'web');
  await mkdir(outDir, { recursive: true });
  initManifest(runDir, { project: projectName, run });

  const { chromium, AxeBuilder, versions } = loadTools();
  let server = null;
  const base = urlSpec ? new URL(urlSpec) : null;
  if (serveDir) server = await serve(serveDir);
  const origin = server ? `http://127.0.0.1:${server.address().port}` : base.origin;

  const browser = await chromium.launch({ headless: true, args: launchArgs(fontHosts) });
  addTool(runDir, 'node', process.version);
  for (const [k, v] of Object.entries(versions)) addTool(runDir, k, v);
  addTool(runDir, 'chromium', browser.version());

  const summary = { captured: 0, skipped: 0, failed: 0, blocked: 0 };
  for (const dev of devices) {
    const blocked = [], allowed = [];
    let current = null;
    const ctx = await browser.newContext({ viewport: { width: dev.w, height: dev.h }, deviceScaleFactor: dev.s, isMobile: false,
      hasTouch: dev.w < 900, serviceWorkers: 'block', reducedMotion: o.reduced ? 'reduce' : 'no-preference', colorScheme: o.colorScheme || 'light' });
    await ctx.route('**/*', (route) => {
      const req = route.request();
      let u; try { u = new URL(req.url()); } catch { return route.abort('blockedbyclient'); }
      if (['data:', 'blob:', 'about:'].includes(u.protocol)) return route.continue();
      if (['http:', 'https:'].includes(u.protocol) && isLocal(u)) return route.continue();
      // a font host may serve fonts and stylesheets only (plan H3): anything else to it is blocked like any other host
      if (['http:', 'https:'].includes(u.protocol) && fontHosts.includes(u.hostname) && FONT_HOST_TYPES.includes(req.resourceType())) {
        allowed.push({ cell: current, url: req.url(), resource_type: req.resourceType() });
        return route.continue();
      }
      blocked.push({ cell: current, url: req.url(), method: req.method(), resource_type: req.resourceType() });
      return route.abort('blockedbyclient');
    });
    await ctx.routeWebSocket(/.*/, (ws) => {
      let u; try { u = new URL(ws.url()); } catch { u = null; }
      if (u && isLocal(u)) { ws.connectToServer(); return; }
      blocked.push({ cell: current, url: ws.url(), method: 'WEBSOCKET', resource_type: 'websocket' });
      ws.close();
    });

    for (const route of routes) {
      for (const st of atlas(route)) {
        const id = cellId(route, dev.id, st.name);
        const cell = { id, surface: 'web', route, device: dev.id, state: st.name };
        if (st.skip) { addCell(runDir, { ...cell, status: 'skipped', reason: st.reason }); summary.skipped++; continue; }
        current = id;
        const page = await ctx.newPage();
        await page.addInitScript(() => {
          window.__cdPerf = { maxLoafMs: 0, loafCount: 0, maxInpMs: 0 };
          try {
            new PerformanceObserver((list) => {
              for (const e of list.getEntries()) {
                if (e.duration > 50) {
                  window.__cdPerf.loafCount++;
                  if (e.duration > window.__cdPerf.maxLoafMs) window.__cdPerf.maxLoafMs = Math.round(e.duration);
                }
              }
            }).observe({ type: 'long-animation-frame', buffered: true });
          } catch { /* unsupported */ }
          try {
            new PerformanceObserver((list) => {
              for (const e of list.getEntries()) {
                if (e.interactionId && e.duration > window.__cdPerf.maxInpMs) {
                  window.__cdPerf.maxInpMs = Math.round(e.duration);
                }
              }
            }).observe({ type: 'event', durationThreshold: 40, buffered: true });
          } catch { /* unsupported */ }
        });
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        try {
          const u = new URL(route, origin.endsWith('/') ? origin : origin + '/');
          if (base && !serveDir) u.pathname = path.posix.join(base.pathname, route);
          if (st.action?.kind === 'query') u.search = (u.search ? u.search + '&' : '?') + st.action.value;
          if (st.action?.kind === 'hash') u.hash = st.action.value;
          await page.goto(u.href, { waitUntil: 'load', timeout: 30_000 });
          if (st.action?.kind === 'eval') await page.evaluate(st.action.value);
          if (st.action?.kind === 'click') await page.click(st.action.value, { timeout: 5000, force: true });
          if (o.rate) {
            const cdp = await ctx.newCDPSession(page);
            await cdp.send('Animation.enable');
            await cdp.send('Animation.setPlaybackRate', { playbackRate: o.rate });
          }
          await page.waitForTimeout(o.wait);

          const file = path.join(outDir, `${id}.png`);
          let note;
          try { await page.screenshot({ path: file, fullPage: !o.viewportOnly, animations: 'allow' }); } catch (e) {
            if (o.viewportOnly) throw e;
            note = `full-page capture failed (${String(e.message).split('\n')[0]}); viewport only`;
            await page.screenshot({ path: file, fullPage: false, animations: 'allow' });
          }
          let axeFile;
          if (!o.noAxe) {
            const r = await new AxeBuilder({ page }).analyze();
            axeFile = path.join(outDir, `${id}.axe.json`);
            await writeFile(axeFile, JSON.stringify({ url: r.url, timestamp: r.timestamp, axe: r.testEngine, violations: r.violations,
              incomplete: r.incomplete, passes: r.passes.map((p) => p.id), inapplicable: r.inapplicable.map((p) => p.id) }, null, 2));
          }
          let framesDir;
          if (o.frames > 0) {
            framesDir = path.join(outDir, `${id}-frames`);
            await mkdir(framesDir, { recursive: true });
            const t0 = Date.now(), frames = [];
            for (let i = 0; i < o.frames; i++) {
              const lag = t0 + i * o.every - Date.now();
              if (lag > 0) await page.waitForTimeout(lag);
              const f = path.join(framesDir, `f${String(i).padStart(3, '0')}.png`);
              await page.screenshot({ path: f, animations: 'allow' });
              frames.push({ i, t_ms: Date.now() - t0, file: path.basename(f) });
            }
            await writeFile(path.join(framesDir, 'frames.json'), JSON.stringify({ every_ms: o.every, playback_rate: o.rate ?? 1,
              note: 't_ms = wall clock after the capture; at playback_rate r, CSS animation time = t_ms * r', frames }, null, 2));
          }
          const diag = await page.evaluate(() => {
            const perf = window.__cdPerf || { maxLoafMs: 0, loafCount: 0, maxInpMs: 0 };
            const smallTargets = [];
            for (const el of document.querySelectorAll('a,button,input,select,textarea,[role="button"],[tabindex]')) {
              const r = el.getBoundingClientRect();
              if (r.width > 0 && r.height > 0 && (r.width < 24 || r.height < 24)) {
                smallTargets.push({ tag: el.tagName.toLowerCase(), w: Math.round(r.width), h: Math.round(r.height) });
                if (smallTargets.length >= 10) break;
              }
            }
            return { perf, smallTargets };
          }).catch(() => null);
          addCell(runDir, { ...cell, status: 'captured', file, ...(axeFile ? { axe: axeFile } : {}), ...(framesDir ? { frames: path.relative(runDir, framesDir) } : {}),
            ...(diag?.perf && (diag.perf.loafCount > 0 || diag.perf.maxInpMs > 200) ? { perf: diag.perf } : {}),
            ...(diag?.smallTargets?.length ? { wcag22_small_targets: diag.smallTargets } : {}),
            ...(note ? { note } : {}), ...(errors.length ? { page_errors: errors } : {}) });
          summary.captured++;
        } catch (e) {
          addCell(runDir, { ...cell, status: 'failed', reason: String(e.message).split('\n')[0] });
          summary.failed++;
        }
        await page.close();
      }
    }
    current = null;
    await ctx.close();
    if (allowed.length) addAllowed(runDir, allowed);
    if (blocked.length) {
      addBlocked(runDir, blocked);
      summary.blocked += blocked.length;
      for (const b of blocked) console.error(`web: BLOCKED ${b.method} ${b.url} (${b.cell ?? 'no cell'})`);
    }
  }
  await browser.close();
  if (server) server.close();
  clearTimeout(kill);
  console.log(JSON.stringify({ run, run_dir: runDir, manifest: path.join(runDir, 'manifest.json'), ...summary }));
  process.exit(summary.failed ? 1 : 0);
}

main().catch((e) => { console.error(`web: ${e.stack || e}`); process.exit(1); });
