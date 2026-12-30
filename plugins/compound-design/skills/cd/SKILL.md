---
name: cd
description: >-
  Design any UI, screen, flow, mock, prototype, copy, motion, or visual audit, and arm design gates on any UI edit or taste pick. Do NOT use for pure backend bugs, marketing copy, or film.
---
# cd: one entry point for design work

cd is a profile over the compound-engineering spine (plan, work, review, compound), not a second process. It puts design stages in front, binds design skills into the build, arms design gates beside code gates, and writes picks into layers the next run reads.

## Step 0: the guard (always first)

Run this from the project, before anything else:

```
node "$HOME/.gemini/config/plugins/compound-design/scripts/project-cd.mjs"
```

- `go` (exit 0): continue with step 1.
- `stop <where> <path>` (exit 1): this project has its own cd. That is not an error; do not retry and do not continue here. Load the cd at `<path>` (resolve against project root when relative), say in one line "this project's own cd runs (<where>)", and run the request there.

## Step 1: read the layers, before any stage

One call resolves `<project>/.cd/profile.json` (defaults if missing: web at `393x852@3`, `834x1194@2`, `1440x900@1`; suggest `cd-init` once), project rules (`profile.rules` else `.cd/rules.md`), and taste rules — and enforces eval mode (`CD_EVAL=1` / `EVAL_CD_EVAL=1` requires `CD_TASTE_PATH` or `EVAL_CD_TASTE_PATH` and never reads `~/.cd`; missing taste file outside eval mode runs with project rules only). Inside a project, a project rule beats a personal rule on the same check; list conflicts once. Keep install options in single quotes:

```
node "$HOME/.gemini/config/plugins/compound-design/eye/layers.mjs" resolve [--surface web|ios] \
  --taste-option '${user_config.taste_path}' --terms-option '${user_config.privacy_terms}'
```

Read the JSON output before the first finding or first pixel. Never re-ask what is already in these layers.

## Step 2: size the run

Run only the stages the change touches.

| The change | Stages |
| --- | --- |
| a pure bug fix | skip cd |
| words only, on a framed screen | content (cd-frame) + look (cd-mock) + the copy specialist |
| one control or state, on a framed screen | content + skeleton + look (+ try for a gesture) |
| a flow inside one screen | content + structure as a check (no pick) + skeleton + look + try |
| a new screen, or a reworked flow | cd-frame in full (structure picked by the user) + cd-mock + cd-build |
| what NAMES an item: a row's face, a card's title, a list's grouping | content + structure as a check + look; never look alone |
| "make this better" on an existing screen | audit first (cd-eye), then the rows above for what it finds |

A row's face is how the user tells it from its neighbours. Changing it is naming (structure), even when the diff is only words.

### Intelligent evaluation design

Before choosing the capture/evidence set, read the product's full state coverage and prior bug ledger rather than auditing only the happy path. Every UI change extends the **whole-app UI state gallery** across every affected screen and state (empty, populated, loading, offline/stale, error, permission, voice, conditional banners/prompts, collapsed/expanded, interactive cells) in Day/Night and accessibility configurations where applicable; a new prompt, banner, sheet, or conditional state with no gallery state is red. Use invented real-shaped data and native-resolution real-device or simulator captures, opened by the judge — never unchanged demo PNGs or builder self-report. For voice/glasses/HUD/copy surfaces, pair captures with the matching real-world corpus or probe (accents, noise, backchannels, line-length/HUD, privacy) and a denominator. A failed journey returns to `cd-frame` or skeleton first; never waive it with a screenshot or prose.

## Step 3: pick the stage and the owners

```
[audit] -> cd-frame (needs · content · structure) -> cd-mock (skeleton · mock/lab · react · bless)
        -> cd-build (ce-work + bound skills + gates + try) -> cd-eye (evidence first) -> cd-compound
```

| Need | Owner |
| --- | --- |
| an existing screen, before any plan: atlas, usability pass, evidence | `$HOME/.gemini/config/plugins/compound-design/skills/cd-eye/SKILL.md` |
| unclear job, scope, words, row faces, where it lives | `$HOME/.gemini/config/plugins/compound-design/skills/cd-frame/SKILL.md` |
| grey layout, mock or interactive lab, reaction loop, bless | `$HOME/.gemini/config/plugins/compound-design/skills/cd-mock/SKILL.md` |
| building from a blessed mock, design gates, post-build try | `$HOME/.gemini/config/plugins/compound-design/skills/cd-build/SKILL.md` |
| a pick or a stated rule to keep | `$HOME/.gemini/config/plugins/compound-design/skills/cd-compound/SKILL.md` |
| user-facing words | `profile.specialists.copy`, else `$HOME/.gemini/config/plugins/compound-design/skills/cd-copy/SKILL.md` |
| web composition and generic AI "tells" | `$HOME/.gemini/config/skills/ce-frontend-design/SKILL.md` |
| native composition and its gates | `profile.specialists.native` |

- **One copy per job:** Project specialists beat plugin copies. Never load two copies for one job or copy craft rules into stage skills.
- **Project rules govern specialist advice:** General motion/CSS advice never overrides project rules.
- **An audit is not a mandate to redesign:** Narrow fixes on framed screens go straight to their specialist and verification.
- **Models come from the profile:** Dispatch subagents with `profile.models.<role>` (`captures`, `judgment`, `eye`, `visual_craft`, `mechanical`), else schema default or session model, and state which ran.

## The joints with compound-engineering

- **Front:** `cd-frame` and `cd-mock` run before `ce-plan`. Design decides what; ce plans how.
- **Build & Gate:** `cd-build` is `ce-work` plus bound skills; design gates arm beside code gates, never instead of them.
- **Back:** `cd-compound` writes picks (personal picks need no extra confirm; project rules follow `profile.consent`). Never route around ce.
