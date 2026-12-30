// Plan-pass record, plan-shape, model-family, repo and unit-ownership rules shared by the queue gate,
// the judge-side writer, and the Claude-side intake audit.
import fs from 'node:fs';
import path from 'node:path';

export const PLAN_PASS_SCHEMA = 'fk-plan-pass/v1';
export const PLAN_PATH_RE = /^docs\/plans\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.md$/;
export const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const PLANNER_SOURCES = Object.freeze(['commit-trailer', 'request-Planner']);
export const INTAKE_LINE_RE = /^Intake:\s*PASS exit 0 basis=(plan-file-only|docs-only|unit PASS|legacy)\s*$/m;

export function isValidSlug(slug) {
  return typeof slug === 'string' && SLUG_RE.test(slug) && !slug.includes('..');
}

export function planPathProblem(plan) {
  if (typeof plan !== 'string' || !plan.trim()) return 'plan path is missing';
  if (plan.startsWith('/') || plan.includes('\\')) return 'plan path must be repo-relative, not absolute';
  if (plan.split('/').some(s => !s || s === '.' || s === '..')) return 'plan path must not contain empty, "." or ".." segments';
  if (!PLAN_PATH_RE.test(plan)) return 'plan path must match docs/plans/*.md';
  return null;
}

export function isValidPlanPath(plan) {
  return planPathProblem(plan) === null;
}

export function planShapeProblem(planText) {
  if (typeof planText !== 'string') return 'plan text is missing';
  const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(planText);
  if (!fm) return 'plan is missing YAML frontmatter';
  if (!/^artifact_contract:[ \t]*ce-unified-plan\/[A-Za-z0-9._-]+[ \t]*$/m.test(fm[1])) {
    return 'plan frontmatter must declare artifact_contract: ce-unified-plan/...';
  }
  if (!/^##[ \t]+Goal Capsule[ \t]*$/m.test(planText)) return 'plan is missing ## Goal Capsule';
  return null;
}

// One Release, One Build (founder 2026-12-30): plans should split Tier 1 (fast lock-free unit/script
// proof before Claude review) from Tier 2 (the single integration build, reserved for activeRelease).
export function planTierWarnings(planText) {
  if (typeof planText !== 'string') return ['plan text is missing'];
  const warnings = [];
  if (!/\bTier\s*1\b/i.test(planText)) {
    warnings.push('plan does not declare Tier 1 (zero-slot unit/script proof before heavy build)');
  }
  if (!/\bTier\s*2\b/i.test(planText)) {
    warnings.push('plan does not declare Tier 2 (single integration build for activeRelease)');
  }
  return warnings;
}

const SKIP_VAR_PATTERN = '[A-Z0-9_]*(?:(?:SKIP|BYPASS)[A-Z0-9_]*(?:PREFLIGHT|GATE|CHECK|SHIM)|(?:PREFLIGHT|GATE|CHECK|SHIM)[A-Z0-9_]*(?:SKIP|BYPASS))[A-Z0-9_]*';
const SKIP_ASSIGN_RE = new RegExp(
  `\\b(${SKIP_VAR_PATTERN})\\s*[:=]\\s*['"]?(?:1|true|yes)['"]?(?=[\\s,;)}\\]"']|$)|\\b(K_HEAVY_SHIM)\\s*[:=]\\s*['"]?0['"]?(?=[\\s,;)}\\]"']|$)|(--skip-preflight)(?=[\\s,;)}\\]"']|$)`,
  'gi',
);
const SKIP_READ_RE = new RegExp(`(?:process\\.env\\.|env\\.|\\$\\{?)(${SKIP_VAR_PATTERN})\\b`, 'g');

// Scans script/code text for skip/bypass switches set to an on-value or read from env.
export function findSkipSwitchesInText(text) {
  if (typeof text !== 'string' || !text) return [];
  const hits = new Set();
  for (const m of text.matchAll(SKIP_ASSIGN_RE)) hits.add(m[1] || m[2] || m[3]);
  for (const m of text.matchAll(SKIP_READ_RE)) hits.add(m[1]);
  return [...hits];
}

// Scans ONLY added lines ('+...') of a unified git diff; removed lines ('-...') never trigger.
export function findSkipSwitchesInDiff(diffText) {
  if (typeof diffText !== 'string' || !diffText) return [];
  const added = [];
  for (const line of diffText.split(/\r?\n/)) {
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    added.push(line.slice(1));
  }
  return findSkipSwitchesInText(added.join('\n'));
}

function parseModel(name) {
  if (typeof name !== 'string') return null;
  const raw = name.trim().toLowerCase();
  if (!raw) return null;
  const isClaude = /^claude(?:[^a-z0-9]|$)/.test(raw);
  const rest = isClaude ? raw.replace(/^claude(?:[^a-z0-9]+)?/, '') : raw;
  const m = /^([a-z]+)(?:[^a-z0-9]+)?v?(\d{1,2}(?:[._-]\d{1,2})*)/.exec(rest);
  if (!m) return null;
  const version = m[2].replace(/[_-]/g, '.');
  return { isClaude, family: m[1], version, identity: `${m[1]}:${version}` };
}

export function normalizeModelFamily(name) {
  return parseModel(name)?.family ?? null;
}

export function normalizeModelIdentity(name) {
  return parseModel(name)?.identity ?? null;
}

export function isClaudeModel(name) {
  return Boolean(parseModel(name)?.isClaude);
}

export function parsePlanRepos(planText) {
  const repos = {};
  if (typeof planText !== 'string') return repos;
  let inRepos = false;
  for (const line of planText.split(/\r?\n/)) {
    if (/^##[ \t]+/.test(line)) {
      inRepos = /^##[ \t]+Repos[ \t]*$/.test(line);
      continue;
    }
    if (!inRepos || !/^\|/.test(line)) continue;
    const cells = line.split('|').slice(1, -1).map(c => c.trim().replace(/^`|`$/g, ''));
    if (cells.length < 2) continue;
    const [label, repoPath] = cells;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label)) continue;
    if (!repoPath.startsWith('/') || repoPath.includes('\0')) continue;
    if (!(label in repos)) repos[label] = repoPath;
  }
  return repos;
}

export function parsePlanUnitOwns(planText, unit, repos = null) {
  if (typeof planText !== 'string') return { ok: false, owns: [], problem: 'plan text is missing' };
  if (!unit || typeof unit !== 'string') return { ok: false, owns: [], problem: 'unit id is missing' };
  const lines = planText.split(/\r?\n/);
  const escaped = unit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headRe = new RegExp(`^###[ \\t]+${escaped}(?:[.\\s]|$)`);
  const start = lines.findIndex(l => headRe.test(l));
  if (start < 0) return { ok: false, owns: [], problem: `unit ${unit} not found in plan` };
  const nextHead = lines.findIndex((l, i) => i > start && /^#{2,3}[ \t]+/.test(l));
  const end = nextHead === -1 ? lines.length : nextHead;
  const section = lines.slice(start + 1, end);
  const filesLine = section.findIndex(l => /\*\*Files:\*\*/.test(l));
  if (filesLine < 0) return { ok: false, owns: [], problem: `unit ${unit} has no **Files:** entry` };
  const raw = [];
  const pushTokens = s => { for (const m of s.matchAll(/`([^`]+)`/g)) raw.push(m[1].trim()); };
  const firstFilesLine = section[filesLine];
  pushTokens(firstFilesLine.slice(firstFilesLine.indexOf('**Files:**') + '**Files:**'.length));
  for (const line of section.slice(filesLine + 1)) {
    if (/^\s*$/.test(line) || /^\s*-\s+\*\*/.test(line)) break;
    pushTokens(line);
  }
  if (!raw.length) return { ok: false, owns: [], problem: `unit ${unit} has no **Files:** entries` };
  const owns = [];
  for (const spec of raw) {
    const idx = spec.indexOf(':');
    if (idx <= 0 || idx === spec.length - 1) {
      return { ok: false, owns: [], problem: `unit ${unit} owns entry "${spec}" is not qualified (expected label:path)` };
    }
    const label = spec.slice(0, idx);
    const rel = spec.slice(idx + 1);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label)) {
      return { ok: false, owns: [], problem: `unit ${unit} owns entry "${spec}" has invalid repo label "${label}"` };
    }
    if (!rel || rel.startsWith('/') || rel.includes('\\') || rel.split('/').some(s => !s || s === '.' || s === '..')) {
      return { ok: false, owns: [], problem: `unit ${unit} owns entry "${spec}" has invalid path "${rel}"` };
    }
    if (repos && typeof repos === 'object' && !(label in repos)) {
      return { ok: false, owns: [], problem: `unit ${unit} owns entry "${spec}" names repo label "${label}" not in ## Repos` };
    }
    owns.push({ label, path: rel, raw: spec });
  }
  return { ok: true, owns, problem: null };
}

function realOrResolved(p) {
  let cur = path.resolve(p);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...rest); } catch { /* climb */ }
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(p);
    rest.unshift(path.basename(cur));
    cur = up;
  }
}

function verdictFileProblem(verdictFile, commit, rechecksRoot) {
  if (typeof verdictFile !== 'string' || !verdictFile.trim()) return 'verdictFile is missing';
  if (verdictFile.includes('\0')) return 'verdictFile contains a NUL byte';
  if (typeof rechecksRoot !== 'string' || !rechecksRoot) return 'rechecksRoot is required to validate verdictFile';
  if (verdictFile.split(/[\\/]/).some(s => s === '.' || s === '..')) return 'verdictFile must not contain "." or ".." segments';
  const root = path.resolve(rechecksRoot);
  const vdir = path.join(root, 'verdicts');
  const lexical = path.isAbsolute(verdictFile) ? path.resolve(verdictFile) : path.resolve(root, verdictFile);
  const realVdir = realOrResolved(vdir);
  const realFile = realOrResolved(lexical);
  if (realFile !== realVdir && !realFile.startsWith(realVdir + path.sep)) {
    return `verdictFile must be under ${vdir}`;
  }
  let st;
  try { st = fs.lstatSync(lexical); } catch { return `verdictFile is missing: ${verdictFile}`; }
  if (!st.isFile()) return `verdictFile must be a regular file (not a symlink): ${verdictFile}`;
  let text;
  try { text = fs.readFileSync(lexical, 'utf8'); } catch (e) { return `verdictFile is unreadable: ${e.message}`; }
  const first = text.split(/\r?\n/)[0] || '';
  const short = commit.slice(0, 7);
  if (!(/^\W*(?:verdict:?\s*)?PASS\b/i.test(first) && first.includes(short))) {
    return `verdict first line must open with PASS and ${short}`;
  }
  if (!/^[ \t]*Product alignment:[ \t]*PASS[ \t]*$/m.test(text)) return 'verdict is missing Product alignment: PASS';
  if (!/^[ \t]*Intake:/m.test(text)) return 'verdict is missing an Intake: line';
  if (!INTAKE_LINE_RE.test(text)) {
    return 'verdict Intake: line is malformed (expected: Intake: PASS exit 0 basis=plan-file-only|docs-only|unit PASS|legacy)';
  }
  return null;
}

export function planPassRecordProblem(rec, { rechecksRoot } = {}) {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return 'plan pass record must be a JSON object';
  if (rec.schema !== PLAN_PASS_SCHEMA) return `schema must be "${PLAN_PASS_SCHEMA}"`;
  if (rec.kind !== 'plan') return 'kind must be "plan"';
  if (!isValidSlug(rec.slug)) return 'slug is missing or invalid';
  if (typeof rec.planRepo !== 'string' || !rec.planRepo || !path.isAbsolute(rec.planRepo) || rec.planRepo.includes('\0')
    || rec.planRepo.split(/[\\/]/).some(s => s === '.' || s === '..')) {
    return 'planRepo must be an absolute real path';
  }
  let realRepo = null;
  try { realRepo = fs.realpathSync.native(rec.planRepo); } catch { /* missing repo is checked by git later */ }
  if (realRepo && realRepo !== rec.planRepo) return 'planRepo must be a canonical real path';
  const pathProblem = planPathProblem(rec.plan);
  if (pathProblem) return pathProblem;
  if (typeof rec.planSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(rec.planSha256)) return 'planSha256 must be 64 lowercase hex characters';
  if (typeof rec.commit !== 'string' || !/^[0-9a-f]{40}$/.test(rec.commit)) return 'commit must be 40 lowercase hex characters';
  if (rec.verdict !== 'PASS') return 'verdict must be "PASS"';
  if (!isClaudeModel(rec.judgeModel)) return 'judgeModel must be a Claude model (claude-FAMILY-VERSION)';
  const judgeFamily = normalizeModelFamily(rec.judgeModel);
  if (rec.judgeFamily !== judgeFamily) return 'judgeFamily does not match judgeModel';
  if (rec.by !== `claude-code ${rec.judgeModel}`) return 'by must be "claude-code <judgeModel>"';
  if (typeof rec.judgeSession !== 'string' || !rec.judgeSession.trim()) return 'judgeSession is missing or invalid';
  const plannerFamily = normalizeModelFamily(rec.plannerModel);
  if (!plannerFamily) return 'plannerModel is missing or not parseable';
  if (rec.plannerFamily !== plannerFamily) return 'plannerFamily does not match plannerModel';
  if (judgeFamily === plannerFamily) return 'judge and planner model families must differ';
  if (normalizeModelIdentity(rec.judgeModel) === normalizeModelIdentity(rec.plannerModel)) return 'judge and planner model identities must differ';
  if (!PLANNER_SOURCES.includes(rec.plannerSource)) return 'plannerSource must be "commit-trailer" or "request-Planner"';
  if (typeof rec.writtenAt !== 'string' || !Number.isFinite(Date.parse(rec.writtenAt))) return 'writtenAt must be an ISO timestamp';
  return verdictFileProblem(rec.verdictFile, rec.commit, rechecksRoot);
}

// R8 (ce-compound shift-left): flag plans claiming product_contract_source: ce-brainstorm
// that already carry Implementation Units without recorded Brainstorm Decisions or founder waiver.
export function brainstormSkipWarnings(planText) {
  if (typeof planText !== 'string' || !planText.trim()) return [];
  const claimsBrainstorm = /^product_contract_source:\s*ce-brainstorm\b/im.test(planText);
  const hasUnits = /^##\s+Implementation Units\b/im.test(planText);
  if (!claimsBrainstorm || !hasUnits) return [];
  const hasDecisions = /^#{2,3}\s+.*Brainstorm Decisions\b/im.test(planText);
  const hasWaiver = /^Brainstorm-waived-by:\s*founder\b/im.test(planText);
  if (hasDecisions || hasWaiver) return [];
  return ['plan claims product_contract_source: ce-brainstorm with Implementation Units but has no Brainstorm Decisions section or Brainstorm-waived-by: founder'];
}
