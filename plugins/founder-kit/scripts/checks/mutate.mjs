#!/usr/bin/env node
// Tiny mutation runner: does the test suite notice when the code is wrong?
//   node mutate.mjs --file <src> --test "<command>" [--lines 10-80] [--match <regex>] [--max 20] [--list]
// For each candidate line it applies ONE mutation, runs the test command (exit 0 = tests pass),
// and restores the file. A mutant that still passes SURVIVED: the tests do not pin that behaviour.
// Report survivors; a judge verdict says which behaviour each survivor leaves unpinned (a P2 at
// least, a P1 when the line is the fix under review). Mutations (one per line, first that applies):
//   === <-> !==   == <-> !=   <= -> <   >= -> >   < -> <=   > -> >=   && <-> ||   true <-> false
//   + <-> -   a leading `!` is dropped   a `return x` becomes `return`  (JS/TS style source)
// Safe by construction: the original text is kept in memory and rewritten in `finally`, a SIGINT
// restores it too. The file must be inside the current directory (your own worktree).
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve, relative } from "node:path";

const a = process.argv.slice(2);
const opt = (k, d = null) => (a.indexOf(k) >= 0 ? a[a.indexOf(k) + 1] : d);
const file = opt("--file"), test = opt("--test");
const list = a.includes("--list");
if (!file || (!test && !list)) { console.error('usage: mutate.mjs --file F --test "cmd" [--lines 10-80] [--match re] [--max N] [--list]'); process.exit(2); }
const abs = resolve(file);
if (relative(process.cwd(), abs).startsWith("..")) { console.error("refusing: file is outside the current directory"); process.exit(2); }

export const OPS = [
  [/===/, "!=="], [/!==/, "==="], [/(?<![=!<>])==(?!=)/, "!="], [/!=(?!=)/, "=="],
  [/<=/, "<"], [/>=/, ">"], [/(?<![<=-])<(?![<=])/, "<="], [/(?<![>=-])>(?![>=])/, ">="],
  [/&&/, "||"], [/\|\|/, "&&"], [/\btrue\b/, "false"], [/\bfalse\b/, "true"],
  [/ \+ /, " - "], [/ - /, " + "], [/!(?=[\w(])/, ""], [/\breturn\s+[^;]+;/, "return;"],
];
const SKIP_LINE = /^\s*(\/\/|\*|\/\*|import |export \{|#)/;

export function mutantsOf(src, { lines, match, max }) {
  const rows = src.split("\n");
  const [lo, hi] = lines ? lines.split("-").map(Number) : [1, rows.length];
  const out = [];
  for (let i = lo - 1; i < Math.min(hi, rows.length); i++) {
    const row = rows[i];
    if (SKIP_LINE.test(row) || !row.trim()) continue;
    if (match && !new RegExp(match).test(row)) continue;
    for (const [re, to] of OPS) {
      if (!re.test(row)) continue;
      out.push({ line: i + 1, from: row.trim(), to: row.replace(re, to).trim(), text: [...rows.slice(0, i), row.replace(re, to), ...rows.slice(i + 1)].join("\n") });
      break;
    }
  }
  return max ? out.slice(0, max) : out;
}

const original = readFileSync(abs, "utf8");
const restore = () => writeFileSync(abs, original);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { restore(); process.exit(130); });
const muts = mutantsOf(original, { lines: opt("--lines"), match: opt("--match"), max: Number(opt("--max", 0)) });
if (list) { for (const m of muts) console.log(`L${m.line}: ${m.from}  ==>  ${m.to}`); console.log(`${muts.length} mutants`); process.exit(0); }

// Baseline: the unmutated suite must pass, or every "killed" is meaningless.
const run = () => spawnSync("/bin/sh", ["-c", test], { encoding: "utf8", timeout: 10 * 60_000 }).status;
if (run() !== 0) { console.error("baseline red: fix the suite before mutating"); process.exit(3); }
let killed = 0; const survivors = [];
try {
  for (const m of muts) {
    writeFileSync(abs, m.text);
    const status = run();
    restore();
    if (status === 0) { survivors.push(m); console.log(`SURVIVED L${m.line}: ${m.from}  ==>  ${m.to}`); }
    else { killed++; console.log(`killed   L${m.line}`); }
  }
} finally { restore(); }
console.log(`mutants=${muts.length} killed=${killed} survived=${survivors.length} score=${muts.length ? Math.round((100 * killed) / muts.length) : 100}%`);
process.exit(survivors.length ? 1 : 0);
