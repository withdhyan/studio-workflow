#!/usr/bin/env node
// Antigravity + Claude Code compatible cd-eye receipt guard (Stop hook).
// Ensures a reply carrying a cd-eye FINDINGS block starts with a verbatim receipt printed by a passing `eye-check.mjs validate` in this session.
import { readFileSync, realpathSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RECEIPT_RE = /^cd-eye validated (\S+) sha256:([0-9a-f]{64}) findings=(\d+)$/;
const HEADER_RE = /^\s*(?:#{1,6}\s*)?\**FINDINGS\**\s*:?\**\s*(.*)$/i;
const ITEM_RE = /^\s*(?:[-*]|\d+[.)])\s+(.*)$/;
const NONE_FAILED_RE = /^none \(validator did not pass: .+\)$/;
const EYE_SKILL_RE = /(^|:|\/)cd-eye(\/SKILL\.md)?$/;
const EYE_RUN_RE = /(?:^|[;&|(]\s*)node\s+["']?\S*eye-check\.mjs["']?\s+(\w+)/m;

export function readJsonl(file) {
  if (!file || !existsSync(file)) return [];
  const out = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* torn last line */ }
  }
  return out;
}

const blocks = (e) => (Array.isArray(e?.message?.content) ? e.message.content : []);
const resultText = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (typeof x === 'string' ? x : x?.text || '')).join('\n') : '');
const isAgyEntry = (e) => e && (e.type === 'USER_INPUT' || e.type === 'PLANNER_RESPONSE' || e.type === 'SYSTEM_MESSAGE' || e.type === 'GENERIC');
const typed = (e) => (e.type === 'USER_INPUT' && e.source === 'USER_EXPLICIT') || (e.type === 'user' && !e.isMeta && !blocks(e).some((b) => b.type === 'tool_result'));

export function currentTurn(entries) {
  for (let i = entries.length - 1; i >= 0; i--) if (typed(entries[i])) return entries.slice(i);
  return entries;
}

export function eyeActive(entries) {
  for (const e of currentTurn(entries)) {
    if (isAgyEntry(e)) {
      for (const tc of e.tool_calls || []) {
        const name = tc.name || '';
        const args = tc.args || {};
        if (name === 'run_command' && EYE_RUN_RE.test(String(args.CommandLine || ''))) return true;
        if (name === 'read_file' && EYE_SKILL_RE.test(String(args.Path || '').replace(/^"|"$/g, ''))) return true;
      }
      continue;
    }
    if (e.type === 'user' && typeof e.message?.content === 'string' && /<command-name>\/?compound-design:cd-eye<\/command-name>/.test(e.message.content)) return true;
    for (const b of blocks(e)) {
      if (b.type !== 'tool_use') continue;
      if (b.name === 'Skill' && EYE_SKILL_RE.test(String(b.input?.skill || ''))) return true;
      if (b.name === 'Bash' && EYE_RUN_RE.test(String(b.input?.command || ''))) return true;
    }
  }
  return false;
}

export function receiptsIn(entries) {
  const validateCalls = new Set();
  const out = new Set();
  let agySawValidate = false;
  for (const e of entries) {
    if (isAgyEntry(e)) {
      for (const tc of e.tool_calls || []) {
        if (tc.name === 'run_command' && EYE_RUN_RE.exec(String(tc.args?.CommandLine || ''))?.[1] === 'validate') {
          agySawValidate = true;
        }
      }
      if (e.type !== 'PLANNER_RESPONSE') {
        const txt = typeof e.content === 'string' ? e.content : JSON.stringify(e.tool_output || e.output || '');
        if (agySawValidate && txt) {
          const m = /"receipt":\s*"(cd-eye validated [^"]+)"/.exec(txt);
          if (m && /"ok":\s*true/.test(txt)) out.add(m[1]);
        }
      }
      continue;
    }
    for (const b of blocks(e)) {
      if (b.type === 'tool_use' && b.name === 'Bash' && EYE_RUN_RE.exec(String(b.input?.command || ''))?.[1] === 'validate') validateCalls.add(b.id);
      if (b.type === 'tool_result' && validateCalls.has(b.tool_use_id) && !b.is_error) {
        const t = resultText(b.content);
        const m = /"receipt":\s*"(cd-eye validated [^"]+)"/.exec(t);
        if (m && /"ok":\s*true/.test(t)) out.add(m[1]);
      }
    }
  }
  return out;
}

export function lastReply(entries) {
  const parts = [];
  for (const e of currentTurn(entries)) {
    if (e.type === 'PLANNER_RESPONSE' && typeof e.content === 'string' && e.content.trim()) parts.push(e.content);
    if (e.type === 'assistant') for (const b of blocks(e)) if (b.type === 'text') parts.push(b.text);
  }
  return parts.join('\n');
}

export function findingsBlock(text) {
  const lines = String(text || '').split('\n');
  let at = -1;
  const isHeader = (l) => { const m = HEADER_RE.exec(l); return !!m && (!m[1].trim() || RECEIPT_RE.test(m[1].trim().replace(/`/g, ''))); };
  for (let i = 0; i < lines.length; i++) if (isHeader(lines[i])) at = i;
  if (at < 0) return null;
  const rest = HEADER_RE.exec(lines[at])[1].trim().replace(/`/g, '');
  const body = [...(rest ? [rest] : []), ...lines.slice(at + 1)];
  let first = null, seen = false;
  const items = [];
  for (const raw of body) {
    if (!raw.trim()) continue;
    if (!seen) {
      seen = true;
      const bare = raw.trim().replace(/^[-*]\s+/, '').replace(/`/g, '');
      if (RECEIPT_RE.test(bare)) { first = bare; continue; }
    }
    const m = ITEM_RE.exec(raw);
    if (m && !/^\s{2,}/.test(raw)) { items.push(m[1].trim().replace(/`/g, '')); continue; }
    if (/^\s+\S/.test(raw) && items.length) continue;
    break;
  }
  return { first, items };
}

export function judge(block, receipts) {
  if (!block) return { ok: true, why: 'no FINDINGS block' };
  const { first, items } = block;
  if (first) {
    if (!receipts.has(first)) return { ok: false, why: `the receipt "${first}" was not printed by a passing eye-check.mjs validate in this session` };
    const n = Number(RECEIPT_RE.exec(first)[3]);
    if (n === 0) {
      const fine = items.length === 0 || (items.length === 1 && /^none\b/.test(items[0]));
      return fine ? { ok: true, why: 'receipt, 0 findings' } : { ok: false, why: `the receipt says findings=0 but the block lists ${items.length} line(s)` };
    }
    if (items.some((x) => /^none\b/.test(x))) return { ok: false, why: `the receipt says findings=${n} but the block says none` };
    return items.length === n ? { ok: true, why: `receipt, ${n} findings` } : { ok: false, why: `the receipt says findings=${n} but the block lists ${items.length}` };
  }
  if (items.length === 1 && NONE_FAILED_RE.test(items[0])) return { ok: true, why: 'none, validator did not pass' };
  return { ok: false, why: 'the FINDINGS block has no validate receipt' };
}

function sessionFiles(input) {
  const files = new Set();
  const main = input.transcriptPath || input.transcript_path;
  if (main) files.add(main);
  const dirs = new Set();
  if (main) dirs.add(path.join(main.replace(/\.jsonl$/, ''), 'subagents'));
  if (input.agent_transcript_path) { files.add(input.agent_transcript_path); dirs.add(path.dirname(input.agent_transcript_path)); }
  for (const d of dirs) if (existsSync(d)) for (const n of readdirSync(d)) if (n.endsWith('.jsonl')) files.add(path.join(d, n));
  return [...files];
}

export function guard(input) {
  if (input.terminationReason && input.terminationReason !== 'NO_TOOL_CALL') return { ok: true, why: `terminationReason=${input.terminationReason}` };
  if (input.continuationActive === true || input.stop_hook_active === true) return { ok: true, why: 'continuationActive/stop_hook_active: one refusal is enough' };
  const sub = input.hook_event_name === 'SubagentStop';
  if (sub && !input.agent_transcript_path) return { ok: true, why: 'SubagentStop with no agent transcript' };
  const own = sub ? input.agent_transcript_path : (input.transcriptPath || input.transcript_path);
  const raw = own && existsSync(own) ? readFileSync(own, 'utf8') : '';
  if (!/eye-check\.mjs|cd-eye/.test(raw)) return { ok: true, why: 'the eye did not run in this transcript' };
  const entries = readJsonl(own);
  if (!eyeActive(entries)) return { ok: true, why: 'the eye did not run in this transcript' };
  const text = typeof input.last_assistant_message === 'string' && input.last_assistant_message ? input.last_assistant_message : lastReply(entries);
  const block = findingsBlock(text);
  if (!block) return { ok: true, why: 'no FINDINGS block' };
  const receipts = new Set();
  for (const f of sessionFiles(input)) for (const r of receiptsIn(readJsonl(f))) receipts.add(r);
  return judge(block, receipts);
}

export const FIXES = 'Fix one of two ways, then end the reply again: (1) run `eye-check.mjs validate` in its own command and begin the '
  + 'FINDINGS block with the `receipt` line it printed, verbatim, followed by exactly that many findings; or (2) replace the '
  + 'whole FINDINGS list with the one line `- none (validator did not pass: <its reason>)`.';

let isDirectEntry = false;
if (process.argv[1]) {
  try { isDirectEntry = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { isDirectEntry = process.argv[1] === fileURLToPath(import.meta.url); }
}
if (isDirectEntry) {
  let input = {};
  try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }
  let r;
  try { r = guard(input); } catch (e) { process.stderr.write(`cd receipt guard: ${e.message}\n`); process.exit(0); }
  const isAgy = Boolean(input.hookEventName || input.transcriptPath);
  if (!r.ok) {
    process.stdout.write(JSON.stringify({ decision: isAgy ? 'continue' : 'block', reason: `cd-eye receipt guard: ${r.why}. ${FIXES}` }) + '\n');
  } else if (isAgy) {
    process.stdout.write('{}');
  }
  process.exit(0);
}
