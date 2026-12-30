import '../lib/test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateProfile } from '../lib/product-profile.mjs';
import { checkDomainEvals, computeTestSetHash, computeWatchedPathsHash } from '../checks/domain-eval-check.mjs';
import { checkFileLayout } from '../checks/file-layout-check.mjs';
import { brainstormSkipWarnings, planTierWarnings } from '../guards/plan-pass.mjs';
import { scanBuffer } from '../checks/public-export-scan.mjs';

const sha256 = s => createHash('sha256').update(s, 'utf8').digest('hex');

test('domain-eval-check, file-layout-check, plan-pass, and public-export-scan work standalone', () => {
  const root = mkdtempSync(join(tmpdir(), 'sw-clean-'));
  try {
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'a.mjs'), 'export const a = 1;\n');
    writeFileSync(join(root, 'src', 'sw.mjs'), 'export const sw = "demo.enabled";\n');
    const truthText = 'id,val\n1,100\n';
    writeFileSync(join(root, 'truth.csv'), truthText);

    const entry = {
      id: 'demo-eval',
      switch: { kind: 'runtime-setting', name: 'demo.enabled', sourceFile: 'src/sw.mjs' },
      watchedPaths: ['src/a.mjs'],
      receiptPath: 'receipt.json',
      maxReceiptAgeDays: 14,
      metrics: {
        err: { kind: 'numeric', formula: 'pct-error', op: 'lte', target: 20, minItems: 2, worstGroupTarget: 25, minItemsPerGroup: 1 },
      },
    };
    const items = [
      { id: 'i1', group: 'a', input: 'case1', truth: 100, answer: 110 },
      { id: 'i2', group: 'b', input: 'case2', truth: 200, answer: 220 },
    ];
    const receipt = {
      commitSha: 'a'.repeat(40),
      modelId: 'demo-model',
      promptHash: 'p1',
      testSetHash: computeTestSetHash(items),
      watchedPathsHash: computeWatchedPathsHash(root, ['src/a.mjs', 'src/sw.mjs']).hash,
      groundTruthSource: { kind: 'dataset', ref: 'truth.csv', sha256: sha256(truthText) },
      recordedAt: '2026-12-30T00:00:00Z',
      items,
    };
    writeFileSync(join(root, 'receipt.json'), JSON.stringify(receipt));

    const ok = checkDomainEvals({
      repoRoot: root,
      profile: { domainEvals: [entry] },
      tier: 'release',
      activeRoutes: { 'demo-eval': 'demo-model' },
      now: '2026-12-30T10:00:00Z',
    });
    assert.equal(ok.ok, true, ok.errors.join('; '));

    assert.equal(checkFileLayout({
      profile: { fileLayout: { allowedRootFiles: ['README.md'], forbiddenDuplicateDirs: [{ forbidden: 'plans', canonical: 'docs/plans' }] } },
      addedFiles: ['README.md', 'src/x.mjs'],
    }).ok, true);
    assert.equal(checkFileLayout({
      profile: { fileLayout: { allowedRootFiles: ['README.md'], forbiddenDuplicateDirs: [{ forbidden: 'plans', canonical: 'docs/plans' }] } },
      addedFiles: ['TEMP.md', 'plans/dup.md'],
    }).ok, false);

    assert.equal(planTierWarnings('## Tier 1\n## Tier 2\n').length, 0);
    assert.equal(brainstormSkipWarnings('product_contract_source: ce-brainstorm\n## Implementation Units\n').length, 1);

    // Scanner catches UDID, Tailscale IP, unexpanded ~/ in js, and .pyc files
    assert.ok(scanBuffer(Buffer.from('0000' + '1234-0011223344556677'), 'a.txt').some(f => f.rule === 'device-udid'));
    assert.ok(scanBuffer(Buffer.from('100.' + '64.0.1'), 'a.txt').some(f => f.rule === 'tailscale-ip'));
    assert.ok(scanBuffer(Buffer.from("const p = '" + "~" + "/ai/rechecks';"), 'a.mjs').some(f => f.rule === 'unexpanded-home-in-js'));
    assert.ok(scanBuffer(Buffer.from('abc'), 'foo.pyc').some(f => f.rule === 'compiled-pyc'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('all CLI checks run through a symlinked plugin directory and fail non-zero with output on bad input', () => {
  const fkRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const tmp = mkdtempSync(join(tmpdir(), 'sw-symlink-'));
  try {
    const linkedFk = join(tmp, 'linked-founder-kit');
    symlinkSync(fkRoot, linkedFk);

    // 1. public-export-scan catches a planted device UDID when invoked through symlink
    const plantedDir = join(tmp, 'planted');
    mkdirSync(plantedDir, { recursive: true });
    writeFileSync(join(plantedDir, 'leak.txt'), '0000' + '8120-0011223344556677\n');
    const scanRes = spawnSync(process.execPath, [join(linkedFk, 'scripts/checks/public-export-scan.mjs'), plantedDir], { encoding: 'utf8' });
    assert.notEqual(scanRes.status, 0, 'public-export-scan exited 0 silently through symlink!');
    assert.match(`${scanRes.stdout}${scanRes.stderr}`, /device-udid/);

    // 2. arch-boundary-check, red-check, and mutate all exit non-zero with output through symlink
    for (const [rel, args] of [
      ['scripts/checks/arch-boundary-check.mjs', ['--profile', '/nonexistent-profile.json']],
      ['scripts/checks/red-check.mjs', ['--bad-flag']],
      ['scripts/checks/mutate.mjs', []],
    ]) {
      const r = spawnSync(process.execPath, [join(linkedFk, rel), ...args], { encoding: 'utf8' });
      const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
      assert.notEqual(r.status, 0, `${rel} exited 0 silently through symlink!`);
      assert.ok(out.length > 0, `${rel} produced no output through symlink!`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
