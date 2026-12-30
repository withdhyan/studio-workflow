# Re-check request template

File: `$FK_RECHECK_DIR/queue/<project>-<full sha>.md` (default `$HOME/ai/claude-rechecks/queue/<repo>-<full-sha>.md`). One request per commit. Fill every line; write `none` rather than leaving one out. Judge verdicts go to `$FK_RECHECK_DIR/verdicts/<repo>-<sha...>.md`.

```
Request: <project> <full sha>
Repo: <path>  Range: <base>..<sha>  Branch: <branch>

**what changed:** <one or two lines, plain words>
**root cause:** <file:line, what was wrong, where the change removes it> (or: STOPGAP)
**red-check:** $FK_RECHECK_DIR/redchecks/<sha>.json  verdict: red-green|not-red|not-green|error
  made with: node ~/.gemini/config/plugins/founder-kit/scripts/checks/red-check.mjs --repo <worktree> --base <base> --files <fixed files> --test "<command that runs only the claimed test>"
**tests run:** <command> -> <pass>/<total>, plus any suite counts
**checks table (rerun-able):**
| Class | Command I ran | Result |
|---|---|---|
| <fault class / sibling / edge case> | `<exact command>` | <exit / pass count / observed behavior> |
**pictures (UI changes only, in this first request):** <paths to real-device or simulator captures with real-shaped data, one per changed state>; or: not a UI change
**other project:** <does this change touch or depend on another project? which, and how>; or: none
**risk:** <what could break, who would notice>
**next step:** <what happens after a PASS: merge into X, release Y, nothing>
```

Rules:
- The red-check test command names the test that proves the claim, not the whole suite.
- A `not-red` or `not-green` record goes in the request as it is. Say why; do not leave it out.
- Put all *new* screenshots, capture folders, and run logs under `$FK_RECHECK_DIR/evidence/<project>/<release-or-sha>/` (leave `queue/`, `pass/`, `verdicts/`, and `redchecks/` untouched).
- Prose such as "proven" or "verified" without a record path is not evidence.
