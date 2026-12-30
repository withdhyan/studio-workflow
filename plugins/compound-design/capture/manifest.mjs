#!/usr/bin/env node
// The evidence manifest: <run dir>/manifest.json. One writer for web.mjs and ios.sh, one validator for the eye (U5).
// A cell is one route-or-screen x device x state. Its status is captured | skipped (with a reason) | failed (with a reason).
//   node manifest.mjs init <runDir> --project <name> --run <id>
//   node manifest.mjs add-tool <runDir> <key> <value>
//   node manifest.mjs add-cell <runDir> --id --surface web|ios --device --state --status captured|skipped|failed
//        [--route <r> | --screen <s>] [--file <rel png>] [--axe <rel json>] [--reason <text>] [--size WxH]
//   node manifest.mjs validate <manifest.json>      exit 1 and a list when it is not a valid manifest
import { readFileSync, realpathSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STATUSES = ['captured', 'skipped', 'failed'];
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
export const pngSize = (file) => {
  const b = readFileSync(file);
  if (b.length < 24 || b.toString('latin1', 1, 4) !== 'PNG') return null;
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
};

const mpath = (runDir) => path.join(runDir, 'manifest.json');
const load = (runDir) => JSON.parse(readFileSync(mpath(runDir), 'utf8'));
function save(runDir, m) {  // write then rename: a crash never leaves half a manifest
  const tmp = `${mpath(runDir)}.tmp`;
  writeFileSync(tmp, JSON.stringify(m, null, 2) + '\n');
  renameSync(tmp, mpath(runDir));
}

export function initManifest(runDir, { project, run }) {
  mkdirSync(runDir, { recursive: true });
  if (!existsSync(mpath(runDir))) save(runDir, { version: 1, project, run, created: new Date().toISOString(), tools: {}, cells: [], blocked_requests: [], allowed_external_requests: [] });
}
export function addTool(runDir, key, value) { const m = load(runDir); m.tools[key] = String(value); save(runDir, m); }
export function addAllowed(runDir, entries) { const m = load(runDir); (m.allowed_external_requests ||= []).push(...entries); save(runDir, m); }
export function addBlocked(runDir, entries) { const m = load(runDir); m.blocked_requests.push(...entries); save(runDir, m); }

export function addCell(runDir, cell) {
  const m = load(runDir);
  const c = { ...cell, time: cell.time || new Date().toISOString() };
  for (const k of ['file', 'axe']) if (c[k]) c[k] = path.relative(runDir, path.resolve(runDir, c[k]));
  if (c.status === 'captured') {
    const abs = path.join(runDir, c.file);
    c.sha256 = sha256(abs);
    c.size = c.size || pngSize(abs);
  }
  m.cells = m.cells.filter((x) => x.id !== c.id).concat(c);   // a re-capture replaces its cell
  save(runDir, m);
  return c;
}

export function validateManifest(file) {
  const errs = [];
  let m;
  try { m = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { return [`not readable JSON: ${e.message}`]; }
  const dir = path.dirname(file);
  if (m.version !== 1) errs.push('version must be 1');
  for (const k of ['project', 'run', 'created']) if (!m[k]) errs.push(`missing ${k}`);
  if (!m.tools || !Object.keys(m.tools).length) errs.push('tools must name at least one tool version');
  if (!Array.isArray(m.cells) || !m.cells.length) errs.push('cells must be a non-empty array');
  const seen = new Set();
  for (const c of m.cells || []) {
    const w = `cell ${c.id ?? '?'}`;
    if (!c.id) errs.push('a cell has no id');
    else if (seen.has(c.id)) errs.push(`${w}: duplicate id`);
    seen.add(c.id);
    if (!['web', 'ios'].includes(c.surface)) errs.push(`${w}: surface must be web or ios`);
    if (!c.route && !c.screen) errs.push(`${w}: needs a route or a screen`);
    for (const k of ['device', 'state', 'time']) if (!c[k]) errs.push(`${w}: missing ${k}`);
    if (!STATUSES.includes(c.status)) errs.push(`${w}: status must be one of ${STATUSES.join(', ')}`);
    if (c.status === 'skipped' || c.status === 'failed') { if (!c.reason) errs.push(`${w}: ${c.status} needs a reason`); }
    if (c.status === 'captured') {
      if (!c.file || !existsSync(path.join(dir, c.file))) errs.push(`${w}: file missing`);
      else if (c.sha256 !== sha256(path.join(dir, c.file))) errs.push(`${w}: sha256 does not match the file`);
      if (c.axe && !existsSync(path.join(dir, c.axe))) errs.push(`${w}: axe file missing`);
    }
  }
  return errs;
}

function cli(argv) {
  const [cmd, target, ...rest] = argv;
  const flags = {};
  const pos = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) flags[rest[i].slice(2)] = rest[++i]; else pos.push(rest[i]);
  }
  if (cmd === 'init') { initManifest(target, flags); return 0; }
  if (cmd === 'add-tool') { addTool(target, pos[0], pos[1]); return 0; }
  if (cmd === 'add-cell') { console.log(JSON.stringify(addCell(target, flags))); return 0; }
  if (cmd === 'validate') {
    const errs = validateManifest(target);
    if (errs.length) { console.error(errs.map((e) => `manifest: ${e}`).join('\n')); return 1; }
    console.log('manifest: ok');
    return 0;
  }
  console.error('usage: manifest.mjs init|add-tool|add-cell|validate <runDir|manifest> ...');
  return 2;
}
let isDirectEntry = false;
if (process.argv[1]) {
  try { isDirectEntry = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { isDirectEntry = fileURLToPath(import.meta.url) === path.resolve(process.argv[1]); }
}
if (isDirectEntry) process.exitCode = cli(process.argv.slice(2));
