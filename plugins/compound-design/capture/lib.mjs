// Shared by web.mjs, manifest.mjs and ios.sh: the profile reader, tilde expansion, the state grammar, device specs.
// No dependencies (Node >= 18). The CLI at the bottom is how ios.sh reads the profile.
//   node lib.mjs ios-get <profile> <key>        key: hook | bundle_id | app_path | cap | shared | backend | offline_args
//   node lib.mjs ios-args <profile> <state-key> launch args for one invented set, one per line; exit 1 if not a set
//   node lib.mjs ios-cells <profile> [screen,...] the atlas cells to capture, one JSON per line
//   node lib.mjs evidence-dir <profile> <projectDir>
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const expandTilde = (p) => (typeof p === 'string' && (p === '~' || p.startsWith('~/')) ? path.join(homedir(), p.slice(1)) : p);

// "build" may hold ~ mid-string (e.g. "jekyll build --destination ~/x"); expand each word that starts with ~.
export const expandTildeWords = (s) => (typeof s === 'string' ? s.replace(/(^|\s)~(?=\/|\s|$)/g, `$1${homedir()}`) : s);

export const cacheDir = () => expandTilde(process.env.CD_CACHE_DIR || path.join(homedir(), '.cache', 'cd'));

export function loadProfile(file) {
  const p = JSON.parse(readFileSync(path.resolve(expandTilde(file)), 'utf8'));
  if (p.web) {
    p.web = { ...p.web };
    for (const k of ['serve_dir']) if (p.web[k]) p.web[k] = expandTilde(p.web[k]);
    if (p.web.build) p.web.build = expandTildeWords(p.web.build);
  }
  if (p.ios?.app_path) p.ios = { ...p.ios, app_path: expandTilde(p.ios.app_path) };
  if (p.evidence_dir) p.evidence_dir = expandTilde(p.evidence_dir);
  return p;
}

// Chromium flags for every capture: nothing resolves but 127.0.0.1 and the allowed font hosts, and WebRTC
// cannot open UDP around the route handler (plan H3).
export const launchArgs = (fontHosts = []) => [
  `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1${fontHosts.map((h) => `, EXCLUDE ${h}`).join('')}`,
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
];

// A font host may serve fonts and stylesheets only; any other request type to it is blocked.
export const FONT_HOST_TYPES = ['font', 'stylesheet'];

export function evidenceDir(profile, projectDir) {
  // a relative evidence_dir is the project's: resolve it there, so a cell's file path is never joined twice
  if (profile.evidence_dir) return path.resolve(projectDir || '.', profile.evidence_dir);
  return path.join(cacheDir(), 'evidence', path.basename(path.resolve(projectDir || '.')));
}

// "393x852@3" -> viewport. Named aliases are kept from K's render-mock.
const NAMED = { iphone: '393x852@3', 'iphone-landscape': '852x393@3', ipad: '1376x1032@2', 'ipad-portrait': '1032x1376@2' };
export function parseDevice(spec) {
  const m = /^(\d+)x(\d+)@(\d+(?:\.\d+)?)$/.exec(NAMED[spec] || spec);
  if (!m) throw new Error(`bad device "${spec}" (want WxH@S, e.g. 393x852@3)`);
  return { id: `${m[1]}x${m[2]}@${m[3]}`, w: +m[1], h: +m[2], s: +m[3] };
}

// One state entry of the atlas.
//   "empty"                 a state named empty, reached by the hash #empty
//   "empty|query:state=e"   ... reached by a query string; kinds: hash | query | eval | click
//   "n/a, static page"      skipped, with the reason
//   "default: n/a, because ..."  the named state is skipped, with the reason (K's atlas spelling)
//   "default"               no action: the page as loaded
export function parseState(entry) {
  const s = String(entry).trim();
  let m = /^(?:([^:|]+?)\s*:\s*)?n\/a\b[,;:]?\s*(.*)$/i.exec(s);
  if (m) return { name: m[1]?.trim() || 'n/a', skip: true, reason: (m[2] || '').trim() || 'n/a' };
  const [name, how] = s.split('|');
  const state = { name: name.trim() };
  if (how) {
    const i = how.indexOf(':');
    const kind = how.slice(0, i), value = how.slice(i + 1);
    if (!['hash', 'query', 'eval', 'click'].includes(kind) || !value) throw new Error(`bad state action "${how}" in "${s}"`);
    state.action = { kind, value };
  } else if (state.name !== 'default') state.action = { kind: 'hash', value: state.name };
  return state;
}

export const slugRoute = (r) => (r.replace(/^\/+|\/+$/g, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/\.html?$/i, '') || 'root');
export const safe = (s) => String(s).replace(/[^A-Za-z0-9._@-]+/g, '-');
export const cellId = (route, device, state) => `${slugRoute(route)}--${device}--${safe(state)}`;
export const newRunId = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

// ---------- CLI for ios.sh ----------
function cli(argv) {
  const [cmd, file, arg] = argv;
  const p = loadProfile(file);
  const ios = p.ios || {};
  if (cmd === 'ios-get') {
    const v = { hook: ios.pre_launch_hook, bundle_id: ios.bundle_id, app_path: ios.app_path, cap: ios.booted_simulator_cap,
      shared: (ios.shared_simulators || []).join('\n'), backend: ios.backend, offline_args: (ios.offline_args || []).join('\n') }[arg];
    if (v !== undefined) console.log(v);
    return 0;
  }
  if (cmd === 'ios-args') {
    const set = ios.launch_arg_sets?.[arg];
    if (!set) { console.error(`REFUSED: "${arg}" is not one of the profile's invented launch sets`); return 1; }
    console.log(set.join('\n'));
    return 0;
  }
  if (cmd === 'ios-cells') {
    const only = arg ? new Set(arg.split(',')) : null;
    for (const [screen, entries] of Object.entries(p.states || {})) {
      if (only && !only.has(screen)) continue;
      for (const e of entries) {
        const st = parseState(e);
        console.log(JSON.stringify(st.skip ? { screen, state: st.name, skip: true, reason: st.reason } : { screen, state: st.name, key: `${screen}.${st.name}` }));
      }
    }
    return 0;
  }
  if (cmd === 'evidence-dir') { console.log(evidenceDir(p, arg)); return 0; }
  console.error('usage: lib.mjs ios-get|ios-args|ios-cells|evidence-dir <profile> [arg]');
  return 2;
}
let isDirectEntry = false;
if (process.argv[1]) {
  try { isDirectEntry = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { isDirectEntry = fileURLToPath(import.meta.url) === path.resolve(process.argv[1]); }
}
if (isDirectEntry) process.exitCode = cli(process.argv.slice(2));
