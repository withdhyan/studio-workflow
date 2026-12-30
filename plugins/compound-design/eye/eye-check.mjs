#!/usr/bin/env node
// The eye's validator: evidence before findings. No dependencies (Node >= 18).
//
//   node eye-check.mjs plan     [--project dir] [--profile f] [--device <sim>]          the planned cells, from the atlas
//   node eye-check.mjs gate     --run <runDir> [--project dir] [--profile f]            coverage: exit 1 while a planned
//                                                                                        cell is neither captured nor skipped
//   node eye-check.mjs det      --run <runDir> [--project dir] [--profile f]            the deterministic tier: axe, the
//                                                                                        profile checks, the token lint
//   node eye-check.mjs a11y     [--project dir] [--profile f] [--run <runDir>]          the accessibility tier: per surface,
//                                                                                        every row checked, open or pending
//   node eye-check.mjs rules    [--project dir] [--surface web|ios] [taste flags]       every rule id a finding may cite
//   node eye-check.mjs validate --run <runDir> --findings <f.json | -> [--project dir] [--profile f] [taste flags]
//                                                                                        gate, then drop every finding
//                                                                                        without real evidence or a real
//                                                                                        rule, then write the report
//   node eye-check.mjs env                                                              what the eye reads from the env
// Taste flags: --taste-option '${user_config.taste_path}' --terms-option '${user_config.privacy_terms}' (layers.mjs).
// Eval mode (CD_EVAL=1 or EVAL_CD_EVAL=1): the taste file is CD_TASTE_PATH (or EVAL_CD_TASTE_PATH) only; ~/.cd is
// never opened, and with no path set the eye refuses.
import { existsSync, readFileSync, realpathSync, writeFileSync, mkdirSync, readdirSync, statSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLayers, resolveTastePath } from './layers.mjs';
import { loadTokens } from './tokens.mjs';
import { loadProfile, parseDevice, parseState, cellId, evidenceDir } from '../capture/lib.mjs';
import { validateManifest } from '../capture/manifest.mjs';
import { a11yCoverage, a11yDeterministic, a11yGapFindings, a11yReport } from './a11y.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const LENSES_MD = path.join(here, '..', 'skills', 'cd-eye', 'references', 'lenses.md');
const DEFAULT_DEVICES = ['393x852@3', '834x1194@2', '1440x900@1'];
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

// ---------- the profile ----------
export function profileFor({ project = '.', profile } = {}) {
  const file = profile || path.join(project, '.cd', 'profile.json');
  return existsSync(file) ? loadProfile(file) : {};
}

// ---------- 1. plan: every route or screen x device x state cell of the atlas ----------
// Web ids match capture/web.mjs; iOS ids match capture/ios.sh (<screen>--<sim>--<state>).
export function planCells(profile, { device } = {}) {
  const cells = [];
  const surfaces = profile.surfaces || ['web'];
  if (surfaces.includes('web')) {
    const routes = profile.web?.routes || ['/'];
    const devices = (profile.web?.devices || DEFAULT_DEVICES).map(parseDevice);
    for (const dev of devices) for (const route of routes) {
      for (const st of (profile.states?.[route] || ['default']).map(parseState)) {
        cells.push({ id: cellId(route, dev.id, st.name), surface: 'web', route, device: dev.id, state: st.name,
          ...(st.skip ? { skip: true, reason: st.reason } : {}) });
      }
    }
  }
  if (surfaces.includes('ios') && device) {
    for (const [screen, entries] of Object.entries(profile.states || {})) {
      if (screen.startsWith('/')) continue;
      for (const st of entries.map(parseState)) {
        cells.push({ id: `${screen}--${device}--${st.name}`, surface: 'ios', screen, device, state: st.name,
          ...(st.skip ? { skip: true, reason: st.reason } : {}) });
      }
    }
  }
  return cells;
}

// ---------- 4. the coverage gate ----------
// A planned cell is covered when the manifest has it captured, or skipped with a reason. Failed or absent is not.
// The a11y rows (eye/a11y.mjs) join the same table: a surface with no a11y tier, or a row the tier did not check, is
// an open row, never a silent pass.
export function coverage(plan, manifestFile, a11yRows = []) {
  const errs = existsSync(manifestFile) ? validateManifest(manifestFile) : [`no manifest at ${manifestFile}`];
  const m = existsSync(manifestFile) ? readJson(manifestFile) : { cells: [] };
  const byId = new Map((m.cells || []).map((c) => [c.id, c]));
  const rows = plan.map((p) => {
    const c = byId.get(p.id);
    if (!c) return { id: p.id, status: 'missing', covered: false };
    if (c.status === 'captured') return { id: p.id, status: 'captured', file: c.file, covered: true };
    if (c.status === 'skipped' && c.reason) return { id: p.id, status: 'skipped', reason: c.reason, covered: true };
    return { id: p.id, status: c.status, reason: c.reason, covered: false };
  });
  rows.push(...a11yRows);
  const open = rows.filter((r) => !r.covered);
  return { ok: !errs.length && !open.length && plan.length > 0, manifest_errors: errs, rows, open: open.map((r) => r.id),
    ...(plan.length ? {} : { reason: 'the plan has no cells' }) };
}

// ---------- 3. the deterministic tier ----------
const AXE_SEVERITY = { critical: 4, serious: 3, moderate: 2, minor: 1 };

function axeEntries(runDir, manifest) {
  const out = [];
  for (const c of manifest.cells || []) {
    if (c.status !== 'captured' || !c.axe) continue;
    const r = readJson(path.join(runDir, c.axe));
    for (const v of r.violations || []) {
      out.push({ id: `axe:${c.id}:${v.id}`, kind: 'axe', cell: c.id, axe_rule: v.id, impact: v.impact, help: v.help,
        nodes: (v.nodes || []).slice(0, 5).map((n) => ({ target: n.target, summary: n.failureSummary })) });
    }
  }
  return out;
}

// Colors and spacing outside the tokens. Spacing is linted only when the tokens name a spacing scale.
const COLOR_RE = /#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|\b(?:rgba?|hsla?|oklch|oklab|color)\([^)]*\)/g;
const SPACE_PROP_RE = /\b(margin(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?|padding(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?|gap|row-gap|column-gap)\s*:\s*([^;"}]+)/g;
const normColor = (c) => {
  const s = c.toLowerCase().replace(/\s+/g, '');
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return s;
};

export function tokenSets(tokens) {
  const colors = new Set(), space = new Set();
  for (const [name, t] of Object.entries(tokens)) {
    const valStr = typeof t.value === 'string' ? t.value.trim() : '';
    const type = t.type || (/^(#|rgba?\(|hsla?\(|oklch\(|oklab\(|color\()/i.test(valStr) ? 'color' : null);
    if (type === 'color') colors.add(normColor(String(t.value)));
    if (/^(space|spacing)\./.test(name) || (type === 'dimension' && /space|spacing|gap/.test(name))) {
      const m = /^(-?\d*\.?\d+)(px)?$/.exec(String(t.value).trim());
      if (m) space.add(Number(m[1]));
    }
  }
  return { colors, space };
}

// Lines that only define a token (`--name: value`) are where the vocabulary lives, not a use of it.
export function lintText(text, rel, { colors, space }) {
  const hits = [];
  text.split('\n').forEach((line, i) => {
    const uses = line.replace(/--[A-Za-z0-9_-]+\s*:\s*[^;]+;?/g, '').replace(/var\([^)]*\)/g, '');
    for (const m of uses.matchAll(COLOR_RE)) {
      if (colors.size && !colors.has(normColor(m[0]))) hits.push({ id: `lint:${rel}:${i + 1}:color`, kind: 'lint', lint: 'color', file: rel, line: i + 1, value: m[0] });
    }
    if (!space.size) return;
    for (const m of uses.matchAll(SPACE_PROP_RE)) {
      for (const px of m[2].matchAll(/(-?\d*\.?\d+)px\b/g)) {
        const n = Math.abs(Number(px[1]));
        if (n !== 0 && !space.has(n)) { hits.push({ id: `lint:${rel}:${i + 1}:spacing`, kind: 'lint', lint: 'spacing', file: rel, line: i + 1, value: `${m[1]}: ${m[2].trim()}` }); break; }
      }
    }
  });
  return hits;
}

function walk(dir, out = [], depth = 4) {
  if (depth < 0 || !existsSync(dir)) return out;
  for (const n of readdirSync(dir)) {
    if (n.startsWith('.') || n === 'node_modules' || n === 'evidence') continue;
    const p = path.join(dir, n);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out, depth - 1);
    else if (/\.(html?|css)$/i.test(n)) out.push(p);
  }
  return out;
}

export function runDeterministic(runDir, { project = '.', profile = {} } = {}) {
  const manifest = readJson(path.join(runDir, 'manifest.json'));
  const entries = axeEntries(runDir, manifest);
  const findings = [];
  // the native a11y tier, and a FAIL for every a11y row nothing checked
  const a11y = a11yDeterministic(profile, { project });
  const a11yRows = a11yCoverage(profile, { project, manifest });
  findings.push(...a11yGapFindings(a11yRows), ...a11y.findings);
  // axe: one finding per axe rule, citing its first cell; contrast has its own rule id
  const byRule = new Map();
  for (const e of entries) if (!byRule.has(e.axe_rule)) byRule.set(e.axe_rule, e);
  for (const e of byRule.values()) {
    const cells = entries.filter((x) => x.axe_rule === e.axe_rule).map((x) => x.cell);
    findings.push({ lens: 'deterministic', tier: 'deterministic', severity: AXE_SEVERITY[e.impact] ?? 2,
      rule: e.axe_rule === 'color-contrast' ? 'a11y-contrast' : 'a11y-axe', evidence: e.id,
      what: `${e.help} (axe ${e.axe_rule}, ${cells.length} cell${cells.length > 1 ? 's' : ''})`, fix: e.nodes[0]?.summary?.split('\n')[0] || e.help });
  }
  // the profile's checks: exit 0 passes
  mkdirSync(path.join(runDir, 'checks'), { recursive: true });
  for (const c of profile.checks || []) {
    const r = spawnSync('sh', ['-c', c.cmd], { cwd: project, encoding: 'utf8', timeout: 120_000 });
    const log = `${r.stdout || ''}${r.stderr || ''}`.split('\n').slice(-40).join('\n');
    writeFileSync(path.join(runDir, 'checks', `${c.name}.log`), log);
    const e = { id: `check:${c.name}`, kind: 'check', cmd: c.cmd, exit: r.status, log: `checks/${c.name}.log` };
    entries.push(e);
    if (r.status !== 0) findings.push({ lens: 'deterministic', tier: 'deterministic', severity: 3, rule: 'check-failed', evidence: e.id,
      what: `check ${c.name} failed (exit ${r.status})`, fix: log.trim().split('\n').slice(-1)[0] || `run ${c.cmd}` });
  }
  // the token lint over the served files
  let tokensNote = 'no tokens in the profile: lint skipped';
  if (profile.tokens) {
    const { tokens } = loadTokens(profile.tokens, project);
    const sets = tokenSets(tokens);
    const root = profile.web?.serve_dir ? path.resolve(project, profile.web.serve_dir) : path.resolve(project);
    const hits = walk(root).flatMap((f) => lintText(readFileSync(f, 'utf8'), path.relative(path.resolve(project), f), sets));
    entries.push(...hits);
    for (const kind of ['color', 'spacing']) {
      const these = hits.filter((h) => h.lint === kind);
      if (!these.length) continue;
      findings.push({ lens: 'deterministic', tier: 'deterministic', severity: 2, rule: kind === 'color' ? 'tokens-color' : 'tokens-spacing',
        evidence: these[0].id, what: `${these.length} ${kind} value${these.length > 1 ? 's' : ''} outside the tokens, first ${these[0].value} at ${these[0].file}:${these[0].line}`,
        fix: kind === 'color' ? 'use a color token' : 'use a value on the spacing scale' });
    }
    tokensNote = `${Object.keys(tokens).length} tokens, ${sets.colors.size} colors, ${sets.space.size} spacing steps`;
  }
  // web capture diagnostics: CWV INP/LoAF and WCAG 2.2 SC 2.5.8 small targets
  for (const c of manifest.cells || []) {
    if (c.status !== 'captured') continue;
    if (c.perf && (c.perf.loafCount > 0 || c.perf.maxInpMs > 200)) {
      const id = `perf:${c.id}`;
      entries.push({ id, kind: 'perf', cell: c.id, ...c.perf });
      findings.push({ lens: 'deterministic', tier: 'deterministic', severity: 3, rule: 'perf-inp-loaf', evidence: id,
        what: `web cell ${c.id} exceeded motion/input budget (maxLoaf=${c.perf.maxLoafMs}ms, loafCount=${c.perf.loafCount}, maxInp=${c.perf.maxInpMs}ms)`,
        fix: 'move work off main thread or cut layout/script tasks >50ms' });
    }
    if (c.wcag22_small_targets?.length) {
      const id = `wcag22-target:${c.id}`;
      entries.push({ id, kind: 'wcag22-target', cell: c.id, targets: c.wcag22_small_targets });
      findings.push({ lens: 'deterministic', tier: 'deterministic', severity: 2, rule: 'a11y-target-min-web', evidence: id,
        what: `${c.wcag22_small_targets.length} interactive target(s) under 24x24 CSS px on ${c.id}`,
        fix: 'expand hit target or spacing to >= 24x24 CSS px (WCAG 2.2 SC 2.5.8)' });
    }
  }
  entries.push(...a11y.entries, { id: 'a11y:coverage', kind: 'a11y-coverage', open: a11yRows.filter((r) => !r.covered) });
  const out = { entries, findings, tokens: tokensNote, fails_unit: findings.length > 0,
    a11y: { rows: a11yRows.length, open: a11yRows.filter((r) => !r.covered).length, pending_device: a11yRows.filter((r) => r.status === 'pending-device').length } };
  writeFileSync(path.join(runDir, 'checks.json'), JSON.stringify(out, null, 2) + '\n');
  return out;
}

// ---------- rule ids: the taste file, the project rules, lenses.md ----------
// The deterministic tier's ids: only eye-check's own det findings may cite them, never a lens finding.
export const DETERMINISTIC = new Set(['a11y-contrast', 'a11y-contrast-apca', 'a11y-axe', 'a11y-labels', 'a11y-targets', 'a11y-target-min-web',
  'a11y-focus-obscured', 'a11y-textscale', 'a11y-keyboard', 'a11y-motion', 'a11y-tier-missing', 'perf-inp-loaf',
  'tokens-color', 'tokens-spacing', 'check-failed']);
export function lensRuleIds(file = LENSES_MD) {
  const ids = new Map();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*-\s+`([a-z][a-z0-9-]*)`/.exec(line);
    if (m && !/\(retired\)/i.test(line)) ids.set(m[1], line.replace(/^\s*-\s+/, '').trim());
  }
  return ids;
}

export function knownRules(project, { surface, env = process.env, opts = {} } = {}) {
  const layers = resolveLayers(path.resolve(project), { surface, env, opts });
  if (layers.refused) return { refused: layers.refused };
  const rules = new Map();
  for (const [id] of lensRuleIds()) rules.set(id, DETERMINISTIC.has(id) ? 'deterministic' : 'lens');
  for (const r of layers.rules) rules.set(r.id, r.origin);
  return { rules, conflicts: layers.conflicts, tastePath: layers.tastePath, errors: layers.errors };
}

// ---------- 6. validate, then 7. the report ----------
function evidenceIds(runDir) {
  const ids = new Map();
  const m = readJson(path.join(runDir, 'manifest.json'));
  for (const c of m.cells || []) if (c.status === 'captured') ids.set(c.id, c);
  const checks = path.join(runDir, 'checks.json');
  if (existsSync(checks)) for (const e of readJson(checks).entries || []) ids.set(e.id, e);
  return ids;
}

// det: the deterministic tier's own findings; lens: the findings file (its tier field is never trusted).
export function validateFindings({ det = [], lens = [] }, { rules, evidence, magic = false }) {
  const kept = [], dropped = [];
  const all = [...det.map((f) => ({ ...f, tier: 'deterministic' })),
    ...lens.map((f) => (f && typeof f === 'object' ? (({ tier, ...rest }) => rest)(f) : f))];
  for (const f of all) {
    const why = !f || typeof f !== 'object' ? 'not an object'
      : !f.evidence ? 'no evidence id'
      : !evidence.has(f.evidence) ? `evidence "${f.evidence}" is not a captured cell or a check output of this run`
      : !f.rule ? 'no rule id'
      : !rules.has(f.rule) ? `rule "${f.rule}" is not in the taste file, the project rules or lenses.md`
      : DETERMINISTIC.has(f.rule) && f.tier !== 'deterministic' ? `rule "${f.rule}" belongs to the deterministic tier; a lens finding cannot cite it`
      : /^magic-/.test(f.rule) && !magic ? `rule "${f.rule}" needs the magic lens, which the profile does not list`
      : !Number.isInteger(f.severity) || f.severity < 0 || f.severity > 4 ? 'severity must be 0 to 4'
      : !f.lens ? 'no lens'
      : !f.what || !f.fix ? 'needs what and fix'
      : null;
    if (why) dropped.push({ finding: f, reason: why });
    else kept.push({ ...f, origin: rules.get(f.rule) });
  }
  kept.sort((a, b) => b.severity - a.severity || (a.tier === 'deterministic' ? -1 : 0) - (b.tier === 'deterministic' ? -1 : 0));
  return { kept, dropped };
}

// A crop when a finding gives a box and Pillow is present; otherwise the report links the whole capture.
function crop(runDir, cellFile, box, out) {
  const py = 'import sys\nfrom PIL import Image\nx,y,w,h=map(int,sys.argv[3:7])\nim=Image.open(sys.argv[1])\nim.crop((x,y,x+w,y+h)).save(sys.argv[2])';
  const r = spawnSync('python3', ['-c', py, path.join(runDir, cellFile), out, ...box.map(String)], { encoding: 'utf8' });
  return r.status === 0;
}

export function writeReport(runDir, { kept, dropped, cov, det, conflicts, keep = [], magic, lensesAsked = [] }) {
  const ev = evidenceIds(runDir);
  mkdirSync(path.join(runDir, 'crops'), { recursive: true });
  const lines = ['# Eye report', '', `Run: ${path.basename(runDir)}`, ''];
  lines.push(`Deterministic tier: ${det.fails_unit ? 'FAIL' : 'pass'} (${det.findings.length} finding${det.findings.length === 1 ? '' : 's'}; tokens: ${det.tokens}${det.a11y ? `; a11y rows: ${det.a11y.rows}, open ${det.a11y.open}, pending device ${det.a11y.pending_device}` : ''}).`,
    'Only this tier fails a unit; lens findings are triage.', '');
  lines.push('## Findings', '');
  if (!kept.length) lines.push('None.', '');
  kept.forEach((f, i) => {
    const e = ev.get(f.evidence);
    let pic = '';
    if (e?.file && Array.isArray(f.box) && f.box.length === 4) {
      const out = path.join('crops', `${i + 1}.png`);
      pic = crop(runDir, e.file, f.box, path.join(runDir, out)) ? out : e.file;
    } else if (e?.file) pic = e.file;
    else if (e?.cell && ev.get(e.cell)?.file) pic = ev.get(e.cell).file;
    lines.push(`${i + 1}. **[${f.severity}] ${f.what}**`, `   lens ${f.lens} · rule \`${f.rule}\` (${f.origin}) · evidence \`${f.evidence}\``,
      `   fix: ${f.fix}`, ...(pic ? [`   ![${f.rule}](${pic})`] : []), '');
  });
  if (conflicts?.length) {
    lines.push('## Rule conflicts (the project rule wins here; retire one)', '');
    for (const c of conflicts) lines.push(`- project \`${c.project}\` over personal \`${c.personal}\`: ${c.check}`);
    lines.push('');
  }
  lines.push('## Coverage', '', '| cell | status | note |', '| --- | --- | --- |');
  for (const r of cov.rows) lines.push(`| ${r.id} | ${r.status} | ${r.reason || ''} |`);
  lines.push('');
  if (keep.length) { lines.push('## Keep', ''); for (const k of keep) lines.push(`- ${k}`); lines.push(''); }
  if (lensesAsked.includes('magic') && magic) {
    lines.push('## magic:', '');
    for (const m of [].concat(magic)) lines.push(`- ${typeof m === 'string' ? m : `**${m.job}: ${m.score}/10.** ${m.reason || ''}${m.lift ? ` Would lift most: ${m.lift}` : ''}`}`);
    lines.push('');
  }
  lines.push(`${dropped.length} finding${dropped.length === 1 ? '' : 's'} dropped by the validator (no real evidence or no real rule); see report.json.`, '');
  const md = lines.join('\n');
  writeFileSync(path.join(runDir, 'report.md'), md);
  writeFileSync(path.join(runDir, 'report.json'), JSON.stringify({ findings: kept, dropped, coverage: cov.rows, deterministic: { fails_unit: det.fails_unit, tokens: det.tokens }, conflicts, keep, magic }, null, 2) + '\n');
  return md;
}

// The one line a reply must copy, verbatim, at the head of its FINDINGS block: proof this validate passed.
export const RECEIPT_RE = /^cd-eye validated (\S+) sha256:([0-9a-f]{64}) findings=(\d+)$/;
export const receiptLine = (run, findingsText, n) =>
  `cd-eye validated ${run} sha256:${createHash('sha256').update(findingsText).digest('hex')} findings=${n}`;

export function validateRun({ runDir, findingsFile, project = '.', profileFile, env = process.env, opts = {} }) {
  // a report from an earlier validate never survives this one: it is written again only when this run passes
  for (const f of ['report.md', 'report.json']) rmSync(path.join(runDir, f), { force: true });
  const profile = profileFor({ project, profile: profileFile });
  const m = existsSync(path.join(runDir, 'manifest.json')) ? readJson(path.join(runDir, 'manifest.json')) : { cells: [] };
  const iosDevice = (m.cells || []).find((c) => c.surface === 'ios')?.device;
  const cov = coverage(planCells(profile, { device: iosDevice }), path.join(runDir, 'manifest.json'), a11yCoverage(profile, { project, manifest: m }));
  if (!cov.ok) return { ok: false, phase: 'gate', reason: 'the findings phase stays closed: a planned cell is neither captured nor skipped with a reason', open: cov.open, manifest_errors: cov.manifest_errors };
  const surface = (profile.surfaces || ['web']).length === 1 ? (profile.surfaces || ['web'])[0] : undefined;
  const known = knownRules(project, { surface, env, opts });
  if (known.refused) return { ok: false, phase: 'rules', reason: known.refused };
  const det = existsSync(path.join(runDir, 'checks.json')) ? readJson(path.join(runDir, 'checks.json')) : runDeterministic(runDir, { project, profile });
  // "-" reads the findings from stdin, so the eye never needs a file-write tool outside the project
  const doc = findingsFile === '-' ? JSON.parse(readFileSync(0, 'utf8')) : findingsFile ? readJson(findingsFile) : { findings: [] };
  const findingsText = JSON.stringify(doc, null, 2) + '\n';
  writeFileSync(path.join(runDir, 'findings.json'), findingsText);
  const lensFindings = Array.isArray(doc) ? doc : doc.findings || [];
  const { kept, dropped } = validateFindings({ det: det.findings, lens: lensFindings },
    { rules: known.rules, evidence: evidenceIds(runDir), magic: (profile.lenses || []).includes('magic') });
  writeReport(runDir, { kept, dropped, cov, det, conflicts: known.conflicts, keep: doc.keep, magic: doc.magic, lensesAsked: profile.lenses || [] });
  const receipt = receiptLine(m.run || path.basename(runDir), findingsText, kept.length);
  const md = readFileSync(path.join(runDir, 'report.md'), 'utf8');
  writeFileSync(path.join(runDir, 'report.md'), md.replace(/^# Eye report\n/, `# Eye report\n\n${receipt}\n`));
  return { ok: true, receipt, report: path.join(runDir, 'report.md'), kept: kept.length, dropped: dropped.map((d) => d.reason), fails_unit: det.fails_unit,
    taste: known.tastePath, conflicts: known.conflicts.length };
}

// ---------- CLI ----------
function flags(argv) {
  const f = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) f[argv[i].slice(2)] = argv[i + 1] === undefined || argv[i + 1].startsWith('--') ? true : argv[++i];
    else f._.push(argv[i]);
  }
  return f;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const f = flags(rest);
  const project = path.resolve(f.project || '.');
  const opts = { userConfig: f['taste-option'], privacyTerms: f['terms-option'] };
  const profile = () => profileFor({ project, profile: f.profile });
  const runDir = () => {
    if (!f.run) throw new Error('--run <runDir> is required');
    return path.resolve(f.run);
  };
  let out;
  switch (cmd) {
    case 'plan': {
      const p = profile();
      const a = a11yCoverage(p, { project });
      out = { ok: true, cells: planCells(p, { device: f.device }), evidence_dir: evidenceDir(p, project),
        a11y: { ios: p.a11y?.native || ((p.surfaces || []).includes('ios') ? 'NONE: the gate will stay shut' : null), web: (p.surfaces || ['web']).includes('web') ? 'axe per captured cell' : null,
          rows: a.filter((r) => r.id.startsWith('a11y:') && !['a11y:harness', 'a11y:unplanned'].includes(r.id)).length, device: a.filter((r) => r.id.startsWith('a11y-device:')).map((r) => r.id) } };
      break;
    }
    case 'gate': {
      const p = profile();
      const m = path.join(runDir(), 'manifest.json');
      const dev = existsSync(m) ? (readJson(m).cells || []).find((c) => c.surface === 'ios')?.device : undefined;
      out = coverage(planCells(p, { device: f.device || dev }), m,
        a11yCoverage(p, { project, manifest: existsSync(m) ? readJson(m) : { cells: [] } }));
      break;
    }
    case 'a11y': {
      const m = f.run ? path.join(runDir(), 'manifest.json') : null;
      out = a11yReport(profile(), { project, manifest: m && existsSync(m) ? readJson(m) : { cells: [] } });
      break;
    }
    case 'det': out = { ok: true, ...runDeterministic(runDir(), { project, profile: profile() }) }; delete out.entries; break;
    case 'rules': {
      const k = knownRules(project, { surface: f.surface, opts });
      out = k.refused ? { ok: false, reason: k.refused } : { ok: true, taste: k.tastePath, rules: Object.fromEntries(k.rules), conflicts: k.conflicts, errors: k.errors };
      break;
    }
    case 'validate': out = validateRun({ runDir: runDir(), findingsFile: f.findings === '-' ? '-' : f.findings && path.resolve(f.findings), project, profileFile: f.profile, opts }); break;
    case 'env': {
      const e = process.env;
      const t = resolveTastePath(e, opts);
      out = { ok: !t.refused, CD_EVAL: e.CD_EVAL ?? null, EVAL_CD_EVAL: e.EVAL_CD_EVAL ?? null, CD_TASTE_PATH: e.CD_TASTE_PATH ?? null,
        EVAL_CD_TASTE_PATH: e.EVAL_CD_TASTE_PATH ?? null, eval: t.eval, taste: t.path ?? null, ...(t.refused ? { reason: t.refused } : {}) };
      break;
    }
    default: out = { ok: false, reason: 'usage: eye-check.mjs plan|gate|det|a11y|rules|validate|env' };
  }
  console.log(JSON.stringify(out, null, 2));
  process.exitCode = out.ok === false ? 1 : 0;
}

let isDirectEntry = false;
if (process.argv[1]) {
  try {
    isDirectEntry = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    isDirectEntry = process.argv[1] === fileURLToPath(import.meta.url);
  }
}
if (isDirectEntry) {
  try { main(process.argv.slice(2)); } catch (e) { console.log(JSON.stringify({ ok: false, reason: e.message })); process.exitCode = 1; }
}
