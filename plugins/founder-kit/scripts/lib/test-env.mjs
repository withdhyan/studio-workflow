// Import this first in any test file that loads harness-rules.mjs: it reads FK_GUARD_CATCH_LOG once at import time,
// and spawned hook processes inherit process.env, so tests never write into the live catch ledger.
import os from 'node:os';
import path from 'node:path';
process.env.FK_GUARD_CATCH_LOG = path.join(os.tmpdir(), `fk-test-catches-${process.pid}.jsonl`);
process.env.FK_RECHECK_DIR ||= path.join(os.tmpdir(), `fk-test-rechecks-${process.pid}`);
process.env.FK_TEST_ENV = '1';
process.env.FK_TEST_FIXTURE = '1';
export const FK_TEST_TEMP_ROOT = os.tmpdir();
