#!/usr/bin/env node
// The two layers: personal taste (a file outside every repo) and the project (.cd/profile.json, .cd/rules.md).
// Reads them, validates them, writes a pick to the right one. No dependencies (Node >= 18).
//
// CLI (all print JSON, exit 1 on a refusal):
//   node layers.mjs resolve [projectDir] [--surface web|ios]
//   node layers.mjs validate-profile <file>
//   node layers.mjs validate-taste [file]
//   node layers.mjs init [projectDir]
//   node layers.mjs add-pick --layer personal|project --rule <text> --check <text> [--scope all|web|ios]
//        [--kind pick|override|seed|reaction] [--ref <text>] [--id <id>] [--supersedes <id>] [--project <dir>]
// resolve, validate-taste and add-pick also take --taste-option and --terms-option: the install options, which a
// skill passes single-quoted as '${user_config.taste_path}' and '${user_config.privacy_terms}'. Claude Code exports
// CLAUDE_PLUGIN_OPTION_<KEY> to hooks only, not to a skill's Bash commands, so the flags are the route from a skill;
// an option left unset stays the literal ${...} and counts as unset.
import { existsSync, readFileSync, realpathSync, writeFileSync, mkdirSync, readdirSync, statSync, copyFileSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const PROFILES = join(here, '..', 'profiles');
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

// ---------- a small JSON-schema checker (the subset our two schemas use) ----------
function typeOk(v, t) {
  if (t === 'array') return Array.isArray(v);
  if (t === 'null') return v === null;
  if (t === 'integer') return Number.isInteger(v);
  if (t === 'object') return v !== null && typeof v === 'object' && !Array.isArray(v);
  return typeof v === t;
}

export function checkSchema(value, schema, root = schema, path = '$') {
  const errs = [];
  if (schema.$ref) {
    const sub = schema.$ref.replace(/^#\//, '').split('/').reduce((o, k) => o[k], root);
    return checkSchema(value, sub, root, path);
  }
  if (schema.type) {
    const ts = [].concat(schema.type);
    if (!ts.some((t) => typeOk(value, t))) return [`${path}: expected ${ts.join('|')}`];
  }
  if (schema.const !== undefined && value !== schema.const) errs.push(`${path}: must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value)) errs.push(`${path}: must be one of ${schema.enum.join(', ')}`);
  if (typeof value === 'string') {
    if (schema.minLength && value.length < schema.minLength) errs.push(`${path}: too short`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errs.push(`${path}: does not match ${schema.pattern}`);
  }
  if (typeof value === 'number' && schema.minimum !== undefined && value < schema.minimum) errs.push(`${path}: below ${schema.minimum}`);
  if (Array.isArray(value)) {
    if (schema.minItems && value.length < schema.minItems) errs.push(`${path}: needs ${schema.minItems}+ items`);
    if (schema.uniqueItems && new Set(value.map((x) => JSON.stringify(x))).size !== value.length) errs.push(`${path}: items must be unique`);
    if (schema.items) value.forEach((x, i) => errs.push(...checkSchema(x, schema.items, root, `${path}[${i}]`)));
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const k of schema.required || []) if (!(k in value)) errs.push(`${path}: missing "${k}"`);
    const props = schema.properties || {};
    for (const [k, v] of Object.entries(value)) {
      if (props[k]) errs.push(...checkSchema(v, props[k], root, `${path}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${path}: unknown field "${k}"`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object')
        errs.push(...checkSchema(v, schema.additionalProperties, root, `${path}.${k}`));
    }
    if (schema.if && checkSchema(value, schema.if, root, path).length === 0 && schema.then)
      errs.push(...checkSchema(value, schema.then, root, path));
  }
  return errs;
}

export const validateProfile = (p) => checkSchema(p, readJson(join(PROFILES, 'profile.schema.json')));
export const validateTaste = (t) => checkSchema(t, readJson(join(PROFILES, 'taste.schema.json')));

// ---------- paths ----------
const isLiteral = (s) => typeof s !== 'string' || !s || /\$\{[^}]*\}/.test(s);

// Eval mode (CD_EVAL=1 or EVAL_CD_EVAL=1): the taste file is CD_TASTE_PATH only; ~/.cd is never opened.
// Otherwise: CD_TASTE_PATH, then the install option (unset when empty or a literal ${...}), then ~/.cd/taste.json.
export function resolveTastePath(env = process.env, opts = {}) {
  const pick = (name) => env[name] || env[`EVAL_${name}`];
  const path = pick('CD_TASTE_PATH');
  if (env.CD_EVAL === '1' || env.EVAL_CD_EVAL === '1') {
    if (!path) return { refused: 'eval mode needs CD_TASTE_PATH', eval: true };
    return { path: resolve(path), eval: true };
  }
  if (path) return { path: resolve(path), eval: false };
  const option = opts.userConfig ?? env.CLAUDE_PLUGIN_OPTION_TASTE_PATH;
  if (!isLiteral(option)) return { path: resolve(option), eval: false };
  return { path: join(opts.home || env.HOME || homedir(), '.cd', 'taste.json'), eval: false };
}

function termsPath(env = process.env, opts = {}) {
  if (env.CD_PRIVACY_TERMS) return env.CD_PRIVACY_TERMS;
  const option = opts.privacyTerms ?? env.CLAUDE_PLUGIN_OPTION_PRIVACY_TERMS;
  return isLiteral(option) ? null : option;
}

// ---------- privacy ----------
// With the file present, a matching rule is refused. Absent: warn once per run and write;
// CD_PRIVACY_STRICT=1 refuses instead.
const warned = new Set();
export function privacyCheck(rule, env = process.env, opts = {}) {
  const file = termsPath(env, opts);
  if (!file || !existsSync(file)) {
    if (env.CD_PRIVACY_STRICT === '1') return { ok: false, reason: 'privacy-terms file missing and CD_PRIVACY_STRICT=1' };
    const warning = 'privacy-terms file not found: rule not checked against it';
    const first = !warned.has(warning) || opts.warnEvery;
    warned.add(warning);
    return { ok: true, warning: first ? warning : undefined };
  }
  const terms = readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const text = [rule.id, rule.rule, rule.check, rule.source?.ref].filter(Boolean).join('\n').toLowerCase();
  const hit = terms.find((t) => text.includes(t.toLowerCase()));
  return hit ? { ok: false, reason: 'rule matches a privacy term' } : { ok: true };
}

// ---------- readers ----------
export function readTaste(path) {
  if (!existsSync(path)) return { rules: [], missing: true, errors: [] };
  let data;
  try { data = readJson(path); } catch (e) { return { rules: [], errors: [`taste file is not JSON: ${e.message}`] }; }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.rules)) {
    return { rules: [], errors: validateTaste(data) };
  }
  const schema = readJson(join(PROFILES, 'taste.schema.json'));
  const containerErrs = checkSchema({ ...data, rules: [] }, schema);
  if (containerErrs.length) return { rules: [], errors: containerErrs };
  const rules = [];
  const errors = [];
  data.rules.forEach((r, i) => {
    const ruleErrs = checkSchema(r, schema.$defs.rule, schema, `$.rules[${i}]`);
    if (ruleErrs.length) {
      const label = r && typeof r.id === 'string' && r.id ? ` (${r.id})` : '';
      errors.push(...ruleErrs.map((e) => `skipped invalid taste rule${label}: ${e}`));
    } else {
      rules.push(r);
    }
  });
  return { rules, errors };
}

export function readProfile(dir) {
  const file = join(dir, '.cd', 'profile.json');
  if (!existsSync(file)) return { profile: null, missing: true, errors: [] };
  let p;
  try { p = readJson(file); } catch (e) { return { profile: null, errors: [`profile is not JSON: ${e.message}`] }; }
  const errors = validateProfile(p);
  return { profile: errors.length ? null : p, errors };
}

// rules.md: a bullet per rule, "- <id>: <rule> (check: <how>)". Other lines are prose and ignored.
const RULE_LINE = /^\s*[-*]\s+([a-z0-9][a-z0-9-]*):\s+(.+?)\s+\(check:\s*(.+)\)\s*$/;
export function readProjectRules(dir, profile) {
  const file = resolve(dir, profile?.rules || '.cd/rules.md');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').map((l) => RULE_LINE.exec(l)).filter(Boolean)
    .map((m) => ({ id: m[1], rule: m[2], check: m[3], scope: 'all', origin: 'project' }));
}

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// All three layers, merged for one surface. A project rule beats a personal rule on the same check
// (same normalized check text); each conflict is listed once.
export function resolveLayers(dir, { surface, env = process.env, opts = {} } = {}) {
  const t = resolveTastePath(env, opts);
  if (t.refused) return { refused: t.refused };
  const { profile, errors: profileErrors } = readProfile(dir);
  const projectRules = readProjectRules(dir, profile);
  const taste = readTaste(t.path);
  const personal = taste.rules.filter((r) => r.status === 'active' && (r.scope === 'all' || !surface || r.scope === surface))
    .map((r) => ({ ...r, origin: 'personal' }));
  const byCheck = new Map(projectRules.map((r) => [norm(r.check), r]));
  const conflicts = [];
  const kept = [];
  for (const r of personal) {
    const p = byCheck.get(norm(r.check));
    if (p) conflicts.push({ check: r.check, project: p.id, personal: r.id });
    else kept.push(r);
  }
  return {
    profile, projectRules, rules: [...projectRules, ...kept], conflicts,
    tastePath: t.path, tasteMissing: !!taste.missing,
    errors: [...profileErrors, ...taste.errors],
  };
}

// ---------- the pick router ----------
// A pick that names a project token, surface or component goes to the project; otherwise personal.
// "Fits both" is the skill's one-line question; this only reports a project match.
export function suggestLayer(text, projectTerms = []) {
  const t = text.toLowerCase();
  return projectTerms.some((x) => x && t.includes(x.toLowerCase())) ? 'project' : 'personal';
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'rule';
const today = () => new Date().toISOString().slice(0, 10);

function git(cwd, args) {
  return spawnSync('git', ['-c', 'user.name=cd', '-c', 'user.email=cd@localhost', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8' });
}

// Writes a pick to the personal taste file and commits it in the taste folder's own local git repo.
export function writePersonalPick(pick, { env = process.env, opts = {} } = {}) {
  const t = resolveTastePath(env, opts);
  if (t.refused) return { ok: false, reason: t.refused };
  const rule = {
    id: pick.id || slug(pick.rule),
    rule: pick.rule,
    check: pick.check,
    scope: pick.scope || 'all',
    source: { date: pick.date || today(), kind: pick.kind || 'pick', ...(pick.ref ? { ref: pick.ref } : {}) },
    status: 'active',
    ...(pick.supersedes ? { supersedes: pick.supersedes } : {}),
  };
  const taste = existsSync(t.path) ? readTaste(t.path) : { rules: [], errors: [] };
  if (taste.errors.length) return { ok: false, reason: `existing taste file is invalid: ${taste.errors[0]}` };
  if (taste.rules.some((r) => r.id === rule.id)) return { ok: false, reason: `rule id "${rule.id}" already exists` };
  if (rule.supersedes && !taste.rules.some((r) => r.id === rule.supersedes))
    return { ok: false, reason: `supersedes "${rule.supersedes}": no such rule` };
  const priv = privacyCheck(rule, env, opts);
  if (!priv.ok) return { ok: false, reason: priv.reason };
  const rules = taste.rules.map((r) => (r.id === rule.supersedes ? { ...r, status: 'retired' } : r)).concat(rule);
  const doc = { version: 1, rules };
  const errs = validateTaste(doc);
  if (errs.length) return { ok: false, reason: errs[0] };

  const folder = dirname(t.path);
  mkdirSync(folder, { recursive: true });
  if (!existsSync(join(folder, '.git'))) git(folder, ['init', '-q']);
  writeFileSync(t.path, JSON.stringify(doc, null, 2) + '\n');
  git(folder, ['add', '--', basename(t.path)]);
  const c = git(folder, ['commit', '-q', '-m', `taste: ${rule.source.kind} ${rule.id}`]);
  if (c.status !== 0) return { ok: false, reason: `git commit failed: ${c.stderr.trim()}` };
  const sha = git(folder, ['rev-parse', '--short', 'HEAD']).stdout.trim();
  return { ok: true, layer: 'personal', file: t.path, id: rule.id, commit: sha, warning: priv.warning };
}

// Writes a pick to the project's rules file. consent "commit" (the default): an ordinary diff for the session
// to commit, no git here. Any other consent names the project's own path: the rule is handed over unchanged.
export function writeProjectPick(pick, dir, { env = process.env, opts = {} } = {}) {
  const { profile, errors } = readProfile(dir);
  if (errors.length) return { ok: false, reason: errors[0] };
  const rule = { id: pick.id || slug(pick.rule), rule: pick.rule, check: pick.check };
  if (!/^[a-z0-9][a-z0-9-]*$/.test(rule.id)) return { ok: false, reason: `rule id "${rule.id}" must be lowercase letters, digits and hyphens` };
  if (/[\r\n]/.test(rule.rule + rule.check)) return { ok: false, reason: 'a project rule is one line: no line breaks in the rule or the check' };
  const priv = privacyCheck({ ...rule, source: { ref: pick.ref } }, env, opts);
  if (!priv.ok) return { ok: false, reason: priv.reason };
  const consent = profile?.consent || 'commit';
  if (consent !== 'commit') return { ok: true, layer: 'project', handoff: consent, rule };
  const file = resolve(dir, profile?.rules || '.cd/rules.md');
  if (readProjectRules(dir, profile).some((r) => r.id === rule.id)) return { ok: false, reason: `rule id "${rule.id}" already exists` };
  mkdirSync(dirname(file), { recursive: true });
  const prior = existsSync(file) ? readFileSync(file, 'utf8') : '# Project design rules\n\n';
  writeFileSync(file, `${prior.replace(/\n*$/, '\n')}- ${rule.id}: ${rule.rule} (check: ${rule.check})\n`);
  return { ok: true, layer: 'project', file, id: rule.id, warning: priv.warning };
}

// ---------- cd-init: read the project, write a profile, never overwrite ----------
const DEFAULT_DEVICES = ['393x852@3', '834x1194@2', '1440x900@1'];

function walkFiles(dir, match, depth = 3, out = []) {
  if (depth < 0 || !existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.') || name === 'node_modules' || name === '_site' || name === 'docs') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walkFiles(p, match, depth - 1, out);
    else if (match(p)) out.push(p);
  }
  return out;
}

function detectProject(dir) {
  const has = (f) => existsSync(join(dir, f));
  const claude = has('CLAUDE.md') ? readFileSync(join(dir, 'CLAUDE.md'), 'utf8') : '';
  // A Flutter app (pubspec.yaml naming the flutter sdk) at the root or one level down (mobile/, app/).
  const flutterDir = ['.', ...(existsSync(dir) ? readdirSync(dir).filter((n) => !n.startsWith('.') && statSync(join(dir, n)).isDirectory()) : [])]
    .find((n) => existsSync(join(dir, n, 'pubspec.yaml')) && /\bsdk:\s*flutter\b/.test(readFileSync(join(dir, n, 'pubspec.yaml'), 'utf8')));
  const hasIos = (existsSync(dir) && readdirSync(dir).some((n) => n.endsWith('.xcodeproj') || n === 'project.yml'))
    || (flutterDir !== undefined && existsSync(join(dir, flutterDir, 'ios')));
  const jekyll = has('_config.yml');
  const css = walkFiles(dir, (p) => p.endsWith('.css'));
  const web = jekyll || has('index.html') || css.length > 0 || has('package.json');
  const surfaces = [web && 'web', hasIos && 'ios'].filter(Boolean);

  const routes = new Set(['/']);
  for (const f of walkFiles(join(dir, '_pages'), (p) => p.endsWith('.html') || p.endsWith('.md'))) {
    const m = /^---[\s\S]*?\npermalink:\s*(\S+)[\s\S]*?\n---/.exec(readFileSync(f, 'utf8'));
    if (m) routes.add(m[1].replace(/^([^/])/, '/$1'));
  }
  const checks = walkFiles(join(dir, 'scripts'), (p) => /verify[-\w]*\.(py|mjs|sh)$/.test(p), 1).map((p) => {
    const rel = p.slice(dir.length + 1);
    const runner = rel.endsWith('.py') ? 'python3' : rel.endsWith('.mjs') ? 'node' : 'bash';
    return { name: basename(rel).replace(/\.\w+$/, ''), cmd: `${runner} ${rel}` };
  });
  // Tokens & modern web manifests: DTCG file, closed-catalog gen-UI manifest, llms.txt, Storybook.
  const tokens = ['.cd/tokens.json', 'tokens.json', 'design-tokens.json'].find(has);
  const catalog = ['.cd/catalog.json', 'catalog.json'].find(has);
  const llmsTxt = has('llms.txt') || has('public/llms.txt');
  const storybook = has('.storybook');
  return { claude, jekyll, surfaces, routes: [...routes], checks, tokens, catalog, llmsTxt, storybook, css: css.map((p) => p.slice(dir.length + 1)), flutterDir };
}

// The native a11y tier: flutter when the app is Flutter, else xcui for a native iOS app. The harness is a new file,
// seeded once and never overwritten (eye-check refuses a copy whose first line drifts from the plugin's).
const A11Y_TEMPLATES = { flutter: join(here, '..', 'a11y', 'flutter', 'cd_a11y.dart'), xcui: join(here, '..', 'a11y', 'ios', 'CdA11yAuditTests.swift') };
export function a11ySeed(d) {
  if (!d.surfaces.includes('ios')) return null;
  if (d.flutterDir !== undefined) {
    const harness = join(d.flutterDir, 'test', 'cd_a11y', 'cd_a11y.dart').replace(/^\.\//, '');
    return { native: 'flutter', harness, results: path.join(homedir(), '.cache', 'cd', 'evidence', '<project>', 'a11y'),
      run: `cd ${d.flutterDir} && CD_A11Y_SHARD=<area>-- CD_A11Y_OUT=<results>/<area>.json flutter test test/cd_a11y_atlas_test.dart` };
  }
  return { native: 'xcui', harness: '.cd/a11y/CdA11yAuditTests.swift' };
}

// With the project's CLAUDE.md present: 0 questions. Without: at most 3, returned and nothing written.
export function initProject(dir) {
  const d = detectProject(dir);
  const profileFile = join(dir, '.cd', 'profile.json');
  const rulesFile = join(dir, '.cd', 'rules.md');
  if (!d.claude && !existsSync(profileFile)) {
    return {
      ok: true, wrote: [], questions: [
        'Which surface does this project draw: web, ios or both?',
        'For web: how is it built or served (a build command and a folder, or a 127.0.0.1 URL)?',
        'Which routes or screens matter most?',
      ],
    };
  }
  const wrote = [];
  const skipped = [];
  mkdirSync(join(dir, '.cd'), { recursive: true });
  if (existsSync(profileFile)) skipped.push('.cd/profile.json');
  else {
    const profile = { surfaces: d.surfaces.length ? d.surfaces : ['web'] };
    if (profile.surfaces.includes('web')) {
      profile.web = { routes: d.routes, devices: DEFAULT_DEVICES };
      if (d.jekyll) profile.web.build = 'bundle exec jekyll build';
    }
    profile.rules = '.cd/rules.md';
    if (d.checks.length) profile.checks = d.checks;
    if (d.tokens) profile.tokens = d.tokens;
    const seed = a11ySeed(d);
    if (seed) profile.a11y = { native: seed.native, harness: seed.harness };
    profile.consent = 'commit';
    const errs = validateProfile(profile);
    if (errs.length) return { ok: false, reason: errs[0] };
    writeFileSync(profileFile, JSON.stringify(profile, null, 2) + '\n');
    wrote.push('.cd/profile.json');
  }
  const todo = [];
  const seed = a11ySeed(d);
  if (seed) {
    const target = join(dir, seed.harness);
    if (existsSync(target)) skipped.push(seed.harness);
    else { mkdirSync(dirname(target), { recursive: true }); copyFileSync(A11Y_TEMPLATES[seed.native], target); wrote.push(seed.harness); }
    const prof = existsSync(profileFile) ? readJson(profileFile) : {};
    if (!prof.a11y) todo.push(`add "a11y": ${JSON.stringify({ native: seed.native, harness: seed.harness })} to .cd/profile.json: until then the ios surface's coverage gate stays shut`);
    todo.push(seed.native === 'flutter'
      ? `write the atlas test: one CdA11yCell per profile.states row (key "<screen>--<state>"), then cdA11yMain(cells); run one area per flutter test (${seed.run})`
      : 'add .cd/a11y/CdA11yAuditTests.swift to the UI test target and point CD_A11Y_OUT at the results folder');
  }
  if (existsSync(rulesFile)) skipped.push('.cd/rules.md');
  else {
    const head = '# Project design rules\n\nOne bullet per rule: `- <id>: <rule> (check: <how the eye tests it>)`.\n';
    const note = d.claude ? '\nThe styling and copy rules in CLAUDE.md apply; add them here as bullets when the eye should test them.\n' : '';
    writeFileSync(rulesFile, head + note);
    wrote.push('.cd/rules.md');
  }
  return { ok: true, wrote, skipped, questions: [], ...(todo.length ? { todo } : {}) };
}

// ---------- CLI ----------
function flags(argv) {
  const f = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) f[argv[i].slice(2)] = argv[++i];
    else f._.push(argv[i]);
  }
  return f;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const f = flags(rest);
  const env = process.env;
  const opts = { userConfig: f['taste-option'], privacyTerms: f['terms-option'] };
  let out;
  switch (cmd) {
    case 'resolve': out = resolveLayers(resolve(f._[0] || process.cwd()), { surface: f.surface, env, opts }); break;
    case 'validate-profile': { const e = validateProfile(readJson(f._[0])); out = { ok: !e.length, errors: e }; break; }
    case 'validate-taste': {
      const t = f._[0] ? { path: f._[0] } : resolveTastePath(env, opts);
      if (t.refused) { out = { ok: false, reason: t.refused }; break; }
      if (!existsSync(t.path)) { out = { ok: false, reason: `no taste file at ${t.path}` }; break; }
      const doc = readJson(t.path);
      const e = validateTaste(doc);
      // A taste file placed by hand (a seed) gets the same privacy check as a written pick.
      const priv = e.length ? [] : doc.rules.map((r) => [r.id, privacyCheck(r, env, opts)]);
      const refused = priv.filter(([, p]) => !p.ok).map(([id, p]) => `${id}: ${p.reason}`);
      const warning = priv.map(([, p]) => p.warning).find(Boolean);
      out = { ok: !e.length && !refused.length, errors: [...e, ...refused], ...(warning ? { warning } : {}) };
      break;
    }
    case 'init': out = initProject(resolve(f._[0] || process.cwd())); break;
    case 'add-pick': {
      const pick = { rule: f.rule, check: f.check, scope: f.scope, kind: f.kind, ref: f.ref, id: f.id, supersedes: f.supersedes };
      if (!pick.rule || !pick.check) { out = { ok: false, reason: '--rule and --check are required' }; break; }
      out = f.layer === 'project' ? writeProjectPick(pick, resolve(f.project || process.cwd()), { env, opts })
        : writePersonalPick(pick, { env, opts });
      break;
    }
    default: out = { ok: false, reason: 'usage: layers.mjs resolve|validate-profile|validate-taste|init|add-pick' };
  }
  console.log(JSON.stringify(out, null, 2));
  process.exitCode = out.ok === false || out.refused ? 1 : 0;
}

let isDirectEntry = false;
if (process.argv[1]) {
  try {
    isDirectEntry = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    isDirectEntry = process.argv[1] === fileURLToPath(import.meta.url);
  }
}
if (isDirectEntry) main(process.argv.slice(2));
