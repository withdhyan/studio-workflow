---
disable-model-invocation: true
name: cd-compound
description: >-
  Compound design learning stage: takes the user's pick (an options choice, a bless, or a stated rule such as
  "never do X") and routes it to the right layer, personal taste or the project's rules, so no later run asks it
  again. Use after a pick, a bless or a stated rule, or when cd routes here.
---
# cd-compound: the pick goes to the right layer

## Step 0: the guard (always first)

```
node "$HOME/.gemini/config/plugins/compound-design/scripts/project-cd.mjs"
```

`go`: continue. `stop <where> <path>`: not an error, do not retry; hand off to the cd at `<path>`, stop.

**Product Spine:** never edit the Spine directly. Append proposed learnings to the capped
evidence inbox, batched into 1 before/after release card for user approval.
Refuse any other Spine write; see `../../references/product-spine.md`.

## 1. What counts (Counterfactual Bar)

- **Write now:** An explicit pick (options choice, bless, or stated rule like `"never do X"`) passing `ce-compound`'s counterfactual bar: persist only if removing it would plausibly recur the defect.
- **Do not write:** Review remarks (`"too dense"`): keep verbatim in the session doc. A bless with a note writes the bless; the note stays a reaction unless it states a rule.

## 2. Which layer

- Names no project token, surface, or component -> **personal taste** (`cd` step 1).
- Names one -> **project rules** (`profile.rules`, else `.cd/rules.md`).
- Fits both -> ask once via `ask_question`, and save the answer as a routing example.

A rule is one plain sentence + how the eye checks it, `scope` (`all`, `web`, `ios`), and `source` (date, kind, ref). Never store names, health, money, or third parties (privacy-term matches are refused).

## 3. Consent & precedence

- **Personal:** The pick is consent; add no extra confirm.
- **Project:** Follow `profile.consent` (`commit` = ordinary diff; any other value hands the rule to that path unchanged). Project rules beat personal rules on the same check.

## 4. The writer & periodic audit

Use `eye/layers.mjs` (never hand-edit). Calls print JSON and exit 1 on refusal: report it in one line and stop; never reword to dodge checks:

```
node "$HOME/.gemini/config/plugins/compound-design/eye/layers.mjs" add-pick --layer personal|project --rule "<one sentence>" \
  --check "<how the eye tests it>" [--scope all|web|ios] [--kind pick|override|seed|reaction] \
  [--ref "<decision id or dated quote>"] [--supersedes <rule id>] [--project <dir>] \
  --taste-option '${user_config.taste_path}' --terms-option '${user_config.privacy_terms}'
```

Keep install options in single quotes. `personal` appends and commits in the taste folder's local git repo (`--supersedes` retires old rules). Periodically audit `~/.cd/taste.json`; offer retire/keep of superseded or zero-catch rules via `ask_question`.
