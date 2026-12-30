#!/usr/bin/env node
// Binary-aware & git-history-aware public-export privacy/secrets scanner.
// Scans every blob across full git history, commit messages, and working-tree files for:
// - Device UDIDs, private Tailscale/RFC6598 IPs, .ts.net hosts, local usernames/home paths
// - Keys/tokens, personal emails, phone numbers, private project names, team/app IDs, session links
// - Compiled Python (.pyc/.pyo) binaries and unexpanded ~/ai or $HOME literals in .mjs code
// - Optional external private word list via --terms <file> or PRIVACY_TERMS_FILE
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../lib/is-main-module.mjs';

const RULES = [
  ['device-udid', /0000\d{4}-[0-9A-Fa-f]{16}/g],
  ['tailscale-ip', /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/g],
  ['ts-net-host', /[a-z0-9-]+\.tail[0-9a-f]+\.ts\.net/gi],
  ['local-home-path', /\/Users\/(?!<user>|example|runner|nobody)[A-Za-z0-9._-]+/g],
  ['secret-token', /(?:ghp_[A-Za-z0-9]{30}|gho_[A-Za-z0-9]{30}|github_pat_\w{30}|sk-ant-[\w-]{20}|sk-proj-[\w-]{20}|sk-[A-Za-z0-9]{40}|nsec1[a-z0-9]{50}|AKIA[0-9A-Z]{16}|AIza[\w-]{35}|xox[bp]-\d+-\w+|BEGIN [A-Z ]*PRIVATE KEY-----|npm_[A-Za-z0-9]{36}|hf_[A-Za-z0-9]{30})/g],
  ['personal-email', /[A-Za-z0-9._%+-]+@(?:gmail|icloud|me|proton|protonmail|outlook|hotmail)\.[a-z]{2,4}/gi],
  ['phone-number', /\+(?:91|66|1)[ -]?\d[\d -]{8,12}\d/g],
  ['team-id', /DEVELOPMENT_TEAM\s*=\s*[A-Z0-9]{10}/g],
  ['claude-session-link', /claude\.ai\/code\/session_0[A-Za-z0-9]{15,}/g],
];

const UNEXPANDED_NODE_HOME_RE = /['"`](?:~\/|\$HOME\/)[^'"`\n]+['"`]/g;

function loadPrivateTerms(termsFile) {
  if (!termsFile || !fs.existsSync(termsFile)) return [];
  return fs.readFileSync(termsFile, 'utf8')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length > 3 && !l.startsWith('#'))
    .map(term => new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
}

export function scanBuffer(buf, relPath, { privateTermRegexes = [], isSelf = false } = {}) {
  const findings = [];
  if (relPath.endsWith('.pyc') || relPath.endsWith('.pyo')) {
    findings.push({ rule: 'compiled-pyc', file: relPath });
  }
  if (isSelf) return findings;
  const latin = buf.toString('latin1');
  for (const [rule, re] of RULES) {
    re.lastIndex = 0;
    if (re.test(latin)) findings.push({ rule, file: relPath });
  }
  if (relPath.endsWith('.mjs') || relPath.endsWith('.js')) {
    UNEXPANDED_NODE_HOME_RE.lastIndex = 0;
    if (UNEXPANDED_NODE_HOME_RE.test(latin)) {
      findings.push({ rule: 'unexpanded-home-in-js', file: relPath });
    }
  }
  for (const tre of privateTermRegexes) {
    if (tre.test(latin)) {
      findings.push({ rule: 'private-term', file: relPath });
      break;
    }
  }
  return findings;
}

export function scanRepo(repoDir, { termsFile = process.env.PRIVACY_TERMS_FILE || null } = {}) {
  const findings = [];
  const privateTermRegexes = loadPrivateTerms(termsFile);
  const absRepo = path.resolve(repoDir);

  // 1. Scan working tree files (including binaries)
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === '.git' || ent.name === 'node_modules') continue;
      const full = path.join(dir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) { walk(full); continue; }
      const rel = path.relative(absRepo, full).replace(/\\/g, '/');
      const isSelf = rel.endsWith('public-export-scan.mjs') || rel.endsWith('public-export-scan.test.mjs');
      findings.push(...scanBuffer(fs.readFileSync(full), rel, { privateTermRegexes, isSelf }));
    }
  };
  walk(absRepo);

  // 2. Scan all git history blobs and commit messages if repoDir is a git repo
  const gitCheck = spawnSync('git', ['-C', absRepo, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' });
  if (gitCheck.status === 0) {
    const revList = execFileSync('git', ['-C', absRepo, 'rev-list', '--all', '--objects'], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
    const objNames = new Map();
    for (const line of revList.split(/\r?\n/)) {
      const sp = line.indexOf(' ');
      if (sp > 0) objNames.set(line.slice(0, sp), line.slice(sp + 1));
    }
    for (const [oid, rel] of objNames.entries()) {
      const type = execFileSync('git', ['-C', absRepo, 'cat-file', '-t', oid], { encoding: 'utf8' }).trim();
      if (type !== 'blob') continue;
      const isSelf = rel.endsWith('public-export-scan.mjs') || rel.endsWith('public-export-scan.test.mjs');
      const buf = execFileSync('git', ['-C', absRepo, 'cat-file', 'blob', oid], { maxBuffer: 50 * 1024 * 1024 });
      for (const f of scanBuffer(buf, `git:${rel}`, { privateTermRegexes, isSelf })) findings.push(f);
    }
    const logBuf = execFileSync('git', ['-C', absRepo, 'log', '--all', '--format=%B'], { maxBuffer: 20 * 1024 * 1024 });
    findings.push(...scanBuffer(logBuf, 'git:commit-messages', { privateTermRegexes }));
  }

  // Deduplicate by rule + file
  const uniq = [];
  const seen = new Set();
  for (const f of findings) {
    const k = `${f.rule}|${f.file}`;
    if (!seen.has(k)) { seen.add(k); uniq.push(f); }
  }
  return { ok: uniq.length === 0, findings: uniq };
}

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  const target = args.find(a => !a.startsWith('--')) || process.cwd();
  const termsIdx = args.indexOf('--terms');
  const termsFile = termsIdx >= 0 ? args[termsIdx + 1] : (process.env.PRIVACY_TERMS_FILE || null);
  const res = scanRepo(target, { termsFile });
  if (!res.ok) {
    console.error(`public-export-scan FAIL (${res.findings.length} hits):`);
    for (const f of res.findings.slice(0, 30)) console.error(`  [${f.rule}] ${f.file}`);
    process.exit(1);
  }
  console.log(`public-export-scan PASS (0 hits in ${target})`);
}
