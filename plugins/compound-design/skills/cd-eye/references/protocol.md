# The eye protocol: evidence before findings

Seven steps, in order. A step never starts before the one above it is done. The shape is a coverage-gated review:
plan every cell, capture every cell, run what a machine can judge, close the gaps, and only then let the lenses
speak, each finding tied to one capture and one rule.

`$E` below is `node "$HOME/.gemini/config/plugins/compound-design/eye/eye-check.mjs"`. Every command prints JSON and exits 1 on a refusal.

## 1. Plan the cells

```
$E plan --project . [--device <simulator>]
```

A cell is one route or screen × one device × one state, from the profile's atlas (`profile.states`). A route the
atlas does not list gets the one state `default`. A state written "n/a, because ..." is planned as skipped, with
that reason. With no profile, the plan is the served root at the three default sizes.

Read the plan before capturing. If a state that matters is missing from the atlas, say so in the report's coverage
notes; do not invent the state.

## 2. Capture every cell

Web: `node "$HOME/.gemini/config/plugins/compound-design/capture/web.mjs" --project . [--build]`.
iOS: `"$HOME/.gemini/config/plugins/compound-design/capture/ios.sh" --profile .cd/profile.json --sim <shared sim> --app <App.app> --all`.

Both write `<evidence dir>/<run>/manifest.json` (a PNG and, on web, an axe JSON per cell). The evidence dir is
`plan`'s `evidence_dir`; it is never inside a repo unless the profile says so.

**Reuse:** when a run already exists in the evidence dir and the project has not changed since it was taken, use
it instead of capturing again. The gate in step 4 decides whether it is enough.

If capture cannot run here (no browser, no simulator), say so plainly and stop; never review from source alone and
call it an eye pass.

## 3. The deterministic tier

```
$E det --run <run dir> --project .
```

It writes `<run>/checks.json`: every axe violation per cell, the native a11y tier's results, each profile check
(exit 0 = pass, its log in `<run>/checks/`), and the token lint (colors and spacing outside the profile's tokens).
Its findings carry the rule ids of the deterministic section of `lenses.md`.

**The a11y tier, per surface.** Web: axe on every captured cell (never capture with `--no-axe` for an eye run).
Native: `profile.a11y.native` names the tier, and its results must exist for every atlas row before det:

```
$E a11y --project .        # the tier per surface, each row checked / open / pending-device, the findings
```

- `flutter`: the harness `cd-init` seeded (`<app>/test/cd_a11y/cd_a11y.dart`, from `a11y/flutter/`) runs, per
  atlas cell and device, labels and roles, tap targets, contrast, text scale 2.0 and 3.1, a Tab / Shift-Tab / Esc
  walk with focus visibility, and Reduce Motion. The project's atlas test lists one `CdA11yCell` per
  `profile.states` row (key `<screen>--<state>`) and runs one area per `flutter test` (`CD_A11Y_SHARD`), writing
  into `a11y.results` (default `<evidence dir>/a11y`). Results from another git revision are stale.
- `xcui`: `a11y/ios/CdA11yAuditTests.swift` in the UI test target runs `performAccessibilityAudit` per row at
  capture time.
- Device-only checks (VoiceOver walk, XCUITest audit, hardware keyboard) are `pending-device` rows until a device
  run writes `<results>/device.json`. Say them in the report; they are listed, never skipped.
- **Say what the keyboard rows prove.** The Flutter walk proves Flutter's own focus tree (a hardware keyboard with
  Full Keyboard Access off). It does not prove iOS Full Keyboard Access, which Flutter does not bridge (flutter
  issue 76497); that stays the `hw-keyboard` device row. Likewise the guidelines see only nodes that have
  semantics: a gesture with no semantics escapes labels, targets and the walk alike, so a pass is never "accessible".

No tier, a missing row, a stale or partial result, or a harness whose first line differs from the plugin's is an
open coverage row and an `a11y-tier-missing` finding: det reads FAIL, never pass.

**Only this tier can fail a unit.** Lens findings are triage: they rank and suggest; a person decides. Also route
the screen through the web composition specialist (`$HOME/.gemini/config/skills/ce-frontend-design/SKILL.md`) for the generic tells, when the surface is
web.

## 4. The coverage gate

```
$E gate --run <run dir> --project .
```

Every planned cell must be captured, or skipped with a reason, and every a11y row (above) checked or
pending-device. A failed or missing cell, or an open a11y row, keeps the findings phase closed: capture it again, or record why it is skipped (in the atlas, as "n/a, because ..."), then gate again. Never
work around the gate by dropping a cell from the plan.

## 5. The lenses

Look at every captured cell: open each PNG and look. Then, with the rules in hand (`$E rules --project .` lists
every id a finding may cite), write the findings JSON. Pipe it to step 6 on stdin; never write it with a file tool
(the run dir sits outside the project, where a file tool may be refused):

```json
{
  "findings": [
    { "lens": "flows", "severity": 3, "rule": "flows-empty", "evidence": "<cell id>",
      "what": "the empty list shows a header over nothing", "fix": "an empty state with the one act that fills it",
      "box": [0, 120, 393, 300] }
  ],
  "keep": ["the single column reads in one pass at every size"],
  "magic": [{ "job": "add a note", "score": 7, "reason": "...", "lift": "..." }]
}
```

- `lens`: one of the profile's lenses (default: usability, ia, copy, flows, layout, tells, taste).
- `severity`: 0 to 4, by the table in `lenses.md`.
- `rule`: one id from the taste file, the project rules or `lenses.md`. Prefer the most specific.
- `evidence`: one captured cell id, or one id from `checks.json`.
- `box` (optional): the region on that cell's PNG, in its pixels, for the crop.
- `keep`: what the evidence supports keeping. A redesign is not the default answer.
- `magic`: only when the profile's lenses list `magic`.

The lens pass runs on the model the profile names for the `eye` role. Read `lenses.md` before the first finding.
Report each defect once, at its clearest cell. On a page that follows its rules the honest result is zero findings.

## 6. Validate

```
$E validate --run <run dir> --findings - --project . \
  --taste-option '${user_config.taste_path}' --terms-option '${user_config.privacy_terms}' <<'JSON'
{ "findings": [ ... ], "keep": [ ... ] }
JSON
```

Validate keeps a copy of what it read as `<run dir>/findings.json`.

It gates again, then drops every finding whose evidence is not a captured cell or a check output of this run, and
every finding whose rule id exists nowhere. It merges the deterministic findings, ranks by severity, and writes
`<run>/report.md` and `<run>/report.json`. A dropped finding never reaches the report; the report says how many were
dropped, and `report.json` says why.

## 7. The report

One artifact: `report.md` (ranked findings with crops, the coverage table, rule conflicts, what to keep, the magic
block when asked). Relay its findings in the reply, in its order, each with its rule id and evidence id, and ONLY
from a report that a validate run printed `"ok": true` for in this session. Validate removes any earlier report
before it gates, so a report on disk after a refusal does not exist. If no validate passed, relay no finding: write
`- none (validator did not pass: <its reason>)`. A finding seen while looking that did not survive validation is
not relayed, not even as a note.

**The receipt.** A passing validate prints a `receipt` line (also the first line of `report.md`):
`cd-eye validated <run id> sha256:<sha256 of the findings it read> findings=<count that reached the report>`.
The reply's findings list begins with that line, copied verbatim, and then lists exactly that many findings
(`- none` when the count is 0). No receipt, no findings: `- none (validator did not pass: <its reason>)`.

The fixes go to `cd-build`. Writing into the run dir (`checks.json`, `findings.json`, the report) is the eye's own
output, not a change to the project; the eye changes no other file. Run each eye command in its own Bash call:
never chain git or any other command into it, since a failing extra command hides the eye's own exit code.

## Eval mode

With `CD_EVAL=1` (or `EVAL_CD_EVAL=1`, the spelling an eval harness passes), the taste file is `CD_TASTE_PATH` (or
`EVAL_CD_TASTE_PATH`) and nothing else: the personal file is never opened, and with no path set the eye refuses.
`$E env` prints what the eye read.
