#!/usr/bin/env node
// Red-check: does the test fail without the change and pass with it?
//   node red-check.mjs --repo <worktree> --base <sha> --files a,b --test "<cmd>" [--out <dir>] [--timeout s] [--force]
//   node red-check.mjs --repo <worktree> --recover [--force]
// Puts each named file in its base state, runs the test, restores, runs the test on the change, and
// writes <out>/<head sha>.json (default out: $FK_RECHECK_DIR/redchecks). Verdict: red-green (exit 0),
// not-red or not-green (exit 1), error (exit 4: the base run timed out, could not start, was killed, or
// exited 124/126/127/137/143, so it proves nothing).
// Exit 2: refused (bad input; a named file that is dirty, untracked, ignored, not byte-exact as tracked, inside
// .git or a submodule, or a symlink; a backup from an earlier run still there; a record already exists).
// Exit 3: a file could not be restored, or was changed by someone else since the swap and was left alone;
// the originals are in the backup dir. No stash, no checkout.
// Before the first swap every named file is copied (bytes + mode) into <git dir>/red-check-backup with a manifest
// that holds the sha256 of the original and of the base content written. The directory is also the lock.
// Restore (and --recover) writes a file back only when it still holds the base content or is already the
// original; anything else is left untouched and reported (--recover --force overrides).
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, lstatSync, chmodSync, realpathSync, renameSync } from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants as osConstants, homedir } from "node:os";
import { resolve, join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const a = process.argv.slice(2);
const opt = (k, d = null) => (a.indexOf(k) >= 0 ? a[a.indexOf(k) + 1] : d);
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const MAX_TIMEOUT_S = 6 * 3600;
const RING = 64 * 1024;
const BROKEN_EXITS = [124, 126, 127, 137, 143];
const SIGNALS = ["SIGHUP", "SIGINT", "SIGQUIT", "SIGTERM", "SIGUSR1", "SIGUSR2", "SIGALRM", "SIGABRT", "SIGXCPU", "SIGXFSZ", "SIGVTALRM", "SIGPROF", "SIGPIPE"];
const USAGE = 'usage: --repo <worktree> --base <sha> --files a,b --test "<cmd>" [--out <dir>] [--timeout s] [--force] | --repo <worktree> --recover [--force]';

let backupDir = null, locked = false, armed = false, manifest = null, child = null, finishing = false, topDir = null;

// Where a named file is right now: absent, a regular file (with its hash and mode), or something else.
// The parent directory is re-resolved every time so a symlink swapped in mid-run is never written through.
const stateOf = (rel) => {
  const abs = join(topDir, rel);
  const parent = dirname(abs);
  if (existsSync(parent) && realpathSync(parent) !== join(topDir, dirname(rel) === "." ? "" : dirname(rel))) throw new Error("parent directory is no longer inside the repo");
  let st;
  try { st = lstatSync(abs); } catch { return { kind: "absent" }; }
  if (!st.isFile()) return { kind: "other" };
  return { kind: "file", hash: sha256(readFileSync(abs)), mode: st.mode & 0o7777 };
};
// Write via a temp file in the same directory and rename: the target is never half-written.
const put = (rel, bytes, mode) => {
  const abs = join(topDir, rel), tmp = abs + ".rc-tmp";
  mkdirSync(dirname(abs), { recursive: true });
  if (realpathSync(dirname(abs)) !== join(topDir, dirname(rel) === "." ? "" : dirname(rel))) throw new Error("parent directory is no longer inside the repo");
  try { rmSync(abs, { recursive: true, force: true }); writeFileSync(tmp, bytes); chmodSync(tmp, mode); renameSync(tmp, abs); } catch (e) { rmSync(tmp, { force: true }); throw e; }
};
const take = (rel) => { stateOf(rel); rmSync(join(topDir, rel), { recursive: true, force: true }); };

const restoreAll = (m, dir, force) => {
  const problems = [];
  for (const e of m.entries) {
    try {
      const cur = stateOf(e.rel);
      const isOrig = e.existed ? cur.kind === "file" && cur.hash === e.sha256 && cur.mode === e.mode : cur.kind === "absent";
      const isBase = e.baseSha256 ? cur.kind === "file" && cur.hash === e.baseSha256 : cur.kind === "absent";
      if (isOrig) continue;
      if (!isBase && !force) { problems.push(`${e.rel}: changed since the swap, left untouched (restore skipped)`); continue; }
      if (e.existed) {
        put(e.rel, readFileSync(join(dir, e.id)), e.mode);
        const after = stateOf(e.rel);
        if (after.kind !== "file" || after.hash !== e.sha256 || after.mode !== e.mode) throw new Error("verify mismatch");
      } else { take(e.rel); if (stateOf(e.rel).kind !== "absent") throw new Error("still present"); }
    } catch (err) { problems.push(`${e.rel}: ${err.message}`); }
  }
  return problems;
};
const failMsg = (problems) => `red-check: RESTORE INCOMPLETE, originals are in ${backupDir}\n  ${problems.join("\n  ")}\n  run: node ${SELF} --repo ${manifest.repo} --recover   (it will not touch files you changed since; --force overrides)`;
// Restore from the backup; delete the backup only when every file is accounted for. Returns the exit code (0 = fine).
const restoreAndRelease = (force = false) => {
  if (!locked) return 0;
  if (armed) {
    const problems = restoreAll(manifest, backupDir, force);
    if (problems.length) { console.error(failMsg(problems)); return 3; }
  }
  rmSync(backupDir, { recursive: true, force: true });
  locked = false; armed = false;
  return 0;
};
const killChild = () => { if (child?.pid) { try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } } };
const die = (msg, code = 2) => { console.error("red-check: " + msg); if (locked && !armed) { rmSync(backupDir, { recursive: true, force: true }); locked = false; } process.exit(code); };

for (const sig of SIGNALS) {
  process.on(sig, () => { if (finishing) return; finishing = true; killChild(); process.exit(restoreAndRelease() || 128 + osConstants.signals[sig]); });
}
const crash = (e) => { if (finishing) return; finishing = true; killChild(); console.error("red-check: internal error: " + (e?.stack || e)); process.exit(restoreAndRelease() || 4); };
process.on("uncaughtException", crash);
process.on("unhandledRejection", crash);

const repoArg = opt("--repo");
if (!repoArg) die(USAGE);
let given, gitDir;
const gitIn = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 29, stdio: ["ignore", "pipe", "pipe"] });
try {
  given = realpathSync(resolve(repoArg));
  topDir = realpathSync(gitIn(given, "rev-parse", "--show-toplevel").trim());
  gitDir = gitIn(given, "rev-parse", "--absolute-git-dir").trim();
} catch (e) { die("not a git repo: " + String(e.stderr || e.message).trim()); }
const top = topDir;
const git = (...args) => gitIn(top, ...args);
backupDir = join(gitDir, "red-check-backup");
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const force = a.includes("--force");

if (a.includes("--recover")) {
  if (!existsSync(backupDir)) { console.log("red-check: nothing to recover"); process.exit(0); }
  const mpath = join(backupDir, "manifest.json");
  if (!existsSync(mpath)) { rmSync(backupDir, { recursive: true, force: true }); console.log("red-check: removed an empty lock"); process.exit(0); }
  let m;
  try { m = JSON.parse(readFileSync(mpath, "utf8")); if (!Array.isArray(m.entries) || !m.repo) throw new Error("incomplete"); } catch (e) {
    die(`the backup manifest is unreadable (${e.message}). Look in ${backupDir}: files named 0, 1, ... are the originals in --files order. Copy them back by hand, then delete that directory.`, 3);
  }
  if (!force && alive(m.pid)) die(`a red-check run may still be active (pid ${m.pid}). If that pid is not a red-check run, repeat with --force (inspect ${backupDir} first).`);
  manifest = m; locked = true; armed = true;
  const code = restoreAndRelease(force);
  if (!code) console.log(`red-check: restored ${m.entries.length} file(s)`);
  process.exit(code);
}

const base = opt("--base"), test = opt("--test");
const rawFiles = (opt("--files") || "").split(",").map((s) => s.trim()).filter(Boolean);
const out = resolve(opt("--out", join(process.env.FK_RECHECK_DIR || join(homedir(), "ai", "claude-rechecks"), "redchecks")));
const timeoutS = Math.min(Number(opt("--timeout", 600)), MAX_TIMEOUT_S);
if (!base || !test || !rawFiles.length) die(USAGE);
if (!(timeoutS > 0)) die("--timeout must be a positive number of seconds");

// Path identity: plain repo-root-relative paths; no `..`, no .git in any case, no symlink on the way.
const files = [];
for (const f of rawFiles) {
  const abs = resolve(given, f);
  const rel = relative(top, abs).split(sep).join("/");
  const parts = rel.split("/");
  if (!rel || rel === ".." || rel.startsWith("../")) die(`file outside the repo: ${f}`);
  if (parts.some((p) => p.toLowerCase() === ".git")) die(`file inside .git: ${f}`);
  let p = top;
  for (let i = 0; i < parts.length; i++) {
    p = join(p, parts[i]);
    let st = null;
    try { st = lstatSync(p); } catch { /* not there */ }
    if (!st) break;
    if (st.isSymbolicLink()) die(`symlink in path (refused): ${rel}`);
    if (i < parts.length - 1 ? !st.isDirectory() : !st.isFile()) die(`not a regular file: ${rel}`);
  }
  if (files.includes(rel)) die(`file named twice: ${rel}`);
  files.push(rel);
}

// The backup dir is also the lock: take it before looking at the files.
try { mkdirSync(backupDir); locked = true; } catch (e) {
  if (e.code !== "EEXIST") die("cannot create backup dir: " + e.message);
  let who = "";
  try { const m = JSON.parse(readFileSync(join(backupDir, "manifest.json"), "utf8")); who = alive(m.pid) ? ` (a run is active, pid ${m.pid})` : " (stale, from a run that died)"; } catch { who = " (manifest unreadable)"; }
  die(`refusing: a backup from another run exists at ${backupDir}${who}. To restore the named files: node ${SELF} --repo ${top} --recover   (it will not touch files you changed since)`);
}

let head, baseSha;
try {
  head = git("rev-parse", "HEAD").trim();
  baseSha = git("rev-parse", "--verify", base + "^{commit}").trim();
} catch (e) { die("cannot resolve HEAD/base: " + String(e.stderr || e.message).trim()); }

// Refuse anything git status would not show as dirty: ignored, assume-unchanged, skip-worktree, or a path
// that is on disk under a different spelling or inside a submodule (not tracked byte-for-byte as named).
let dirty;
try { dirty = git("status", "--porcelain", "--ignored", "--", ...files).trim(); } catch (e) { die("git status failed: " + e.message); }
if (dirty) die(`refusing: named files have uncommitted changes, are untracked or ignored\n${dirty}`);
const tags = git("ls-files", "-v", "-z", "--", ...files).split("\0").filter(Boolean);
for (const t of tags) if (t[0] !== "H") die(`refusing: index flag '${t[0]}' (assume-unchanged/skip-worktree/other) on ${t.slice(2)}`);
const tracked = new Set(git("ls-files", "-z", "--full-name").split("\0"));
for (const rel of files) {
  if (existsSync(join(top, rel)) && !tracked.has(rel)) die(`refusing: ${rel} is on disk but not tracked under exactly that name (different case or spelling, or inside a submodule)`);
}

const otherDirty = git("status", "--porcelain").trim() !== "";
const recordPath = join(out, head + ".json");
if (existsSync(recordPath) && !force) die(`a record already exists: ${recordPath} (use --force to replace it)`);

// Base-state source of each file: its own path, or the old path when the change renamed it.
const oldPath = new Map();
const dt = git("diff", "-M", "-z", "--name-status", baseSha, head).split("\0");
for (let i = 0; i < dt.length - 1;) {
  const st = dt[i];
  if (st.startsWith("R") || st.startsWith("C")) { if (st.startsWith("R")) oldPath.set(dt[i + 2], dt[i + 1]); i += 3; } else i += 2;
}
const entries = files.map((rel, i) => {
  const abs = join(top, rel), src = oldPath.get(rel) ?? rel;
  let tree;
  try { tree = git("ls-tree", "-z", baseSha, "--", src); } catch (e) { return die(`cannot read ${src} at base: ${String(e.stderr || e.message).trim()}`); }
  let baseBlob = null, baseMode = 0o644;
  if (tree) {
    const m = /^(\d+) (\w+) ([0-9a-f]+)\t([^\0]*)\0$/.exec(tree);
    if (!m || m[4] !== src || m[2] !== "blob" || (m[1] !== "100644" && m[1] !== "100755")) return die(`${src} at base is not a regular file (${tree.trim()})`);
    baseBlob = m[3]; baseMode = m[1] === "100755" ? 0o755 : 0o644;
  }
  let baseBytes = null;
  // `--filters` gives the working-tree form (autocrlf, eol attributes), so an unchanged file compares equal.
  if (baseBlob) { try { baseBytes = execFileSync("git", ["cat-file", "--filters", `--path=${rel}`, baseBlob], { cwd: top, maxBuffer: 1 << 29, stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return die(`cannot read blob of ${src}: ${String(e.stderr || e.message).trim()}`); } }
  const existed = existsSync(abs);
  const original = existed ? readFileSync(abs) : null;
  const mode = existed ? lstatSync(abs).mode & 0o7777 : 0;
  let headBlob = null;
  try { headBlob = git("rev-parse", "--verify", "-q", `${head}:${rel}`).trim(); } catch { /* absent at head */ }
  return { id: String(i), rel, abs, existed, original, mode, sha256: original ? sha256(original) : null, baseBytes, baseSha256: baseBytes ? sha256(baseBytes) : null, baseBlob, baseMode, headBlob };
});

// Durable backup, then the manifest, before the first swap.
for (const e of entries) if (e.existed) writeFileSync(join(backupDir, e.id), e.original);
manifest = { pid: process.pid, repo: top, startedAt: new Date().toISOString(), entries: entries.map(({ id, rel, existed, mode, sha256, baseSha256 }) => ({ id, rel, existed, mode, sha256, baseSha256 })) };
writeFileSync(join(backupDir, "manifest.json"), JSON.stringify(manifest, null, 2));
armed = true;

const toBase = () => { for (const e of entries) { if (e.baseBytes !== null) put(e.rel, e.baseBytes, e.baseMode); else take(e.rel); } };

// Async spawn so a signal can interrupt a long run; output kept as a bounded tail; never waits on a held pipe after a timeout.
const runTest = () => new Promise((res) => {
  let buf = "", done = false, timedOut = false;
  const finish = (exit, kind) => {
    if (done) return; done = true; clearTimeout(timer); killChild();
    try { child?.stdout.destroy(); child?.stderr.destroy(); } catch { /* closed */ }
    child = null;
    res({ exit, kind, tail: buf.split("\n").slice(-40).join("\n") });
  };
  const keep = (d) => { try { buf = (buf + d).slice(-RING); } catch { /* never throw here */ } };
  const childEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("NODE_TEST_")));
  child = spawn("/bin/sh", ["-c", test], { cwd: top, detached: true, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
  child.stdout.on("data", keep); child.stderr.on("data", keep);
  const timer = setTimeout(() => { timedOut = true; finish(124, "timeout"); }, timeoutS * 1000);
  child.on("error", (e) => { keep(String(e)); finish(127, "spawn-error"); });
  const ended = (code, signal) => finish(signal ? 128 : code, signal ? "signal" : "exit");
  child.on("close", ended);
  child.on("exit", (code, signal) => { setTimeout(() => { if (!timedOut) ended(code, signal); }, 2000).unref(); });
});

const startedAt = new Date().toISOString(), t0 = Date.now();
let b, h = { exit: null, kind: "not-run", tail: "" }, changedByTest = false;
try { toBase(); b = await runTest(); } finally {
  const problems = restoreAll(manifest, backupDir, false);
  if (problems.length) { finishing = true; console.error(failMsg(problems)); process.exit(3); }
}
const COMPILE_ERR_RE = /\*\* (?:TEST )?BUILD FAILED \*\*|has no member|cannot find ['\u2018]|cannot find type\b|error: value of type|Error: The getter|Error: Method not found|Error: Undefined name|Target kernel_snapshot_program failed|SyntaxError:|ReferenceError:|ERR_MODULE_NOT_FOUND|does not provide an export named|Failed to load\b[^\n]*\bDoes not exist\b|(?:^|\n)Could not find '[^'\n]+'[ \t]*(?:\n|$)|is missing implementations for these members|ERROR: file or directory not found:|Compilation failed for testPath=/;
const RUNTIME_FAIL_RE = /Test Case .* failed|\bXCTAssert|\bAssertionError\b|\bExpected:|^not ok /m;
const isNodeLoadFailure = (tail) => /failureType:\s*'testCodeFailure'/.test(tail || "") && !/\b(?:AssertionError|ERR_ASSERTION)\b/.test(tail || "");
const isCompileOnlyBase = (tail, exit) => {
  if (!exit || exit === 0 || !COMPILE_ERR_RE.test(tail || "")) return false;
  const cleaned = isNodeLoadFailure(tail)
    ? String(tail || "").replace(/^not ok \d+ - .*\.(?:mjs|cjs|js)\b.*$/gm, "")
    : String(tail || "");
  return !RUNTIME_FAIL_RE.test(cleaned);
};

const baseBroken = b.kind !== "exit" || BROKEN_EXITS.includes(b.exit);
const compileOnlyBase = !baseBroken && isCompileOnlyBase(b.tail, b.exit);
if (!baseBroken && !compileOnlyBase) {
  h = await runTest();
  // A test that edits the named files on the head run is noted; the final restore puts the originals back.
  changedByTest = entries.some((e) => { try { const s = stateOf(e.rel); return e.existed ? !(s.kind === "file" && s.hash === e.sha256) : s.kind !== "absent"; } catch { return true; } });
}
{ const code = restoreAndRelease(true); if (code) { finishing = true; process.exit(code); } }
const headNow = git("rev-parse", "HEAD").trim();
const verdict = baseBroken ? "error" : compileOnlyBase ? "invalid-red" : b.exit === 0 ? "not-red" : h.exit !== 0 ? "not-green" : "red-green";
const record = {
  base: baseSha, head, repo: top, files, test, baseExit: b.exit, headExit: h.exit, baseKind: b.kind, headKind: h.kind,
  baseTail: b.tail, headTail: h.tail, baseTailSha256: sha256(b.tail), headTailSha256: sha256(h.tail),
  startedAt, durationMs: Date.now() - t0, verdict, compileOnlyBase,
  headMoved: headNow !== head, otherDirty, namedFilesChangedByTest: changedByTest,
  redCheckSha256: sha256(readFileSync(SELF)),
  blobs: Object.fromEntries(entries.map((e) => [e.rel, { base: e.baseBlob, head: e.headBlob }])),
};
mkdirSync(out, { recursive: true });
try { writeFileSync(recordPath, JSON.stringify(record, null, 2) + "\n", { flag: force ? "w" : "wx" }); } catch (e) { die(`cannot write record: ${e.message}`, 4); }
console.log(`${verdict} base=${b.exit} head=${h.exit} -> ${recordPath}`);
process.exit(verdict === "red-green" ? 0 : verdict === "error" ? 4 : 1);
