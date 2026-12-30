// Razor-thin file-layout check.
// Inspects ONLY newly added files (`--diff-filter=A`) against two invariants:
//   1. No new loose files at repo root outside `fileLayout.allowedRootFiles`
//   2. No new files inside `fileLayout.forbiddenDuplicateDirs`
// Existing root clutter is grandfathered so active work never breaks.

export function checkFileLayout({ profile, addedFiles = [] } = {}) {
  const fl = profile?.fileLayout;
  if (!fl || typeof fl !== 'object' || !Array.isArray(addedFiles) || addedFiles.length === 0) {
    return { ok: true, violations: [] };
  }
  const allowedRoot = Array.isArray(fl.allowedRootFiles) ? new Set(fl.allowedRootFiles) : null;
  const dupDirs = Array.isArray(fl.forbiddenDuplicateDirs) ? fl.forbiddenDuplicateDirs : [];
  const violations = [];

  for (const raw of addedFiles) {
    const file = String(raw || '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (!file) continue;

    if (allowedRoot && !file.includes('/') && !allowedRoot.has(file)) {
      violations.push({
        kind: 'root-file',
        file,
        message: `new loose root file "${file}" is not in fileLayout.allowedRootFiles`,
      });
    }

    for (const pair of dupDirs) {
      const forbidden = String(pair?.forbidden || '').replace(/\\/g, '/').replace(/\/+$/, '');
      const canonical = String(pair?.canonical || '').replace(/\\/g, '/').replace(/\/+$/, '');
      if (!forbidden || !canonical) continue;
      if (file === forbidden || file.startsWith(`${forbidden}/`)) {
        violations.push({
          kind: 'duplicate-dir',
          file,
          forbidden,
          canonical,
          message: `new file "${file}" placed under duplicate dir "${forbidden}/" (use canonical "${canonical}/")`,
        });
      }
    }
  }

  return { ok: violations.length === 0, violations };
}
