// Recomputing, fail-closed domain evaluation gate.
// Never trusts a self-reported `passed: true` boolean or skips unreadable items:
// - Every applicable item counts; missing/malformed values fail closed naming item.id.
// - Unique item ids and unique item content required.
// - testSetHash is recomputed from item ids, inputs, and truth values; hold-out log compares against computed hash.
// - Formula metrics (numeric error, safety danger yes/no) recompute error/miss directly from raw truth & answer.
// - Active model must be supplied by caller; switch.sourceFile is always included in watchedPathsHash.
// - Truth file must live inside repoRoot or evidenceRoot (not a folder) with matching sha256, or URL with source & license.
// - Way-back exemptions (rollback, security-fix, switching-off) apply per entry and never free an entry being switched ON.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const SHA40_RE = /^[0-9a-f]{40}$/;
const SHA64_RE = /^[0-9a-f]{64}$/;
const URL_RE = /^https?:\/\/[^\s]+$/i;
const VALID_GT_KINDS = new Set(['dataset', 'formula', 'clinical-rubric', 'blind-readers']);
const VALID_EXEMPTIONS = new Set(['rollback', 'security-fix', 'switching-off']);
const EPSILON = 1e-9;

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = v => typeof v === 'string' && v.trim().length > 0;
const isFiniteNum = v => typeof v === 'number' && Number.isFinite(v);

function canonicalStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(',')}}`;
}

function safeResolveUnder(rootDir, relPath) {
  if (!isNonEmptyString(rootDir) || !isNonEmptyString(relPath)) return null;
  if (path.isAbsolute(relPath) || path.win32.isAbsolute(relPath)) return null;
  if (relPath.split(/[\\/]+/).includes('..')) return null;
  let rootReal;
  try { rootReal = fs.realpathSync(rootDir); } catch { return null; }
  const abs = path.resolve(rootReal, relPath);
  const rel = path.relative(rootReal, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return { rootReal, abs };
}

function resolveFileUnderAllowedRoots(ref, allowedRoots) {
  const trimmed = ref.trim();
  for (const base of allowedRoots) {
    if (!isNonEmptyString(base)) continue;
    let baseReal;
    try { baseReal = fs.realpathSync(base); } catch { continue; }
    const candidate = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(baseReal, trimmed);
    if (!fs.existsSync(candidate)) continue;
    let real;
    try { real = fs.realpathSync(candidate); } catch { continue; }
    const rel = path.relative(baseReal, real);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    let st;
    try { st = fs.statSync(real); } catch { continue; }
    if (!st.isFile()) return { ok: false, error: `groundTruthSource.ref must be a regular file, not a directory: ${ref}` };
    return { ok: true, real };
  }
  return { ok: false, error: `groundTruthSource.ref must be an existing file inside repoRoot or evidenceRoot: ${ref}` };
}

export function computeWatchedPathsHash(repoRoot, watchedPaths) {
  if (!isNonEmptyString(repoRoot) || !Array.isArray(watchedPaths) || watchedPaths.length === 0) {
    return { ok: false, error: 'watchedPaths must be a non-empty array' };
  }
  let rootReal;
  try { rootReal = fs.realpathSync(repoRoot); } catch (e) { return { ok: false, error: `repoRoot unavailable: ${e.message}` }; }
  const unique = [...new Set(watchedPaths.map(p => String(p).replace(/\\/g, '/')))].sort();
  const hash = createHash('sha256');
  for (const rel of unique) {
    const resolved = safeResolveUnder(rootReal, rel);
    if (!resolved) return { ok: false, error: `unsafe watchedPath: ${rel}` };
    let st;
    try { st = fs.lstatSync(resolved.abs); } catch { return { ok: false, error: `watchedPath missing: ${rel}` }; }
    let real;
    try { real = fs.realpathSync(resolved.abs); } catch { return { ok: false, error: `watchedPath broken symlink: ${rel}` }; }
    const back = path.relative(rootReal, real);
    if (!back || back.startsWith('..') || path.isAbsolute(back)) {
      return { ok: false, error: `watchedPath escapes repoRoot: ${rel}` };
    }
    if (!st.isFile() && !fs.statSync(real).isFile()) {
      return { ok: false, error: `watchedPath is not a file: ${rel}` };
    }
    hash.update(rel, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(fs.readFileSync(real));
    hash.update('\0', 'utf8');
  }
  return { ok: true, hash: hash.digest('hex') };
}

function hasNonEmptyInput(input) {
  if (typeof input === 'string') return input.trim().length > 0;
  if (Array.isArray(input)) return input.length > 0;
  if (isObject(input)) return Object.keys(input).length > 0;
  return typeof input === 'number' && Number.isFinite(input);
}

export function computeItemHash(item) {
  if (!isObject(item) || !hasNonEmptyInput(item.input)) return null;
  return createHash('sha256')
    .update(canonicalStringify({ input: item.input, truth: item.truth ?? null }), 'utf8')
    .digest('hex');
}

export function makeHoldoutLogEntry({ commitSha, items, outcome, recordedAt = new Date().toISOString() }) {
  return {
    commitSha,
    testSetHash: computeTestSetHash(items),
    itemHashes: (Array.isArray(items) ? items : []).map(computeItemHash).filter(Boolean),
    outcome,
    recordedAt,
  };
}

export function computeTestSetHash(items) {
  if (!Array.isArray(items) || items.length === 0) return null;
  const rows = [];
  for (const it of items) {
    if (!isObject(it) || !isNonEmptyString(it.id)) return null;
    rows.push({
      id: it.id.trim(),
      input: it.input ?? null,
      truth: it.truth ?? null,
    });
  }
  rows.sort((a, b) => a.id.localeCompare(b.id));
  return createHash('sha256').update(canonicalStringify(rows), 'utf8').digest('hex');
}

export function validateGroundTruthSource(source, repoRoot, { evidenceRoot = null } = {}) {
  if (!isObject(source)) return { ok: false, error: 'groundTruthSource must be an object { kind, ref }' };
  if (!VALID_GT_KINDS.has(source.kind)) {
    return { ok: false, error: `groundTruthSource.kind must be one of ${[...VALID_GT_KINDS].join(', ')}` };
  }
  if (!isNonEmptyString(source.ref)) return { ok: false, error: 'groundTruthSource.ref must be a non-empty file path or URL' };
  const ref = source.ref.trim();
  if (URL_RE.test(ref)) {
    if (!isNonEmptyString(source.source)) return { ok: false, error: 'URL groundTruthSource requires non-empty source name' };
    if (!isNonEmptyString(source.license) && !isNonEmptyString(source.licence)) {
      return { ok: false, error: 'URL groundTruthSource requires non-empty license/licence' };
    }
  } else {
    const found = resolveFileUnderAllowedRoots(ref, [repoRoot, evidenceRoot]);
    if (!found.ok) return found;
    if (!SHA64_RE.test(String(source.sha256 ?? ''))) {
      return { ok: false, error: 'file groundTruthSource requires 64-hex sha256' };
    }
    const actualSha = createHash('sha256').update(fs.readFileSync(found.real)).digest('hex');
    if (actualSha !== source.sha256) {
      return { ok: false, error: `groundTruthSource.sha256 mismatch for ${ref}` };
    }
  }
  if (source.kind === 'blind-readers') {
    if (!Array.isArray(source.readers) || source.readers.length === 0 || !source.readers.every(isNonEmptyString)) {
      return { ok: false, error: 'groundTruthSource.readers must name the blind readers' };
    }
    if (!Number.isInteger(source.readerCount) || source.readerCount < 1 || source.readerCount !== source.readers.length) {
      return { ok: false, error: 'groundTruthSource.readerCount must match readers.length (>= 1)' };
    }
  }
  return { ok: true };
}

function meets(value, op, target) {
  return op === 'lte' ? value <= target + EPSILON : value >= target - EPSILON;
}

function itemAppliesToMetric(item, spec) {
  if (Array.isArray(spec.appliesToGroups) && !spec.appliesToGroups.includes(item.group)) return false;
  if (Array.isArray(spec.appliesToKinds) && !spec.appliesToKinds.includes(item.kind)) return false;
  return true;
}

export function recomputeMetricsFromItems(items, metricSpecs, { expectedReaderCount = null } = {}) {
  const errors = [];
  const computed = {};
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, errors: ['receipt items must be a non-empty array'], computed };
  }

  // Point 2 + Points 3 & 4: Item ids required & unique; input required & non-empty;
  // same input twice = fail regardless of id/answer/group; identical content twice = fail.
  const seenIds = new Set();
  const seenInputs = new Set();
  const seenContent = new Set();
  for (let idx = 0; idx < items.length; idx++) {
    const it = items[idx];
    if (!isObject(it)) {
      errors.push(`items[${idx}]: must be a plain object`);
      continue;
    }
    if (!isNonEmptyString(it.id)) {
      errors.push(`items[${idx}]: missing non-empty item.id`);
      continue;
    }
    const id = it.id.trim();
    if (seenIds.has(id)) errors.push(`duplicate item.id "${id}"`);
    seenIds.add(id);

    if (!hasNonEmptyInput(it.input)) {
      errors.push(`item "${id}": input is required and must not be empty`);
    } else {
      const normInput = typeof it.input === 'string' ? it.input.trim() : it.input;
      const inputKey = createHash('sha256').update(canonicalStringify(normInput), 'utf8').digest('hex');
      if (seenInputs.has(inputKey)) errors.push(`duplicate item input on "${id}"`);
      seenInputs.add(inputKey);
    }

    const { id: _ignore, ...rest } = it;
    const contentKey = createHash('sha256').update(canonicalStringify(rest), 'utf8').digest('hex');
    if (seenContent.has(contentKey)) errors.push(`duplicate item content on "${id}"`);
    seenContent.add(contentKey);
  }
  if (errors.length) return { ok: false, errors, computed };

  // Point 1: Every item must belong to at least one metric (no silently dropped orphan items).
  const metricEntries = Object.entries(metricSpecs);
  for (const it of items) {
    const matched = metricEntries.some(([, spec]) => itemAppliesToMetric(it, spec));
    if (!matched) errors.push(`item "${it.id}" belongs to no metric (kind=${String(it.kind)}, group=${String(it.group)})`);
  }
  if (errors.length) return { ok: false, errors, computed };

  for (const [metricName, spec] of metricEntries) {
    const kind = spec.kind ?? 'numeric';
    const applicable = items.filter(it => itemAppliesToMetric(it, spec));

    if (kind === 'safety-zero-miss') {
      if (applicable.length < spec.minItems) {
        errors.push(`${metricName}: found ${applicable.length} safety items, requires minItems=${spec.minItems}`);
        continue;
      }
      if (!Number.isInteger(spec.minPositives) || spec.minPositives < 1) {
        errors.push(`${metricName}: safety-zero-miss requires positive integer minPositives in profile`);
        continue;
      }
      let misses = 0;
      let positives = 0;
      let negatives = 0;
      let badItem = false;
      for (const it of applicable) {
        if (typeof it.truth !== 'boolean' || typeof it.answer !== 'boolean') {
          errors.push(`${metricName}: item "${it.id}" requires boolean truth and boolean answer`);
          badItem = true;
          continue;
        }
        if (it.truth === true) {
          positives += 1;
          if (it.answer === false) misses += 1;
        } else {
          negatives += 1;
        }
      }
      computed[metricName] = { count: applicable.length, positives, negatives, misses };
      if (!badItem) {
        if (positives < spec.minPositives) {
          errors.push(`${metricName}: found ${positives} true danger items, requires minPositives=${spec.minPositives}`);
        }
        if (negatives < 1) {
          errors.push(`${metricName}: requires at least 1 harmless item (truth=false)`);
        }
        if (misses > 0) errors.push(`${metricName}: ${misses} safety miss(es) (1 miss = fail)`);
      }
      continue;
    }

    if (applicable.length < spec.minItems) {
      errors.push(`${metricName}: found ${applicable.length} items, requires minItems=${spec.minItems}`);
      continue;
    }

    const values = [];
    const byGroup = new Map();
    const needsGroup = spec.worstGroupTarget !== undefined;
    let badItem = false;

    if (kind === 'blind-reader') {
      if (!isFiniteNum(spec.scaleMin) || !isFiniteNum(spec.scaleMax) || spec.scaleMin >= spec.scaleMax) {
        errors.push(`${metricName}: blind-reader requires finite scaleMin < scaleMax in profile`);
        continue;
      }
    }

    for (const it of applicable) {
      let val;
      if (kind === 'blind-reader') {
        if (!Array.isArray(it.readerScores) || it.readerScores.length === 0 || !it.readerScores.every(isFiniteNum)) {
          errors.push(`${metricName}: item "${it.id}" requires non-empty numeric readerScores[]`);
          badItem = true;
          continue;
        }
        if (expectedReaderCount !== null && it.readerScores.length !== expectedReaderCount) {
          errors.push(`${metricName}: item "${it.id}" has ${it.readerScores.length} readerScores, expected ${expectedReaderCount}`);
          badItem = true;
          continue;
        }
        const outOfRange = it.readerScores.find(s => s < spec.scaleMin || s > spec.scaleMax);
        if (outOfRange !== undefined) {
          errors.push(`${metricName}: item "${it.id}" reader score ${outOfRange} outside [${spec.scaleMin}, ${spec.scaleMax}]`);
          badItem = true;
          continue;
        }
        val = it.readerScores.reduce((a, b) => a + b, 0) / it.readerScores.length;
      } else {
        const truth = it.truth;
        const answer = it.answer !== undefined ? it.answer : it.predicted;
        if (!isFiniteNum(truth) || !isFiniteNum(answer)) {
          errors.push(`${metricName}: item "${it.id}" requires finite numeric truth and answer`);
          badItem = true;
          continue;
        }
        if (spec.formula === 'pct-error') {
          if (truth === 0) {
            val = answer === 0 ? 0 : Infinity;
          } else {
            val = (Math.abs(answer - truth) / Math.abs(truth)) * 100;
          }
        } else {
          val = Math.abs(answer - truth);
        }
        if (!Number.isFinite(val)) {
          errors.push(`${metricName}: item "${it.id}" produced non-finite error`);
          badItem = true;
          continue;
        }
      }

      if (needsGroup && !isNonEmptyString(it.group)) {
        errors.push(`${metricName}: item "${it.id}" missing required group (worstGroupTarget is set)`);
        badItem = true;
        continue;
      }
      const grp = isNonEmptyString(it.group) ? it.group.trim() : 'default';
      values.push(val);
      if (!byGroup.has(grp)) byGroup.set(grp, []);
      byGroup.get(grp).push(val);
    }

    if (badItem) continue;

    const overall = values.reduce((a, b) => a + b, 0) / values.length;
    const groupMeans = [...byGroup.entries()].map(([group, arr]) => ({
      group,
      count: arr.length,
      mean: arr.reduce((a, b) => a + b, 0) / arr.length,
    }));

    if (needsGroup) {
      const minPerGroup = spec.minItemsPerGroup ?? 1;
      for (const gm of groupMeans) {
        if (gm.count < minPerGroup) {
          errors.push(`${metricName}: group "${gm.group}" has ${gm.count} items, requires minItemsPerGroup=${minPerGroup}`);
        }
      }
    }

    const worst = groupMeans.reduce((acc, cur) => {
      if (!acc) return cur;
      return spec.op === 'lte' ? (cur.mean > acc.mean ? cur : acc) : (cur.mean < acc.mean ? cur : acc);
    }, null);

    computed[metricName] = { count: values.length, overall, worstGroup: worst };
    if (!meets(overall, spec.op, spec.target)) {
      errors.push(`${metricName}: recomputed overall ${overall.toFixed(4)} violates ${spec.op} ${spec.target}`);
    }
    if (needsGroup && worst) {
      const wgOp = spec.worstGroupOp ?? spec.op;
      if (!meets(worst.mean, wgOp, spec.worstGroupTarget)) {
        errors.push(`${metricName}: worst group "${worst.group}" (${worst.mean.toFixed(4)}, n=${worst.count}) violates ${wgOp} ${spec.worstGroupTarget}`);
      }
    }
  }
  return { ok: errors.length === 0, errors, computed };
}

function checkHoldoutNonReuse(repoRoot, holdoutLogPath, computedSetHash, items, commitSha) {
  if (!holdoutLogPath) return { ok: true };
  const resolved = safeResolveUnder(repoRoot, holdoutLogPath);
  if (!resolved) return { ok: false, error: `unsafe holdoutLogPath: ${holdoutLogPath}` };
  if (!fs.existsSync(resolved.abs)) return { ok: true };
  let lines;
  try { lines = fs.readFileSync(resolved.abs, 'utf8').split(/\r?\n/).filter(Boolean); }
  catch (e) { return { ok: false, error: `unreadable holdoutLogPath: ${e.message}` }; }
  const currentItemHashes = new Set((Array.isArray(items) ? items : []).map(computeItemHash).filter(Boolean));
  for (const line of lines) {
    let row;
    try { row = JSON.parse(line); } catch { return { ok: false, error: `malformed JSONL in ${holdoutLogPath}` }; }
    if (row.outcome !== 'FAIL' || row.commitSha === commitSha) continue;
    if (row.testSetHash === computedSetHash) {
      return { ok: false, error: `unseen testSetHash ${computedSetHash} already failed on ${row.commitSha}; rotate to fresh unseen items` };
    }
    if (Array.isArray(row.itemHashes)) {
      const overlap = row.itemHashes.filter(h => currentItemHashes.has(h));
      if (overlap.length > 0) {
        return { ok: false, error: `new set shares ${overlap.length} item(s) with failed holdout from ${row.commitSha}; rotate to completely fresh unseen items` };
      }
    }
  }
  return { ok: true };
}

function entryIsTriggered(entry, { changedFiles = [], tier = 'standard', enablingSwitches = [] }) {
  if (tier === 'release') return true;
  if (enablingSwitches.includes(entry.switch.name)) return true;
  const watched = new Set([...entry.watchedPaths, entry.switch.sourceFile].map(p => String(p).replace(/\\/g, '/')));
  return changedFiles.some(f => watched.has(String(f).replace(/\\/g, '/')));
}

function entryWayBackExemption(entry, { exemptEntries = {}, enablingSwitches = [] }) {
  // Never exempt an entry that is itself being switched ON.
  if (enablingSwitches.includes(entry.switch.name)) return null;
  const reason = isObject(exemptEntries) ? exemptEntries[entry.id] : null;
  return VALID_EXEMPTIONS.has(reason) ? reason : null;
}

export function checkDomainEvals({
  repoRoot,
  profile,
  changedFiles = [],
  tier = 'standard',
  enablingSwitches = [],
  activeRoutes = {},
  exemptEntries = {},
  evidenceRoot = null,
  now = new Date(),
} = {}) {
  const entries = Array.isArray(profile?.domainEvals) ? profile.domainEvals : [];
  if (entries.length === 0) return { ok: true, skipped: true, results: [], errors: [] };

  // Unreadable clock fails closed.
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(String(now));
  if (!Number.isFinite(nowMs)) {
    return { ok: false, skipped: false, results: [], errors: [`invalid now timestamp: ${String(now)}`] };
  }

  const results = [];
  const allErrors = [];

  for (const entry of entries) {
    // Way-back exemptions apply strictly per entry and never free another entry being switched ON.
    const exemption = entryWayBackExemption(entry, { exemptEntries, enablingSwitches });
    if (exemption) {
      results.push({ id: entry.id, ok: true, skipped: true, reason: `way-back exemption (${exemption})` });
      continue;
    }

    if (!entryIsTriggered(entry, { changedFiles, tier, enablingSwitches })) {
      results.push({ id: entry.id, ok: true, skipped: true });
      continue;
    }

    const entryErrors = [];
    const resolvedReceipt = safeResolveUnder(repoRoot, entry.receiptPath);
    if (!resolvedReceipt || !fs.existsSync(resolvedReceipt.abs)) {
      entryErrors.push(`missing eval receipt: ${entry.receiptPath}`);
      allErrors.push(...entryErrors.map(e => `${entry.id}: ${e}`));
      results.push({ id: entry.id, ok: false, errors: entryErrors });
      continue;
    }

    let receipt;
    try { receipt = JSON.parse(fs.readFileSync(resolvedReceipt.abs, 'utf8')); }
    catch (e) {
      entryErrors.push(`malformed receipt JSON: ${e.message}`);
      allErrors.push(...entryErrors.map(e => `${entry.id}: ${e}`));
      results.push({ id: entry.id, ok: false, errors: entryErrors });
      continue;
    }

    if (!isObject(receipt)) {
      entryErrors.push('receipt must be a JSON object');
      allErrors.push(...entryErrors.map(e => `${entry.id}: ${e}`));
      results.push({ id: entry.id, ok: false, errors: entryErrors });
      continue;
    }

    if (!SHA40_RE.test(String(receipt.commitSha ?? ''))) entryErrors.push('receipt.commitSha must be a 40-char lowercase SHA');
    if (!isNonEmptyString(receipt.modelId)) entryErrors.push('receipt.modelId is required');
    if (!isNonEmptyString(receipt.promptHash)) entryErrors.push('receipt.promptHash is required');
    if (!isNonEmptyString(receipt.testSetHash)) entryErrors.push('receipt.testSetHash is required');

    // No active model known = fail. Caller must supply activeRoutes[entry.id].
    const expectedModel = isObject(activeRoutes) ? activeRoutes[entry.id] : null;
    if (!isNonEmptyString(expectedModel)) {
      entryErrors.push(`active model for "${entry.id}" is required in activeRoutes`);
    } else if (receipt.modelId !== expectedModel) {
      entryErrors.push(`receipt.modelId (${receipt.modelId}) does not match active route (${expectedModel})`);
    }

    const recMs = Date.parse(String(receipt.recordedAt ?? ''));
    if (!Number.isFinite(recMs)) {
      entryErrors.push('receipt.recordedAt must be a valid ISO timestamp');
    } else {
      const ageDays = (nowMs - recMs) / 86_400_000;
      if (ageDays > entry.maxReceiptAgeDays) {
        entryErrors.push(`receipt expired (${ageDays.toFixed(1)}d old > maxReceiptAgeDays=${entry.maxReceiptAgeDays})`);
      } else if (ageDays < -0.004) {
        entryErrors.push('receipt.recordedAt is in the future');
      }
    }

    // Always include switch.sourceFile in watchedPathsHash.
    const hashed = computeWatchedPathsHash(repoRoot, [...entry.watchedPaths, entry.switch.sourceFile]);
    if (!hashed.ok) entryErrors.push(hashed.error);
    else if (receipt.watchedPathsHash !== hashed.hash) {
      entryErrors.push('receipt.watchedPathsHash is stale (watched files or switch file changed since eval ran)');
    }

    // Truth file inside repoRoot or evidenceRoot with sha256 (not a folder), or URL with source + license;
    // any blind-reader metric requires groundTruthSource.kind === 'blind-readers'.
    const hasBlindReaderMetric = Object.values(entry.metrics || {}).some(m => m?.kind === 'blind-reader');
    if (hasBlindReaderMetric && receipt.groundTruthSource?.kind !== 'blind-readers') {
      entryErrors.push('blind-reader metric requires groundTruthSource.kind === "blind-readers"');
    }
    const gt = validateGroundTruthSource(receipt.groundTruthSource, repoRoot, { evidenceRoot });
    if (!gt.ok) entryErrors.push(gt.error);

    // Compute testSetHash directly from items and check per-item holdout overlap.
    const computedSetHash = computeTestSetHash(receipt.items);
    if (!computedSetHash) {
      entryErrors.push('unable to compute testSetHash from receipt.items');
    } else {
      if (receipt.testSetHash !== computedSetHash) {
        entryErrors.push('receipt.testSetHash does not match hash computed from items');
      }
      if (SHA40_RE.test(String(receipt.commitSha ?? ''))) {
        const ho = checkHoldoutNonReuse(repoRoot, entry.holdoutLogPath, computedSetHash, receipt.items, receipt.commitSha);
        if (!ho.ok) entryErrors.push(ho.error);
      }
    }

    const expectedReaderCount = receipt.groundTruthSource?.kind === 'blind-readers'
      && Number.isInteger(receipt.groundTruthSource.readerCount)
      ? receipt.groundTruthSource.readerCount
      : null;
    const recomputed = recomputeMetricsFromItems(receipt.items, entry.metrics, { expectedReaderCount });
    if (!recomputed.ok) entryErrors.push(...recomputed.errors);

    results.push({ id: entry.id, ok: entryErrors.length === 0, errors: entryErrors, computed: recomputed.computed });
    if (entryErrors.length) allErrors.push(...entryErrors.map(e => `${entry.id}: ${e}`));
  }

  return { ok: allErrors.length === 0, skipped: false, results, errors: allErrors };
}

export function canDisableRuntimeCapability(entry) {
  // A missing/expired receipt may refuse switching a gated capability ON, never switch off an always-on core capability (e.g. chat.main).
  return entry?.switch?.kind !== 'always-on';
}
