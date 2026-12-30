// Fail-closed reader for founder-owned gate mode files (plan-gate-mode.json, builder-guard-mode.json).
// Valid values are exactly "log" and "block". Env overrides are honored only under the exact test allowlist.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const GATE_MODES = Object.freeze(['log', 'block']);
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_FOUNDER_KIT_ROOT = fs.realpathSync.native(path.resolve(HERE, '..', '..'));

function realOrResolved(p) {
  const abs = path.resolve(p);
  try { return fs.realpathSync.native(abs); } catch { /* climb */ }
  const parent = path.dirname(abs);
  if (parent === abs) return abs;
  return path.join(realOrResolved(parent), path.basename(abs));
}

function underTmpdir(p) {
  let tmp;
  try { tmp = fs.realpathSync.native(os.tmpdir()); } catch { tmp = path.resolve(os.tmpdir()); }
  const real = realOrResolved(p);
  return real === tmp || real.startsWith(tmp + path.sep);
}

function result(valid, mode, sha256, modeFile, reason, envIgnored) {
  return { valid, mode, sha256, modeFileSha256: sha256, modeFile, reason, envIgnored };
}

export function readGateMode({ founderKitRoot = DEFAULT_FOUNDER_KIT_ROOT, fileName, envVar, testEnv } = {}) {
  const env = testEnv && typeof testEnv === 'object' ? testEnv : process.env;
  const testMarker = testEnv === true || testEnv === '1' || env.FK_TEST_ENV === '1';
  let envIgnored = null;
  let modeFile = null;
  const override = envVar ? env[envVar] : null;
  if (typeof override === 'string' && override.trim()) {
    const candidate = override.trim();
    if (!testMarker) envIgnored = 'FK_TEST_ENV is not "1"';
    else if (!underTmpdir(candidate)) envIgnored = 'env override fixture root is outside os.tmpdir()';
    else modeFile = path.resolve(candidate);
  }
  if (!modeFile) {
    if (typeof fileName !== 'string' || !fileName || fileName !== path.basename(fileName) || fileName === '.' || fileName === '..') {
      return result(false, 'invalid', null, null, 'invalid mode file name', envIgnored);
    }
    if (typeof founderKitRoot !== 'string' || !founderKitRoot) {
      return result(false, 'invalid', null, null, 'founderKitRoot is required', envIgnored);
    }
    modeFile = path.join(path.resolve(founderKitRoot), fileName);
  }
  let buf;
  try {
    buf = fs.readFileSync(modeFile);
  } catch (e) {
    const reason = e && e.code === 'ENOENT'
      ? `mode file missing: ${modeFile}`
      : `mode file unreadable: ${e.message}`;
    return result(false, 'invalid', null, modeFile, reason, envIgnored);
  }
  const sha256 = createHash('sha256').update(buf).digest('hex');
  let parsed;
  try {
    parsed = JSON.parse(buf.toString('utf8'));
  } catch {
    return result(false, 'invalid', sha256, modeFile, 'mode file is malformed JSON', envIgnored);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return result(false, 'invalid', sha256, modeFile, 'mode file must be a JSON object {"mode":"log"|"block"}', envIgnored);
  }
  if (Object.keys(parsed).some(k => k !== 'mode')) {
    return result(false, 'invalid', sha256, modeFile, 'mode file has unexpected keys (expected only "mode")', envIgnored);
  }
  if (parsed.mode === 'log' || parsed.mode === 'block') {
    return result(true, parsed.mode, sha256, modeFile, null, envIgnored);
  }
  return result(false, 'invalid', sha256, modeFile, `unknown mode ${JSON.stringify(parsed.mode)} (expected "log" or "block")`, envIgnored);
}
