import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function isMainModule(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  const selfPath = fileURLToPath(metaUrl);
  const entryPath = resolve(argv1);
  try {
    return realpathSync(selfPath) === realpathSync(entryPath);
  } catch {
    return selfPath === entryPath;
  }
}
