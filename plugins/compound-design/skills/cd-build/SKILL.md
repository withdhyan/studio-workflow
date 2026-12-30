---
disable-model-invocation: true
name: cd-build
description: >-
  Compound design build stage: turns a blessed mock into ce-plan units built by ce-work, with design specialists
  bound into every UI unit and design gates armed beside code gates. Use when a blessed mock or settled finding is
  ready to build, when cd routes here, or for any change to UI files.
---
# cd-build: ce-work with the design kit bound

cd owns fit; ce owns correct. One unit, two verdicts, and neither waives the other.

## Step 0: the guard (always first)

```
node "$HOME/.gemini/config/plugins/compound-design/scripts/project-cd.mjs"
```

`go`: continue. `stop <where> <path>`: not an error, do not retry. Hand the request to the project's own cd at `<path>` and stop here.

Then read the layers as `$HOME/.gemini/config/plugins/compound-design/skills/cd/SKILL.md` step 1 says, unless `cd` already did.

## 1. Plan and build through ce

- The blessed mock/lab and its interaction spec feed `ce-plan`; `ce-work` builds the units (no parallel executor).
- **Bind the specialists in every UI unit brief:** `profile.specialists.copy` (else `cd-copy`), `profile.specialists.native` (native), and `ce-frontend-design` (web composition, else `profile.specialists.web`). A UI unit missing its specialists fails doc review.
- **Architecture floor:** Use 2-tier compiled DTCG tokens only (`primitives -> semantics`, Day+Night; zero raw literals), an 8pt/4pt optical keyline grid, strict control weight (`<= 1` Primary per screen, secondary borderless Tertiary/icons/gestures, zero hint text), explicit finite-state enums with illegal-transition tests, closed-catalog generative UI primitives (`<= 12` typed primitives when `profile.catalog` applies), and unified sensory haptics (`< 50 ms` warm cues + `.sensoryFeedback`, silence-first audio).
- **Models:** Route user-visible view/motion craft to `profile.models.visual_craft` from a brief written by `profile.models.judgment`; route clear finding fixes to `profile.models.mechanical`.

## 2. The design gates (fit is gated as hard as correctness)

1. **Mechanical gate:** No UI diff merges without its capture set. A green test suite never replaces captures, and a builder's self-report is not verification.
2. **Atlas coverage (`profile.states`):** Every UI unit extends the project's capture walk across all applicable atlas cells (content, degraded, interaction, environment, time, flow paths). An applicable cell with no design is red. Unreachable is never shown as "found nothing".
3. **Two-way conformance:** Build against mock catches drift; mock against build catches omission (every missing element gets a task or explicit descope line). Conformance is structure/grammar, not mere presence.
4. **Design-system-first & sibling sweep:** Every UI tweak first audits and updates the design-system token, primitive, or rule that enables it (never one-off view patches). Sweep every sibling control and variant (case, edge alignment, uniform spacing, duplicate controls, sizes/pages) and re-capture + visually inspect after every edit — never ship an uninspected tweak.
5. **No rule, no improvising:** Every review judgment cites a project/taste rule; missing rules go through `cd-compound` first. Resolved/approved transient states disappear from chrome (silence-default).
6. **User path & re-walk:** Verify how the user reaches the feature on their device today, and re-walk screens untouched since the last large rules change.
7. **Relational asserts & independent fixtures:** Assert visible frames, hit targets, rendered text, and multi-axis neighbour relations (never mere existence). Fixtures stay independent of live data and wall clocks.
8. **Interactive cells & distinct row faces:** Inspect real renders for interactive cells (`detail open`, `keyboard up`, `settled`, recorded `"looked @<sha>"`). Mechanically test that two list rows with different subjects render distinct faces.
9. **Accessibility tier (mandatory per atlas row):** Web runs `axe` + WCAG 2.2/APCA per cell; native runs `profile.a11y.native` (`flutter` / `xcui`; device-only checks tracked as `pending-device`, never dropped). Red while `eye-check a11y` has open rows or severity `>= 3` findings.
10. **Living prototype sync (mandatory before review/release):** Every UI change — including post-mock additions, sheets, and bug fixes built during `ce-work` — must sync back into the single living app prototype before `cd-eye` / `judge-opus` sign-off or release, so the prototype never drifts from the shipped app.
11. **Intelligent state-coverage gate:** Every conditional prompt/banner/sheet or changed state must appear in the full-app UI state gallery (all screens/states, Day/Night, accessibility tiers) with native-resolution real-shaped captures the judge opens; a mechanical test fails when a new state lacks a gallery row. Never audit only clean screens. Pair voice/glasses/HUD/copy changes with their real-world corpus or probe and pass bar; an untested producer-to-consumer path or a clean synthetic clip is not proof.

## 3. Three tiers of verification

1. **Deterministic gates (fail the unit):** Code gate, atlas cells, a11y tier, relational asserts, `profile.checks[]` (including platform hitch/frame-pacing telemetry where configured), real-runtime `pass^k` (`k >= 3`) + `PASS_TO_PASS` collateral checks, and snapshot diff against blessed capture.
2. **Triage (LLM; never sole verdict):** Nielsen's ten pass, standard-flows walk, cognitive walkthrough (severity `>= 3` returns with capture).
3. **Human truth (Needs walk & Try):** Before release, an independent agent walks each top job on real-shaped data (payload hygiene, findability, honest clock, `< 5s` load, actionable dots/counts, voiceover labels), and the user runs each top job + `"find this one"` on their own device. A failed task returns to `cd-frame` or skeleton, never straight to mock.

## 4. After the build

Run `cd-eye` from an independent agent (`$HOME/.gemini/config/plugins/compound-design/skills/cd-eye/SKILL.md`). Route any picks or stated rules from review to `cd-compound`.
