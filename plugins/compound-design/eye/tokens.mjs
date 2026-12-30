#!/usr/bin/env node
// Token sources for the eye. profile.tokens is one of:
//   a DTCG file path (.cd/tokens.json)            read as is
//   k-doctrine:<path to doctrine.json>            the K adapter: lifts tokens out of the doctrine's foundation prose
// Output: { source, tokens: { "color.signal.live": { value, type, source }, ... } } as JSON.
//   node tokens.mjs <spec> [--project <dir>]
// The K adapter reads only what the doctrine states as a number or a hex: colors ("live #6b9d7c"), the text
// opacity ladder (".78/.56/.40/.26"), the radii ("cornerRadius 6"), and the ease curve "(0.65,0,0.35,1)".
// It never invents a token; a rule it cannot find is simply absent.
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const expand = (p) => (p === '~' || p.startsWith('~/') ? path.join(homedir(), p.slice(1)) : p);

function flattenDtcg(node, prefix = '', out = {}, inheritedType = null) {
  const groupType = (node && typeof node === 'object' && node.$type) ? node.$type : inheritedType;
  for (const [k, v] of Object.entries(node)) {
    if (k.startsWith('$')) continue;
    const name = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && '$value' in v) {
      out[name] = { value: v.$value, type: v.$type || groupType || null, source: v.$description || null };
    } else if (v && typeof v === 'object') {
      flattenDtcg(v, name, out, groupType);
    }
  }
  if (prefix === '') resolveDtcgAliases(out);
  return out;
}

function resolveDtcgAliases(tokens) {
  const ALIAS_RE = /^\{([A-Za-z0-9_.-]+)\}$/;
  const resolveOne = (name, seen = new Set()) => {
    const entry = tokens[name];
    if (!entry || typeof entry.value !== 'string') return entry?.value;
    const m = ALIAS_RE.exec(entry.value.trim());
    if (!m) return entry.value;
    const target = m[1];
    if (seen.has(target)) throw new Error(`circular DTCG token alias at "${name}" -> "{${target}}"`);
    if (!(target in tokens)) return entry.value;
    seen.add(name);
    const resolved = resolveOne(target, seen);
    entry.alias = target;
    entry.value = resolved;
    if (!entry.type && tokens[target]?.type) entry.type = tokens[target].type;
    return resolved;
  };
  for (const name of Object.keys(tokens)) resolveOne(name);
  return tokens;
}

const RING = ['core', 'middle', 'outer'];
const DATA = ['good', 'fair', 'low', 'unjudged'];

export function doctrineTokens(doctrine, src = 'doctrine.json') {
  const f = doctrine.foundation || {};
  const out = {};
  const add = (name, value, type, where) => { if (!(name in out)) out[name] = { value, type, source: `${src} foundation.${where}` }; };

  // colors: "<label> #rrggbb" inside the color string (ring, signal and data-judgement colors)
  for (const m of String(f.color || '').matchAll(/([A-Za-z][A-Za-z-]*)\s+(#[0-9a-fA-F]{6})\b/g)) {
    const label = m[1].toLowerCase();
    const group = RING.includes(label) ? 'ring' : DATA.includes(label) ? 'data' : 'signal';
    add(`color.${group}.${label}`, m[2].toLowerCase(), 'color', 'color');
  }

  // the text ladder: "text opacities .78/.56/.40/.26"
  const ladder = /text opacities\s+((?:\.\d+\/?){2,})/.exec(String(f.typography || ''));
  if (ladder) ladder[1].split('/').filter(Boolean).forEach((v, i) => add(`opacity.text.${i + 1}`, Number(v), 'number', 'typography'));

  // radii: "Theme.cornerRadius 6", "Theme.navRailCornerRadius 12"
  const geo = String(f.geometry || '');
  const r1 = /\bcornerRadius\s+(\d+)/.exec(geo), r2 = /navRailCornerRadius\s+(\d+)/.exec(geo);
  if (r1) add('radius.corner', Number(r1[1]), 'dimension', 'geometry');
  if (r2) add('radius.nav-rail', Number(r2[1]), 'dimension', 'geometry');

  // ease: "(0.65,0,0.35,1)"
  const ease = /\((\d*\.?\d+),\s*(\d*\.?\d+),\s*(\d*\.?\d+),\s*(\d*\.?\d+)\)/.exec(String(f.motion || ''));
  if (ease) add('motion.ease', ease.slice(1, 5).map(Number), 'cubicBezier', 'motion');
  return out;
}

export function loadTokens(spec, projectDir = '.') {
  const proj = path.resolve(expand(projectDir));
  const m = /^([a-z][a-z0-9-]*):(.+)$/.exec(spec);
  if (m) {
    if (m[1] !== 'k-doctrine') throw new Error(`unknown token adapter "${m[1]}" (known: k-doctrine)`);
    const file = path.resolve(proj, expand(m[2]));
    return { source: spec, tokens: doctrineTokens(JSON.parse(readFileSync(file, 'utf8')), path.relative(proj, file) || m[2]) };
  }
  return { source: spec, tokens: flattenDtcg(JSON.parse(readFileSync(path.resolve(proj, expand(spec)), 'utf8'))) };
}

let isDirectEntry = false;
if (process.argv[1]) {
  try { isDirectEntry = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { isDirectEntry = fileURLToPath(import.meta.url) === path.resolve(process.argv[1]); }
}
if (isDirectEntry) {
  const a = process.argv.slice(2);
  const i = a.indexOf('--project');
  const project = i >= 0 ? a.splice(i, 2)[1] : '.';
  if (!a[0]) { console.error('usage: tokens.mjs <dtcg-file | k-doctrine:path> [--project dir]'); process.exit(2); }
  try { console.log(JSON.stringify(loadTokens(a[0], project), null, 2)); } catch (e) { console.error(`tokens: ${e.message}`); process.exit(1); }
}
