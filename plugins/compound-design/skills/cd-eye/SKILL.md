---
disable-model-invocation: true
name: cd-eye
description: >-
  Compound design eye: audits an existing screen with evidence before findings. Plans every route or screen x
  device x state cell, captures them, runs deterministic checks (a11y, token lint, project checks), gates on
  coverage, then reports only findings tied to a real capture and a real rule.
---
# cd-eye: evidence first, findings after

The eye edits no project file. It plans, captures, checks, inspects, and writes one validated report.

## Step 0: the guard (always first)

```
node "$HOME/.gemini/config/plugins/compound-design/scripts/project-cd.mjs"
```

`go`: continue. `stop <where> <path>`: not an error, do not retry. Hand the request to the project's own cd at `<path>` and stop here.

## Step 1: resolve layers & follow the protocol

1. Resolve layers via `$HOME/.gemini/config/plugins/compound-design/skills/cd/SKILL.md` step 1 (stop immediately if eval mode refuses).
2. Read and execute `$HOME/.gemini/config/plugins/compound-design/skills/cd-eye/references/protocol.md` step by step (`plan` -> capture -> `det` -> `gate` -> look -> `validate` -> relay), and read `$HOME/.gemini/config/plugins/compound-design/skills/cd-eye/references/lenses.md` before writing the first finding.
3. Run each `eye-check.mjs` command in its own shell call (never chain git or other commands). Relay **only** findings from a `validate` run that printed `"ok": true`, beginning the FINDINGS block verbatim with its `receipt` line (`cd-eye validated <run> sha256:<digest> findings=<n>`). With no receipt, relay `- none (validator did not pass: <reason>)`.

## Owners

- Lens pass: `profile.models.eye`; ranking and fix plan: `profile.models.judgment` (else session model, named).
- Generic web tells: `$HOME/.gemini/config/skills/ce-frontend-design/SKILL.md`.
- Fixes go to `cd-build`; user-stated rules during review go to `cd-compound`.
- Visual conformance (pinning, tokens, geometry and state path, animatic hitches): Studio's `scripts/checks/visual-oracle.mjs`.
- Its failures are blocking and VLM triage cannot waive them; pixel diff stays advisory until calibrated.
- It does not replace the `validate` receipt rule above: findings are still relayed only from an `"ok": true` run.
