---
disable-model-invocation: true
name: cd-mock
description: >-
  Pre-plan mock stage: grey skeleton, interactive lab, reaction loop on one URL, and user bless. Renders and inspects
  every mock before publishing.
---
# cd-mock: skeleton, mock/lab, react, bless

Pre-`ce-plan` convergence: cheapest real artifact, in order. No skeleton, no mock. *(Post-build `Try`: `cd-build`.)*

## Step 0: the guard (always first)

```
node "$HOME/.gemini/config/plugins/compound-design/scripts/project-cd.mjs"
```

`go`: continue. `stop <where> <path>`: not an error, do not retry; hand off to `<path>`, stop. Read layers per `../cd/SKILL.md` §1.
**Creative Selection** (tricky UX): 2–3 rough variations, polish one. Critique Pixar-style (diagnose, don't prescribe). See `../../references/product-spine.md`.

## 1. Skeleton (grey, before finish)

- Grey wireframes per device, top job, and in-scope state. No color or type finish.
- Exit: Nielsen's ten pass (all severity `>= 3` fixed), zero dead ends. Clickable if interaction is core value.

## 2. Mock & Interactive Lab ("Code is the Design")

**Hard step 1 — Tokens first:** Read `profile.tokens` and project rules before rendering. Taste-styled mocks fail review.

**Pre-flight header (required before publish):**
1. **Place & inheritance:** Screen, paths in, neighbours, what it replaces, and inherited surface grammar (no new nav chrome or boxed sub-cards where flat rows carry it).
2. **Tokens & grid:** Tokens version read; 8pt/4pt keyline grid (touch targets offset so dots/icons align cleanly), `<= 1` Primary control per screen, one canonical tab primitive.
3. **Motion & gestures:** Map every `(from -> to)` edge and direct gesture (1:1 drag, axis lock, rubberband, velocity projection, mid-glide interrupt, drag-dismiss) to its calm curve/spring and duration. Un-choreographed edges or tap-only stand-ins fail pre-flight.
4. **MECE states & copy (single source of truth):** Complete `profile.states[surface]` first against the standard MECE set (`loading`, `empty`, `one item`, `many`, `offline`, `error`, `stale`, `no permission`, `saving`, `done`) — every state listed or explicitly `n/a, because <reason>`. Draw **all** listed states across **Day + Night** and **phone + tablet** (every configured device) inside **one prototype with one switcher** (zero missing/duplicate states, no wall of text). Invented real-shaped pending data only; copy scored by copy specialist.

**Executable Lab default:**
- Update the **single living app prototype** on one versioned URL (never per-feature forks).
- **Hard step 2 — Render, drag-test, look:** Headless-browser capture + Playwright pointer-drag checks (starting on interactive rows, pause-before-lift, zero click-after-drag misfires), inspect PNGs, and pass `cd-eye` before showing. Ask a specific reaction (`"grammar wrong"`, `"too dense"`, `"feels right"`).

## 3. React

1. Republish to the same versioned URL.
2. Log reactions verbatim in the session doc; route picks/rules to `cd-compound` at once.
3. Present picks via `ask_question` (`cd-frame` §3: `<= 3` options, Option A literal words, rec marked). Look-only rounds with unpicked place return to `cd-frame`.

## 4. Bless & `ce-plan` Handoff

User bless (`ask_question`) freezes visual + interaction spec:
1. Distill any new timeless principle into existing `taste-canon.json` anchors via `cd-compound`.
2. Emit handoff line for `ce-plan` / `ce-work`: blessed URL, verified states, motion map, armed design/a11y gates.
