// The accessibility tier: which check serves each surface, what it must cover, and its findings.
// No dependencies (Node >= 18). eye-check.mjs calls it from plan, gate, det and validate; `eye-check a11y` prints it.
//
// The class it closes: coverage used to be per cell, never per cell x required check, so a surface no a11y check
// could see (a native app, a web run with --no-axe) read as clean. Now every surface names its a11y tier, and a
// surface with none, a planned row with no result, a stale result or a drifted harness is an OPEN coverage row.
//
//   web     every captured cell carries an axe result (capture/web.mjs writes it; --no-axe leaves the row open)
//   ios     profile.a11y.native names the tier:
//             flutter  a11y/flutter/cd_a11y.dart, seeded into the app, writes <results>/*.json per atlas row
//             xcui     an XCUITest target running a11y/ios/CdA11yAuditTests.swift writes <results>/xcui.json
//           and the device-only checks (VoiceOver walk, XCUITest audit, hardware keyboard) are listed per surface as
//           pending-device until <results>/device.json records them.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseState, evidenceDir, expandTilde } from '../capture/lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const A11Y_MODALITIES = ['labels', 'targets', 'contrast', 'textscale', 'keyboard', 'motion'];
export const RULE_OF = { labels: 'a11y-labels', targets: 'a11y-targets', contrast: 'a11y-contrast', textscale: 'a11y-textscale',
  keyboard: 'a11y-keyboard', motion: 'a11y-motion' };
export const DEVICE_CHECKS = { ios: ['voiceover', 'xcui-audit', 'hw-keyboard'] };
export const NATIVE_TIERS = ['flutter', 'xcui'];
export const TEMPLATES = { flutter: path.join(here, '..', 'a11y', 'flutter', 'cd_a11y.dart'),
  xcui: path.join(here, '..', 'a11y', 'ios', 'CdA11yAuditTests.swift') };
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const firstLine = (f) => readFileSync(f, 'utf8').split('\n')[0].trim();

export function resultsDir(profile, project) {
  const r = profile.a11y?.results;
  return r ? path.resolve(project, expandTilde(r)) : path.join(evidenceDir(profile, project), 'a11y');
}

// The native atlas rows: every screen x state of profile.states that is not a web route.
export function nativeRows(profile) {
  const rows = [];
  for (const [screen, entries] of Object.entries(profile.states || {})) {
    if (screen.startsWith('/')) continue;
    for (const st of entries.map(parseState)) rows.push({ key: `${screen}--${st.name}`, ...(st.skip ? { skip: true, reason: st.reason } : {}) });
  }
  return rows;
}

function gitHead(project) {
  const r = spawnSync('git', ['-C', project, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

// Every results file of the tier, merged per row so overlapping shards keep all modalities and failures.
const VALID = new Set(['pass', 'fail', 'n/a']);
const hasReason = (x) => typeof x?.reason === 'string' && x.reason.trim().length > 0;

function mergeModality(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.status === 'n/a' && VALID.has(b.status) && b.status !== 'n/a') return b;
  if (b.status === 'n/a' && VALID.has(a.status) && a.status !== 'n/a') return a;
  if (a.status === 'n/a' && b.status === 'n/a') return !hasReason(a) ? a : b;
  const devices = [...new Set([...(Array.isArray(a.devices) ? a.devices : []), ...(Array.isArray(b.devices) ? b.devices : [])])];
  const violations = [...(Array.isArray(a.violations) ? a.violations : []), ...(Array.isArray(b.violations) ? b.violations : [])];
  const status = !VALID.has(a.status) ? a.status : !VALID.has(b.status) ? b.status
    : (a.status === 'fail' || b.status === 'fail' || violations.length > 0) ? 'fail' : 'pass';
  const extra = (a.extra || b.extra) ? { ...(a.extra || {}), ...(b.extra || {}) } : undefined;
  return { status, devices, violations, ...(extra ? { extra } : {}) };
}

export function loadResults(dir) {
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'device.json') : [];
  const docs = [];
  const errors = [];
  for (const f of files) {
    try {
      const d = readJson(path.join(dir, f));
      if (!d || typeof d !== 'object' || d.cd_a11y !== 1 || !d.rows || typeof d.rows !== 'object' || Array.isArray(d.rows)) {
        errors.push(`${f}: not a cd_a11y v1 results file`);
        continue;
      }
      docs.push({ file: f, ...d });
    } catch (e) { errors.push(`${f}: ${e.message}`); }
  }
  docs.sort((a, b) => String(a.generated_at).localeCompare(String(b.generated_at)));
  const rows = new Map();
  for (const d of docs) {
    for (const [k, v] of Object.entries(d.rows)) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) { errors.push(`${d.file}: row "${k}" is not an object`); continue; }
      const prev = rows.get(k);
      if (!prev) {
        rows.set(k, { ...v, _file: d.file, _rev: d.rev, _template: d.template, _revs: [d.rev], _templates: [d.template] });
      } else {
        const merged = { ...prev, _file: d.file, _rev: d.rev, _template: d.template,
          _revs: [...prev._revs, d.rev], _templates: [...prev._templates, d.template] };
        for (const [m, val] of Object.entries(v)) {
          if (!m.startsWith('_')) merged[m] = mergeModality(prev[m], val);
        }
        rows.set(k, merged);
      }
    }
  }
  let device = null;
  const deviceFile = path.join(dir, 'device.json');
  if (existsSync(deviceFile)) {
    try {
      const d = readJson(deviceFile);
      if (!d || typeof d !== 'object' || Array.isArray(d)) errors.push('device.json: not a JSON object');
      else device = d;
    } catch (e) { errors.push(`device.json: ${e.message}`); }
  }
  return { rows, files: docs.map((d) => d.file), errors, device };
}

// The tier's coverage rows. Each is { id, status, covered, reason? }; a row that is not covered keeps the gate shut.
export function a11yCoverage(profile, { project = '.', manifest = { cells: [] } } = {}) {
  const rows = [];
  const surfaces = profile.surfaces || ['web'];
  if (surfaces.includes('web')) {
    for (const c of manifest.cells || []) {
      if (c.surface !== 'web' || c.status !== 'captured') continue;
      rows.push(c.axe ? { id: `a11y:${c.id}`, status: 'axe', covered: true }
        : { id: `a11y:${c.id}`, status: 'missing', covered: false, reason: 'captured with no axe result (was --no-axe used?)' });
    }
  }
  if (surfaces.includes('ios')) {
    const tier = profile.a11y?.native;
    if (!NATIVE_TIERS.includes(tier)) {
      rows.push({ id: 'a11y:ios', status: 'no-tier', covered: false,
        reason: `the ios surface has no accessibility tier: set a11y.native to ${NATIVE_TIERS.join(' or ')} in .cd/profile.json` });
    } else {
      const project_ = path.resolve(project);
      const want = firstLine(TEMPLATES[tier]);
      if (!profile.a11y.harness) {
        rows.push({ id: 'a11y:harness', status: 'drift', covered: false,
          reason: 'a11y.harness is not set in .cd/profile.json: seed the harness and set a11y.harness' });
      } else {
        const harness = path.resolve(project_, profile.a11y.harness);
        const got = existsSync(harness) ? firstLine(harness) : null;
        if (got !== want) rows.push({ id: 'a11y:harness', status: 'drift', covered: false,
          reason: got ? `the seeded harness says "${got}", the plugin's says "${want}": reseed it` : `no harness at ${profile.a11y.harness}: seed it` });
      }
      const dir = resultsDir(profile, project_);
      const res = loadResults(dir);
      for (const e of res.errors) rows.push({ id: `a11y:results:${e.split(':')[0]}`, status: 'unreadable', covered: false, reason: e });
      const head = profile.a11y.allow_stale ? null : gitHead(project_);
      // results written by an older harness than the plugin's are stale too
      const template = firstLine(TEMPLATES[tier]).replace(/^\/\/ cd-a11y-template: /, '');
      const planned = nativeRows(profile);
      if (!planned.some((p) => !p.skip)) {
        rows.push({ id: 'a11y:rows', status: 'missing', covered: false,
          reason: 'no active native rows in profile.states: name the native screens and states in .cd/profile.json' });
      }
      for (const p of planned) {
        const id = `a11y:${p.key}`;
        if (p.skip) { rows.push({ id, status: 'skipped', covered: true, reason: p.reason }); continue; }
        const r = res.rows.get(p.key);
        if (!r) { rows.push({ id, status: 'missing', covered: false, reason: `no ${tier} result for this row in ${dir}` }); continue; }
        const tpls = r._templates || [r._template];
        const badTplIdx = tpls.findIndex((t) => t !== template);
        if (badTplIdx !== -1) {
          const gotTpl = tpls[badTplIdx];
          rows.push({ id, status: 'stale', covered: false,
            reason: gotTpl ? `result from harness "${gotTpl}", the plugin's is "${template}": reseed and run again`
              : `result has no template version (expected "${template}"): reseed and run again` });
          continue;
        }
        const revs = r._revs || [r._rev];
        const badRevIdx = head ? revs.findIndex((rev) => rev !== head) : -1;
        if (badRevIdx !== -1) {
          const gotRev = revs[badRevIdx];
          rows.push({ id, status: 'stale', covered: false,
            reason: gotRev ? `result from ${String(gotRev).slice(0, 9)}, the project is at ${head.slice(0, 9)}: run the tier again`
              : `result has no git rev (the project is at ${head.slice(0, 9)}): run the tier again` });
          continue;
        }
        const need = tier === 'flutter' ? A11Y_MODALITIES : ['labels', 'targets', 'contrast', 'textscale'];
        const gaps = need.filter((m) => !r[m] || !VALID.has(r[m].status) || (r[m].status === 'n/a' && !hasReason(r[m])));
        if (gaps.length) { rows.push({ id, status: 'partial', covered: false, reason: `no result for ${gaps.join(', ')}` }); continue; }
        const failed = need.filter((m) => r[m].status === 'fail');
        rows.push({ id, status: failed.length ? 'checked: findings' : 'checked', covered: true, ...(failed.length ? { reason: failed.join(', ') } : {}) });
      }
      const plannedKeys = new Set(planned.map((p) => p.key));
      const extra = [...res.rows.keys()].filter((k) => !plannedKeys.has(k));
      if (extra.length) rows.push({ id: 'a11y:unplanned', status: 'note', covered: true, reason: `${extra.length} result row(s) the atlas does not plan, first "${extra[0]}"` });
      for (const check of profile.a11y.device || DEVICE_CHECKS.ios) {
        const d = res.device?.checks?.[check];
        const ok = d && VALID.has(d.status) && (d.status !== 'n/a' || hasReason(d));
        rows.push(ok ? { id: `a11y-device:${check}`, status: d.status === 'fail' ? 'checked: findings' : 'checked', covered: true }
          : { id: `a11y-device:${check}`, status: 'pending-device', covered: true, reason: 'needs a real device or simulator run; listed, not skipped' });
      }
    }
  }
  return rows;
}

const emptyFail = (v) => ({ rule: 'failed', severity: 2, detail: v.reason || 'status is fail with no violations listed',
  device: (Array.isArray(v.devices) && v.devices[0]) || 'unknown' });

// checks.json entries and det findings from the native results: one finding per modality x violation rule.
export function a11yDeterministic(profile, { project = '.' } = {}) {
  const entries = [], findings = [];
  const tier = profile.a11y?.native;
  if (!(profile.surfaces || []).includes('ios') || !NATIVE_TIERS.includes(tier)) return { entries, findings };
  const res = loadResults(resultsDir(profile, path.resolve(project)));
  const planned = new Set(nativeRows(profile).filter((r) => !r.skip).map((r) => r.key));
  const groups = new Map();
  for (const [row, r] of res.rows) {
    if (!planned.has(row)) continue;
    for (const m of A11Y_MODALITIES) {
      const v = r[m];
      if (!v || v.status !== 'fail') continue;
      const id = `a11y:${row}:${m}`;
      const violations = Array.isArray(v.violations) ? v.violations : [];
      entries.push({ id, kind: 'a11y', tool: tier, row, modality: m, violations });
      const list = violations.length ? violations : [emptyFail(v)];
      for (const x of list) {
        const rule = x.rule || 'failed';
        const g = `${m}|${rule}`;
        if (!groups.has(g)) groups.set(g, { m, rule, first: { id, row, device: x.device || 'unknown', detail: x.detail || 'see results', ...x }, rows: new Set(), n: 0, severity: 0 });
        const e = groups.get(g);
        e.rows.add(row); e.n++; e.severity = Math.max(e.severity, Number.isInteger(x.severity) ? x.severity : 2);
      }
    }
  }
  for (const g of groups.values()) {
    findings.push({ lens: 'deterministic', tier: 'deterministic', severity: Math.min(4, g.severity), rule: RULE_OF[g.m], evidence: g.first.id,
      what: `${g.m} / ${g.rule}: ${g.n} violation${g.n > 1 ? 's' : ''} on ${g.rows.size} row${g.rows.size > 1 ? 's' : ''}; first ${g.first.detail} (${g.first.row}, ${g.first.device})`,
      fix: FIX[`${g.m}|${g.rule}`] || FIX[g.m] });
  }
  if (res.device?.checks && typeof res.device.checks === 'object') {
    for (const [check, d] of Object.entries(res.device.checks)) {
      if (!d || d.status !== 'fail') continue;
      const id = `a11y-device:${check}`;
      const violations = Array.isArray(d.violations) ? d.violations : [];
      entries.push({ id, kind: 'a11y', tool: 'device', check, violations });
      findings.push({ lens: 'deterministic', tier: 'deterministic', severity: 3, rule: check === 'hw-keyboard' ? 'a11y-keyboard' : 'a11y-labels', evidence: id,
        what: `${check}: ${violations.length} issue(s); first ${violations[0]?.detail || 'see device.json'}`, fix: 'see device.json' });
    }
  }
  findings.sort((a, b) => b.severity - a.severity);
  return { entries, findings };
}

// A finding for every open a11y row, so det itself reads FAIL when the tier is missing or short (never "pass").
export function a11yGapFindings(covRows) {
  const open = covRows.filter((r) => !r.covered);
  if (!open.length) return [];
  return [{ lens: 'deterministic', tier: 'deterministic', severity: 4, rule: 'a11y-tier-missing', evidence: 'a11y:coverage',
    what: `${open.length} accessibility row${open.length > 1 ? 's' : ''} not checked; first ${open[0].id}: ${open[0].reason}`,
    fix: open[0].status === 'no-tier' ? 'name the tier in the profile (a11y.native) and seed its harness (cd-init)' : 'run the tier over every atlas row, then det again' }];
}

const FIX = {
  labels: 'give every control a label and a role (Semantics(button: true, label: ...), tooltip, or a labelled widget)',
  'labels|no-role': 'use a button widget, or wrap the tap target in Semantics(button: true)',
  'labels|duplicate-label': 'name each action by its subject ("Open the brief", not "Open")',
  'labels|unlabeled-image': 'name the image, or exclude it from semantics when it is decoration',
  targets: 'make the hit area at least 44 x 44 pt (padding or a SizedBox around the control)',
  contrast: 'use a token that meets 4.5:1 for body text, 3:1 for large text',
  textscale: 'let the text wrap or the row grow at large text sizes; never clamp the scale',
  keyboard: 'every action is a focusable control in reading order, with a visible focus ring',
  'keyboard|esc': 'close the sheet or layer on Esc (a DismissIntent action, or a Shortcuts entry)',
  'keyboard|focus-invisible': 'draw a focus ring or highlight on keyboard focus',
  motion: 'stop or shorten the animation when MediaQuery.disableAnimationsOf(context) is true',
};

// What `eye-check a11y` prints: the rows, a count per status, the open ones.
export function a11yReport(profile, { project = '.', manifest } = {}) {
  const rows = a11yCoverage(profile, { project, manifest });
  const by = {};
  for (const r of rows) by[r.status] = (by[r.status] || 0) + 1;
  const det = a11yDeterministic(profile, { project });
  return { ok: rows.every((r) => r.covered), tier: { web: (profile.surfaces || ['web']).includes('web') ? 'axe' : null, ios: profile.a11y?.native || null },
    results: (profile.surfaces || []).includes('ios') ? resultsDir(profile, path.resolve(project)) : null,
    counts: by, open: rows.filter((r) => !r.covered), pending_device: rows.filter((r) => r.status === 'pending-device').map((r) => r.id),
    findings: det.findings };
}
