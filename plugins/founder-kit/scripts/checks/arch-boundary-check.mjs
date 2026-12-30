import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, extname, isAbsolute, join, posix, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainModule } from '../lib/is-main-module.mjs';

const SOURCE_RE = /\.(?:mjs|js|ts|tsx|jsx|swift|dart)$/i;
const SKIP_RE = /(?:^|\/)(?:node_modules|\.git)(?:\/|$)|\.test\./i;
const MAP_MAX_LINES = 78, normRel = (p) => String(p || '').replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '');

function stripComments(src) {
  let out = '', quote = null;
  for (let i = 0; i < src.length;) {
    const ch = src[i], next = src[i + 1];
    if (quote) { out += ch; if (ch === '\\' && i + 1 < src.length) { out += next; i += 2; continue; } if (ch === quote) quote = null; i += 1; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; out += ch; i += 1; continue; }
    if (ch === '/' && next === '/') { while (i < src.length && src[i] !== '\n') { out += ' '; i += 1; } continue; }
    if (ch === '/' && next === '*') { out += '  '; i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i += 1; }
      if (i < src.length) { out += '  '; i += 2; } continue; }
    out += ch; i += 1; }
  return out;
}

export function countCodeLoc(content = '') {
  return stripComments(String(content)).split(/\r?\n/).filter((line) => line.trim()).length;
}

export function extractImports(content, ext = '') {
  const clean = stripComments(String(content ?? '')), found = [];
  const extension = String(ext).toLowerCase().replace(/^\./, '');
  const re = extension === 'swift' ? /^[ \t]*(?:@testable\s+)?import\s+([A-Za-z_]\w*)/gm
    : extension === 'dart' ? /\b(?:import|export|part)\s+['"]([^'"]+)['"]/g
    : /\bimport\s*(?:\(\s*)?['"]([^'"]+)['"]|\b(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g;
  for (let m; (m = re.exec(clean));) found.push(m[1] ?? m[2] ?? m[3]);
  return [...new Set(found)];
}

function findModule(rel, modules) {
  let hit = null, best = -1; for (const m of modules) { const p = normRel(m.path); if ((!p || p === '.' || rel === p || rel.startsWith(`${p}/`)) && p.length > best) { hit = m; best = p.length; } }
  return hit;
}

function listSources(repoRoot, modules) {
  const found = new Set();
  const visit = (abs, rel) => {
    if (SKIP_RE.test(rel)) return; let st; try { st = statSync(abs); } catch { return; }
    if (st.isFile()) { if (SOURCE_RE.test(rel)) found.add(rel); return; }
    if (st.isDirectory()) for (const e of readdirSync(abs, { withFileTypes: true })) if (!e.isSymbolicLink()) visit(join(abs, e.name), rel ? `${rel}/${e.name}` : e.name);
  };
  for (const m of modules) { const p = normRel(m.path); visit(!p || p === '.' ? repoRoot : join(repoRoot, p), !p || p === '.' ? '' : p); }
  return [...found].sort();
}

function suppliedFiles(repoRoot, files) {
  const root = resolve(repoRoot), out = new Set();
  for (const file of files) { const rel = relative(root, resolve(root, String(file))).replace(/\\/g, '/'); if (rel && rel !== '..' && !rel.startsWith('../') && SOURCE_RE.test(rel) && !SKIP_RE.test(rel)) out.add(rel); }
  return [...out].sort();
}

function discoverDartPackages(root, modules, profile) {
  const pkgLibPrefixes = new Map();
  const checkedDirs = new Set();
  const inspectDir = (dirRel) => {
    const key = normRel(dirRel);
    if (checkedDirs.has(key)) return;
    checkedDirs.add(key);
    const pubspecPath = key ? join(root, key, 'pubspec.yaml') : join(root, 'pubspec.yaml');
    if (!existsSync(pubspecPath)) return;
    try {
      const name = (readFileSync(pubspecPath, 'utf8').match(/^name:\s*([A-Za-z0-9_]+)/m) || [])[1];
      if (name && !pkgLibPrefixes.has(name)) pkgLibPrefixes.set(name, key ? `${key}/lib` : 'lib');
    } catch {}
  };
  inspectDir('');
  for (const m of modules) {
    let cur = normRel(m.path);
    while (cur && cur !== '.') {
      inspectDir(cur);
      const next = posix.dirname(cur);
      if (next === cur || next === '.') break;
      cur = next;
    }
  }
  const fallbackPkg = profile.dartPackage || profile.name || null;
  if (fallbackPkg && !pkgLibPrefixes.has(fallbackPkg)) {
    let inferred = 'lib';
    for (const m of modules) {
      const p = normRel(m.path);
      const idx = p.indexOf('/lib/');
      if (idx !== -1) { inferred = p.slice(0, idx + 4); break; }
      if (p.endsWith('/lib')) { inferred = p; break; }
    }
    pkgLibPrefixes.set(fallbackPkg, inferred);
  }
  return pkgLibPrefixes;
}

function targetModule(fromRel, spec, ext, modules, byName, dartPackages) {
  if (ext === 'swift') return byName.get(spec) || null;
  if (ext === 'dart' && spec.startsWith('package:')) {
    const match = spec.match(/^package:([A-Za-z0-9_]+)\/(.+)$/);
    if (match && dartPackages.has(match[1])) {
      return findModule(`${dartPackages.get(match[1])}/${match[2]}`, modules);
    }
    return null;
  }
  if (!spec.startsWith('.')) return null;
  const target = posix.normalize(posix.join(posix.dirname(fromRel), spec));
  return target === '..' || target.startsWith('../') ? null : findModule(target, modules);
}

function baseSource(repoRoot, baseSha, rel) {
  if (!baseSha) return null;
  try { return execFileSync('git', ['-C', repoRoot, 'show', `${baseSha}:${rel}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 24 }); } catch { return null; }
}

function parseAllowlist(raw) {
  const map = new Map();
  if (!raw || typeof raw !== 'object') return map;
  for (const [edgeName, rels] of Object.entries(raw)) {
    const m = /^([^->\s]+)\s*->\s*([^->\s]+)$/.exec(edgeName);
    if (!m || !Array.isArray(rels)) continue;
    map.set(`${m[1]}\0${m[2]}`, new Set(rels.map(normRel)));
  }
  return map;
}

function loadBaseProfile(repoRoot, baseSha) {
  const raw = baseSource(repoRoot, baseSha, '.product/profile.json');
  if (raw == null) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function fileCrossedEdgeAtBase(repoRoot, baseSha, rel, fromModName, toModName, modules, byName, dartPackages) {
  const content = baseSource(repoRoot, baseSha, rel);
  if (content == null) return false;
  const fromMod = findModule(rel, modules);
  if (!fromMod || fromMod.name !== fromModName) return false;
  const ext = extname(rel).slice(1).toLowerCase();
  for (const spec of extractImports(content, ext)) {
    const toMod = targetModule(rel, spec, ext, modules, byName, dartPackages);
    if (toMod && toMod.name === toModName) return true;
  }
  return false;
}

export function checkArchBoundaries({ repoRoot = '.', profile = {}, baseSha = null, files = null, emitMapPath = null } = {}) {
  if (typeof profile === 'string') profile = JSON.parse(readFileSync(resolve(profile), 'utf8'));
  const root = resolve(repoRoot);
  const declaredModules = Array.isArray(profile.modules) ? profile.modules : [];
  const baseProfileForLimits = baseSha ? loadBaseProfile(root, baseSha) : null;
  const baseModules = Array.isArray(baseProfileForLimits?.modules) ? baseProfileForLimits.modules : [];
  const modules = [...declaredModules];
  const violations = [], edgeMap = new Map();
  // a branch cannot drop a base module or repoint it to an empty folder while its original path still has source files.
  const declaredKeys = new Set(declaredModules.map((m) => `${m.name}\0${normRel(m.path)}`));
  for (const bm of baseModules) {
    const bmPath = normRel(bm?.path);
    if (!bm?.name || !bmPath) continue;
    if (declaredKeys.has(`${bm.name}\0${bmPath}`)) continue;
    if (listSources(root, [bm]).length > 0) {
      violations.push({
        kind: 'module-dropped',
        file: bmPath,
        message: `base module ${bm.name} (${bmPath}) still has source files and cannot be dropped or repointed`,
      });
      modules.push(bm);
    }
  }
  const rawMaxFileLoc = Number.isFinite(profile.ratchets?.maxFileLoc) && profile.ratchets.maxFileLoc > 0 ? profile.ratchets.maxFileLoc : 400;
  const baseMaxFileLoc = Number.isFinite(baseProfileForLimits?.ratchets?.maxFileLoc) && baseProfileForLimits.ratchets.maxFileLoc > 0
    ? baseProfileForLimits.ratchets.maxFileLoc : null;
  const maxFileLoc = baseMaxFileLoc != null ? Math.min(rawMaxFileLoc, baseMaxFileLoc) : rawMaxFileLoc;
  // Union with base forbiddenEdges so a branch cannot silently delete a forbidden edge to bypass it.
  const baseForbidden = Array.isArray(baseProfileForLimits?.forbiddenEdges) ? baseProfileForLimits.forbiddenEdges : [];
  const forbidden = new Set([...(profile.forbiddenEdges || []), ...baseForbidden].map(([a, b]) => `${a}\0${b}`));
  const MAX_LEGACY_GROWTH_CAP = 50;
  const parseGrowth = (v) => (Number.isInteger(v) && v > 0 ? Math.min(v, MAX_LEGACY_GROWTH_CAP) : 0);
  const currentGrowth = parseGrowth(profile.ratchets?.maxLegacyFileGrowthLoc);
  const maxLegacyGrowth = baseProfileForLimits && Object.hasOwn(baseProfileForLimits.ratchets || {}, 'maxLegacyFileGrowthLoc')
    ? Math.min(currentGrowth, parseGrowth(baseProfileForLimits.ratchets.maxLegacyFileGrowthLoc))
    : currentGrowth;
  const allowMap = parseAllowlist(profile.forbiddenEdgeAllowlist);
  const usedAllow = new Set();
  const dartPackages = discoverDartPackages(root, modules, profile);
  const byName = new Map(modules.map((m) => [m.name, m])), list = Array.isArray(files) ? suppliedFiles(root, files) : listSources(root, modules);
  if (allowMap.size > 0 && !baseSha) {
    for (const [key] of allowMap.entries()) {
      const [fromMod, toMod] = key.split('\0');
      violations.push({
        kind: 'allowlist-without-base',
        edge: `${fromMod}->${toMod}`,
        message: `forbiddenEdgeAllowlist for ${fromMod}->${toMod} requires baseSha so the allowlist cannot grow unchecked`,
      });
    }
  } else if (baseSha && allowMap.size > 0) {
    const baseProfile = loadBaseProfile(root, baseSha);
    const baseAllow = baseProfile?.forbiddenEdgeAllowlist ? parseAllowlist(baseProfile.forbiddenEdgeAllowlist) : null;
    for (const [key, allowedFiles] of allowMap.entries()) {
      const [fromMod, toMod] = key.split('\0');
      for (const rel of allowedFiles) {
        if (baseAllow) {
          if (!baseAllow.get(key)?.has(rel)) {
            violations.push({
              kind: 'allowlist-grew',
              file: rel,
              edge: `${fromMod}->${toMod}`,
              message: `allowlist entry ${rel} for ${fromMod}->${toMod} was not in base .product/profile.json (allowlist may only shrink; if an old file was renamed, remove the forbidden import instead of adding the new path)`,
            });
          }
        } else if (!fileCrossedEdgeAtBase(root, baseSha, rel, fromMod, toMod, modules, byName, dartPackages)) {
          violations.push({
            kind: 'allowlist-grew',
            file: rel,
            edge: `${fromMod}->${toMod}`,
            message: `allowlist entry ${rel} did not cross ${fromMod}->${toMod} at base commit (only existing legacy crossings may be listed; remove the forbidden import instead)`,
          });
        }
      }
    }
  }
  for (const rel of list) {
    let content; try { content = readFileSync(join(root, rel), 'utf8'); } catch { continue; }
    const fromMod = findModule(rel, modules), ext = extname(rel).slice(1).toLowerCase(); if (!fromMod) continue;
    for (const spec of extractImports(content, ext)) {
      const toMod = targetModule(rel, spec, ext, modules, byName, dartPackages);
      if (!toMod || toMod.name === fromMod.name) continue;
      const key = `${fromMod.name}\0${toMod.name}`, edge = edgeMap.get(key) || { from: fromMod.name, to: toMod.name, count: 0, specifiers: [], forbidden: forbidden.has(key) };
      edge.count += 1; if (!edge.specifiers.includes(spec)) edge.specifiers.push(spec);
      edgeMap.set(key, edge);
      if (forbidden.has(key)) {
        if (allowMap.get(key)?.has(normRel(rel))) {
          usedAllow.add(`${key}\0${normRel(rel)}`);
        } else {
          violations.push({ fromFile: rel, fromModule: fromMod.name, toModule: toMod.name, specifier: spec });
        }
      }
    }
    const loc = countCodeLoc(content); if (loc <= maxFileLoc) continue;
    const base = baseSource(root, baseSha, rel), baseLoc = base == null ? null : countCodeLoc(base);
    if (baseLoc != null && baseLoc > maxFileLoc && loc <= baseLoc + maxLegacyGrowth) continue;
    const reason = baseLoc == null
      ? `new file has ${loc} LOC > ${maxFileLoc}`
      : baseLoc <= maxFileLoc
        ? `file has ${loc} LOC > ${maxFileLoc}`
        : maxLegacyGrowth > 0
          ? `legacy file grew from ${baseLoc} to ${loc} LOC (+${loc - baseLoc} > allowance ${maxLegacyGrowth})`
          : `legacy file grew from ${baseLoc} to ${loc} LOC`;
    violations.push({ kind: 'file-loc', file: rel, loc, limit: maxFileLoc, baseLoc, message: reason });
  }
  if (!Array.isArray(files)) {
    for (const [key, allowedFiles] of allowMap.entries()) {
      const [fromMod, toMod] = key.split('\0');
      for (const rel of allowedFiles) {
        if (!usedAllow.has(`${key}\0${rel}`)) {
          violations.push({ kind: 'stale-allowlist', file: rel, edge: `${fromMod}->${toMod}`, message: `allowlist entry ${rel} no longer crosses ${fromMod}->${toMod}; remove it so the list only shrinks` });
        }
      }
    }
  }
  const edges = [...edgeMap.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to)), map = generatePyramidMap(modules, edges);
  if (emitMapPath) { const out = isAbsolute(emitMapPath) ? emitMapPath : resolve(root, emitMapPath); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, map, 'utf8'); }
  return { ok: violations.length === 0, violations, edges, map, maxFileLoc, filesChecked: list.length };
}

function treeLines(modules) {
  const root = {}, lines = [];
  for (const m of modules) {
    const p = normRel(m.path), parts = !p || p === '.' ? ['.'] : p.split('/');
    let level = root; for (const [i, part] of parts.entries()) {
      const node = (level[part] ||= { children: {}, names: [] });
      if (i === parts.length - 1) node.names.push(m.name);
      level = node.children;
    }
  }
  const walk = (level, depth) => { for (const key of Object.keys(level).sort()) { const node = level[key], suffix = node.names.length ? ` [${node.names.join(', ')}]` : '/'; lines.push(`${'  '.repeat(depth)}- ${key}${suffix}`); walk(node.children, depth + 1); } };
  walk(root, 0); return lines.length ? lines : ['- (none)'];
}

function edgeLines(edges) { if (!edges || !edges.length) return ['- (none)'];
  return edges.map((e) => {
    const from = Array.isArray(e) ? e[0] : e.from ?? e.fromModule ?? '?', to = Array.isArray(e) ? e[1] : e.to ?? e.toModule ?? '?';
    const count = !Array.isArray(e) && e.count > 1 ? ` (${e.count})` : '', flag = !Array.isArray(e) && e.forbidden ? ' [forbidden]' : '';
    return `- ${from} -> ${to}${count}${flag}`;
  });
}

export function generatePyramidMap(modules = [], edges = []) {
  const tree = treeLines(modules), edgeList = edgeLines(edges);
  const build = (t, e, cut) => { const out = ['# Pyramid Map', '', '## Module Tree', ...t, '', '## Edges', ...e]; if (cut) out.push(`_Truncated: showing ${t.length}/${tree.length} tree lines and ${e.length}/${edgeList.length} edges._`); return out; };
  const full = build(tree, edgeList, false); if (full.length <= MAP_MAX_LINES) return full.join('\n') + '\n';
  const budget = MAP_MAX_LINES - 6, eSeed = Math.min(edgeList.length, Math.floor(budget / 2));
  const tTake = Math.min(tree.length, budget - eSeed), eTake = Math.min(edgeList.length, budget - tTake);
  return build(tree.slice(0, tTake), edgeList.slice(0, eTake), true).join('\n') + '\n';
}

function parseArgs(argv) {
  const opts = { repo: '.', profile: null, base: null, emitMap: null, json: false }, keys = { '--repo': 'repo', '--profile': 'profile', '--base': 'base', '--emit-map': 'emitMap' }; for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; if (a === '--json') { opts.json = true; continue; }
    if (!(a in keys)) throw new Error(`unknown argument: ${a}`);
    const v = argv[++i]; if (!v) throw new Error(`missing value for ${a}`);
    opts[keys[a]] = v; }
  return opts;
}

function main(argv) {
  try { const opts = parseArgs(argv), root = resolve(opts.repo);
    let profile = {}; if (opts.profile) { const p = isAbsolute(opts.profile) ? opts.profile : existsSync(resolve(opts.profile)) ? resolve(opts.profile) : resolve(root, opts.profile); profile = JSON.parse(readFileSync(p, 'utf8')); }
    const result = checkArchBoundaries({ repoRoot: root, profile, baseSha: opts.base, emitMapPath: opts.emitMap });
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else if (result.ok) console.log(`PASS arch boundaries (${result.filesChecked} files, ${result.edges.length} edges)`);
    else for (const v of result.violations) console.error(v.fromFile ? `FAIL edge ${v.fromFile}: ${v.fromModule} -> ${v.toModule} (${v.specifier})` : `FAIL loc ${v.file}: ${v.message}`);
    process.exitCode = result.ok ? 0 : 1;
  } catch (e) { console.error(`arch-boundary-check: ${e.message}`); process.exitCode = 2; }
}

if (isMainModule(import.meta.url)) main(process.argv.slice(2));
