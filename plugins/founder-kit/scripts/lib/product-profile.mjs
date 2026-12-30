import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const RECOVERY_MODES = new Set(['binary-rollback', 'backward-compat-redeploy', 'forward-fix-killswitch']);
const COMMAND_KEYS = ['unit', 'seam', 'dst', 'artifactLaunch', 'upgradeReplay', 'visual'];
const SWITCH_KINDS = new Set(['runtime-setting', 'env-flag', 'always-on']);
const METRIC_KINDS = new Set(['numeric', 'safety-zero-miss', 'blind-reader']);
const METRIC_OPS = new Set(['lte', 'gte']);
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = value => typeof value === 'string' && value.trim().length > 0;
const isPositiveNumber = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const isPositiveInt = value => Number.isInteger(value) && value > 0;
const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);
const isSafeRelPath = value => isNonEmptyString(value) && !path.isAbsolute(value) && !path.win32.isAbsolute(value) && !value.split(/[\\/]+/).includes('..');
const isStringArray = value => Array.isArray(value) && value.length > 0 && value.every(isNonEmptyString);
const push = (errors, condition, message) => { if (condition) errors.push(message); };

export function computeProfileHash(rawText) {
  return createHash('sha256').update(rawText, 'utf8').digest('hex');
}

function validateModules(profile, errors) {
  const modules = profile.modules;
  if (!Array.isArray(modules) || modules.length === 0) { errors.push('modules must be a non-empty array'); return; }
  modules.forEach((mod, i) => {
    const label = `modules[${i}]`; if (!isObject(mod)) { errors.push(`${label} must be an object`); return; }
    [['name', isNonEmptyString, 'a non-empty string'], ['path', isNonEmptyString, 'a non-empty string'], ['exemplarPath', (v) => v === undefined || isNonEmptyString(v), 'a non-empty string']]
      .forEach(([field, valid, expected]) => push(errors, !valid(mod[field]), `${label}.${field} must be ${expected}`));
  });
}

function validateSignalChain(profile, errors) {
  const chain = profile.signalChainBudget;
  if (!Array.isArray(chain) || chain.length === 0) { errors.push('signalChainBudget must be a non-empty array'); return; }
  chain.forEach((hop, i) => {
    const label = `signalChainBudget[${i}]`; if (!isObject(hop)) { errors.push(`${label} must be an object`); return; }
    [['hop', isNonEmptyString, 'a non-empty string'], ['maxRttMs', isPositiveNumber, 'a positive number'], ['timeoutMs', isPositiveNumber, 'a positive number']]
      .forEach(([field, valid, expected]) => push(errors, !valid(hop[field]), `${label}.${field} must be ${expected}`));
  });
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_FOUNDER_WARRANT_DAYS = 92;
function todayIsoDate(now = new Date()) {
  return new Date(now).toISOString().slice(0, 10);
}
function isValidIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
export function validateFounderWarrant(warrant, { today = todayIsoDate(), allowExpired = false } = {}) {
  if (!isObject(warrant)) return { ok: false, reason: 'founderWarrant must be an object with { decision, until }' };
  if (!isNonEmptyString(warrant.decision)) return { ok: false, reason: 'founderWarrant.decision must be a non-empty string' };
  if (!isValidIsoDate(warrant.until)) return { ok: false, reason: 'founderWarrant.until must be a valid YYYY-MM-DD date' };
  const diffDays = Math.round((Date.parse(`${warrant.until}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (diffDays > MAX_FOUNDER_WARRANT_DAYS) {
    return { ok: false, reason: `founderWarrant.until (${warrant.until}) exceeds maximum ${MAX_FOUNDER_WARRANT_DAYS} days from ${today}` };
  }
  if (diffDays < 0) {
    if (allowExpired) return { ok: true, expired: true };
    return { ok: false, expired: true, reason: `founderWarrant expired on ${warrant.until}` };
  }
  return { ok: true, expired: false };
}

function validateAllowedRoutes(profile, errors, { today = todayIsoDate(), allowExpiredWarrant = false } = {}) {
  const routes = profile.allowedRoutes;
  if (!isObject(routes)) { errors.push('allowedRoutes must be an object'); return; }
  const declared = new Set(Array.isArray(profile.dataClasses) ? profile.dataClasses : []);
  for (const dataClass of declared) {
    const entries = routes[dataClass];
    if (!hasOwn(routes, dataClass)) { errors.push(`allowedRoutes missing declared dataClass ${dataClass}`); continue; }
    if (!Array.isArray(entries) || entries.length === 0) { errors.push(`allowedRoutes.${dataClass} must be a non-empty array`); continue; }
    entries.forEach((entry, i) => {
      const label = `allowedRoutes.${dataClass}[${i}]`; if (!isObject(entry)) { errors.push(`${label} must be an object`); return; }
      [['route', isNonEmptyString, 'a non-empty string'], ['localOnly', (v) => v === undefined || typeof v === 'boolean', 'a boolean'], ['zeroRetentionAttested', (v) => v === undefined || typeof v === 'boolean', 'a boolean']]
        .forEach(([field, valid, expected]) => push(errors, !valid(entry[field]), `${label}.${field} must be ${expected}`));
      let hasValidWarrant = false;
      if (entry.founderWarrant !== undefined) {
        const w = validateFounderWarrant(entry.founderWarrant, { today, allowExpired: allowExpiredWarrant });
        if (!w.ok) errors.push(`${label}: ${w.reason}`);
        else hasValidWarrant = true;
      }
      push(
        errors,
        entry.localOnly !== true && entry.zeroRetentionAttested !== true && !hasValidWarrant,
        `${label} remote route requires zeroRetentionAttested: true or a valid founderWarrant`,
      );
    });
  }
  for (const key of Object.keys(routes)) push(errors, !declared.has(key), `allowedRoutes has undeclared dataClass ${key}`);
}

function validateCommands(profile, errors) {
  const commands = profile.commands;
  if (!isObject(commands)) { errors.push('commands must be an object'); return; }
  for (const key of COMMAND_KEYS) {
    if (!hasOwn(commands, key)) { errors.push(`commands.${key} is required`); continue; }
    const value = commands[key]; if (isNonEmptyString(value)) continue;
    if (isObject(value) && value.status === 'n/a') { push(errors, !isNonEmptyString(value.reason), `commands.${key} n/a requires a non-empty reason`); continue; }
    errors.push(`commands.${key} must be a non-empty command string or n/a with a reason`);
  }
}

function validateRatchets(profile, errors) {
  const ratchets = profile.ratchets; if (!isObject(ratchets)) { errors.push('ratchets must be an object'); return; }
  push(errors, typeof ratchets.noiseMarginPct !== 'number' || !Number.isFinite(ratchets.noiseMarginPct) || ratchets.noiseMarginPct < 0, 'ratchets.noiseMarginPct must be a non-negative number');
  push(errors, ratchets.maxFileLoc !== undefined && !isPositiveNumber(ratchets.maxFileLoc), 'ratchets.maxFileLoc must be a positive number');
  push(errors, ratchets.maxLegacyFileGrowthLoc !== undefined && (!Number.isInteger(ratchets.maxLegacyFileGrowthLoc) || ratchets.maxLegacyFileGrowthLoc < 0 || ratchets.maxLegacyFileGrowthLoc > 50), 'ratchets.maxLegacyFileGrowthLoc must be an integer between 0 and 50');
  push(errors, ratchets.baseline !== undefined && !isObject(ratchets.baseline), 'ratchets.baseline must be an object');
}

function validateForbiddenEdges(profile, errors) {
  if (profile.forbiddenEdges === undefined) return;
  if (!Array.isArray(profile.forbiddenEdges)) { errors.push('forbiddenEdges must be an array'); return; }
  profile.forbiddenEdges.forEach((edge, i) => push(errors, !Array.isArray(edge) || edge.length !== 2 || !edge.every(isNonEmptyString), `forbiddenEdges[${i}] must be a [fromModule, toModule] string pair`));
}

function validateDomainEvals(profile, errors) {
  if (profile.domainEvals === undefined) return;
  if (!Array.isArray(profile.domainEvals)) { errors.push('domainEvals must be an array'); return; }
  const seenIds = new Set();
  profile.domainEvals.forEach((entry, i) => {
    const label = `domainEvals[${i}]`;
    if (!isObject(entry)) { errors.push(`${label} must be an object`); return; }
    if (!isNonEmptyString(entry.id)) errors.push(`${label}.id must be a non-empty string`);
    else if (seenIds.has(entry.id)) errors.push(`${label}.id duplicate "${entry.id}"`);
    else seenIds.add(entry.id);

    if (!isObject(entry.switch)) {
      errors.push(`${label}.switch must be an object with { kind, name, sourceFile }`);
    } else {
      push(errors, !SWITCH_KINDS.has(entry.switch.kind), `${label}.switch.kind must be runtime-setting, env-flag, or always-on`);
      push(errors, !isNonEmptyString(entry.switch.name), `${label}.switch.name must be a non-empty string`);
      push(errors, !isSafeRelPath(entry.switch.sourceFile), `${label}.switch.sourceFile must be a safe relative path`);
    }

    if (!Array.isArray(entry.watchedPaths) || entry.watchedPaths.length === 0 || !entry.watchedPaths.every(isSafeRelPath)) {
      errors.push(`${label}.watchedPaths must be a non-empty array of safe relative paths`);
    }
    push(errors, !isSafeRelPath(entry.receiptPath), `${label}.receiptPath must be a safe relative path`);
    push(errors, entry.holdoutLogPath !== undefined && !isSafeRelPath(entry.holdoutLogPath), `${label}.holdoutLogPath must be a safe relative path`);
    push(errors, !isPositiveNumber(entry.maxReceiptAgeDays), `${label}.maxReceiptAgeDays must be a positive number`);

    if (!isObject(entry.metrics) || Object.keys(entry.metrics).length === 0) {
      errors.push(`${label}.metrics must be a non-empty object`);
    } else {
      for (const [mName, spec] of Object.entries(entry.metrics)) {
        const mLabel = `${label}.metrics.${mName}`;
        if (!isObject(spec)) { errors.push(`${mLabel} must be an object`); continue; }
        const kind = spec.kind ?? 'numeric';
        push(errors, !METRIC_KINDS.has(kind), `${mLabel}.kind must be numeric, safety-zero-miss, or blind-reader`);
        push(errors, !METRIC_OPS.has(spec.op), `${mLabel}.op must be lte or gte`);
        push(errors, !isFiniteNumber(spec.target), `${mLabel}.target must be a finite number`);
        push(errors, !isPositiveInt(spec.minItems), `${mLabel}.minItems must be a positive integer`);
        if (kind === 'safety-zero-miss') {
          push(errors, spec.op !== 'lte' || spec.target !== 0, `${mLabel} safety-zero-miss requires op: "lte" and target: 0`);
          push(errors, !isPositiveInt(spec.minPositives), `${mLabel}.minPositives must be a positive integer for safety-zero-miss`);
          push(errors, isPositiveInt(spec.minPositives) && isPositiveInt(spec.minItems) && spec.minPositives >= spec.minItems, `${mLabel}.minPositives must be less than minItems (at least 1 harmless item required)`);
        }
        if (kind === 'blind-reader') {
          push(errors, !isFiniteNumber(spec.scaleMin) || !isFiniteNumber(spec.scaleMax) || spec.scaleMin >= spec.scaleMax, `${mLabel} blind-reader requires finite scaleMin < scaleMax`);
        }
        if (spec.worstGroupTarget !== undefined) {
          push(errors, !isFiniteNumber(spec.worstGroupTarget), `${mLabel}.worstGroupTarget must be a finite number`);
          push(errors, spec.worstGroupOp !== undefined && !METRIC_OPS.has(spec.worstGroupOp), `${mLabel}.worstGroupOp must be lte or gte`);
          push(errors, !isPositiveInt(spec.minItemsPerGroup), `${mLabel}.minItemsPerGroup must be a positive integer when worstGroupTarget is set`);
        }
        if (spec.formula !== undefined) {
          push(errors, spec.formula !== 'abs-error' && spec.formula !== 'pct-error', `${mLabel}.formula must be abs-error or pct-error`);
        }
        if (spec.appliesToGroups !== undefined) {
          push(errors, !isStringArray(spec.appliesToGroups), `${mLabel}.appliesToGroups must be a non-empty array of strings`);
        }
        if (spec.appliesToKinds !== undefined) {
          push(errors, !isStringArray(spec.appliesToKinds), `${mLabel}.appliesToKinds must be a non-empty array of strings`);
        }
      }
    }
  });
}

function validateFileLayout(profile, errors) {
  if (profile.fileLayout === undefined) return;
  const fl = profile.fileLayout;
  if (!isObject(fl)) { errors.push('fileLayout must be an object'); return; }
  if (fl.allowedRootFiles !== undefined) {
    const ok = Array.isArray(fl.allowedRootFiles) && fl.allowedRootFiles.every(f => isSafeRelPath(f) && !f.includes('/') && !f.includes('\\'));
    push(errors, !ok, 'fileLayout.allowedRootFiles must be an array of root filenames without slashes');
  }
  if (fl.forbiddenDuplicateDirs !== undefined) {
    if (!Array.isArray(fl.forbiddenDuplicateDirs)) {
      errors.push('fileLayout.forbiddenDuplicateDirs must be an array');
    } else {
      fl.forbiddenDuplicateDirs.forEach((pair, i) => {
        const label = `fileLayout.forbiddenDuplicateDirs[${i}]`;
        if (!isObject(pair)) { errors.push(`${label} must be an object`); return; }
        push(errors, !isSafeRelPath(pair.forbidden), `${label}.forbidden must be a safe relative directory`);
        push(errors, !isSafeRelPath(pair.canonical), `${label}.canonical must be a safe relative directory`);
        push(errors, isSafeRelPath(pair.forbidden) && pair.forbidden === pair.canonical, `${label}.forbidden must differ from canonical`);
      });
    }
  }
}

export function validateProfile(profile, opts = {}) {
  const errors = [];
  if (!isObject(profile)) return { ok: false, errors: ['profile must be an object'] };
  for (const field of ['name', 'spinePath', 'versionScheme', 'featureFlagPrefix', 'backupJudge']) push(errors, !isNonEmptyString(profile[field]), `${field} must be a non-empty string`);
  push(errors, !RECOVERY_MODES.has(profile.recoveryMode), 'recoveryMode must be binary-rollback, backward-compat-redeploy, or forward-fix-killswitch');
  push(errors, !isStringArray(profile.dataClasses), 'dataClasses must be a non-empty array of strings');
  push(errors, !isStringArray(profile.fallbackModels), 'fallbackModels must be a non-empty array of strings');
  validateModules(profile, errors); validateSignalChain(profile, errors); validateAllowedRoutes(profile, errors, opts); validateCommands(profile, errors); validateRatchets(profile, errors); validateForbiddenEdges(profile, errors);
  validateDomainEvals(profile, errors); validateFileLayout(profile, errors);
  push(errors, profile.design !== undefined && !isObject(profile.design), 'design must be an object');
  return errors.length ? { ok: false, errors } : { ok: true, profile };
}

function readFallbackDesign(root) {
  try {
    const fallback = JSON.parse(fs.readFileSync(path.join(root, '.cd', 'profile.json'), 'utf8'));
    if (!isObject(fallback)) return {};
    return !hasOwn(fallback, 'design') ? fallback : isObject(fallback.design) ? fallback.design : {};
  } catch { return {}; }
}

function verifyPinnedManifest(root, opts, profileHash) {
  let manifest; try { manifest = JSON.parse(fs.readFileSync(path.resolve(root, opts.pinnedManifestPath), 'utf8')); }
  catch (err) { return { ok: false, errors: [`pinned manifest unavailable: ${err.message}`] }; }
  if (!isObject(manifest)) return { ok: false, errors: ['pinned manifest must be a JSON object'] };
  const repoId = opts.repoId !== undefined ? opts.repoId : path.basename(root);
  if (!isNonEmptyString(repoId)) return { ok: false, errors: ['repoId is required for pinned manifest check'] };
  if (!hasOwn(manifest, repoId)) return { ok: false, errors: [`pinned manifest missing repoId ${repoId}`] };
  const entry = manifest[repoId], pinned = isObject(entry) ? entry.hash : entry;
  if (typeof pinned !== 'string' || !/^[0-9a-f]{64}$/.test(pinned) || pinned !== profileHash) return { ok: false, hashMismatch: true, errors: ['profile hash does not match pinned manifest'] };
  return { ok: true };
}

export function loadProductProfile(repoRoot, opts = {}) {
  const root = path.resolve(repoRoot || '.'), profilePath = opts.profilePath ? path.resolve(root, opts.profilePath) : path.join(root, '.product', 'profile.json');
  let raw;
  try { raw = fs.readFileSync(profilePath, 'utf8'); } catch (err) {
    return err && err.code === 'ENOENT' ? { ok: false, missing: true, errors: ['profile not found'] } : { ok: false, errors: [`profile read failed: ${err.message}`] };
  }
  const profileHash = computeProfileHash(raw);
  if (opts.pinnedHash !== undefined && opts.pinnedHash !== profileHash) return { ok: false, hashMismatch: true, errors: ['profile hash does not match pinned hash'], profileHash };
  if (opts.pinnedManifestPath !== undefined) {
    const pinned = verifyPinnedManifest(root, opts, profileHash); if (!pinned.ok) return { ...pinned, profileHash };
  }
  let profile; try { profile = JSON.parse(raw); } catch (err) { return { ok: false, errors: [`profile is not valid JSON: ${err.message}`], profileHash }; }
  const validation = validateProfile(profile, { today: opts.today, allowExpiredWarrant: opts.allowExpiredWarrant === true });
  if (!validation.ok) return { ok: false, errors: validation.errors, profileHash };
  const design = profile.design !== undefined ? profile.design : readFallbackDesign(root);
  return { ok: true, profile, profileHash, design };
}

export function assertAllowedRoute(profile, dataClass, route, opts = {}) {
  if (!isNonEmptyString(dataClass) || !isNonEmptyString(route)) return { ok: false, reason: 'dataClass and route must be non-empty strings' };
  if (!isObject(profile) || !isObject(profile.allowedRoutes)) return { ok: false, reason: 'profile has no allowedRoutes map' };
  if (Array.isArray(profile.dataClasses) && !profile.dataClasses.includes(dataClass)) return { ok: false, reason: `dataClass ${dataClass} is not declared` };
  if (!hasOwn(profile.allowedRoutes, dataClass)) return { ok: false, reason: `dataClass ${dataClass} is not listed in allowedRoutes` };
  const entries = profile.allowedRoutes[dataClass]; if (!Array.isArray(entries)) return { ok: false, reason: `allowedRoutes.${dataClass} is not a list` };
  const matches = entries.filter(entry => isObject(entry) && entry.route === route); if (matches.length === 0) return { ok: false, reason: `route ${route} is not allowed for ${dataClass}` };
  if (!matches.some(entry => entry.localOnly === true || entry.zeroRetentionAttested === true || (entry.founderWarrant !== undefined && validateFounderWarrant(entry.founderWarrant, opts).ok))) {
    return { ok: false, reason: `route ${route} lacks local-only, zero-retention attestation, or valid founderWarrant` };
  }
  return { ok: true };
}

export function getDesignFields(profile) { return (profile && profile.design) || {}; }
