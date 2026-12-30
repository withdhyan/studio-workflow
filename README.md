# Studio Workflow (CE + CD + Founder Kit)

A local-first, proof-driven agent workflow for **Antigravity** and **Claude Code CLI** on macOS / Linux:

```text
Product Spine -> ce-brainstorm / cd-frame -> cd-mock + cd-eye -> ce-plan (Tier 1 + Tier 2)
  -> ce-work (worktree + red-green + mutate) -> independent Claude judge -> ce-compound (shift left)
```

## What's Included

1. **`plugins/compound-engineering` (CE, adapted from EveryInc MIT v3.37.1):** `ce-brainstorm`, `ce-plan`, `ce-work`, `ce-code-review`, `ce-debug`, `ce-compound`, `ce-pov`, `ce-simplify-code`.
   - *Adaptations over upstream v3.37.1:* Added the Intelligent Verification Contract section to `ce-plan` and pre-heavy environment preflight + proof-first verification discipline to `ce-work`. Original EveryInc MIT `LICENSE` is preserved in `plugins/compound-engineering/LICENSE`.
2. **`plugins/compound-design` (CD, v0.3.0, MIT):** `cd-frame`, `cd-mock` (single living prototype + Day/Night captures), `cd-eye` (visual judge), `cd-copy`, `cd-compound`, plus accessibility and capture helpers.
3. **`plugins/founder-kit` (Studio Rules & Proof Tools, v2.0.0, MIT):**
   - Portable engineering & reply-shape rules (`rules/AGENTS.md`)
   - **CLI proof tools (`scripts/checks/`):**
     - `red-check.mjs` — verifies a claimed test fails on base and passes on head
     - `arch-boundary-check.mjs` — enforces module import boundaries and file-size ratchets
     - `mutate.mjs` — lightweight mutation testing
     - `public-export-scan.mjs` — binary-aware and git-history-aware privacy/secrets scanner
   - **ESM check libraries (imported by project verification scripts & tests):**
     - `scripts/checks/domain-eval-check.mjs` — recomputes real-world AI quality & zero-miss safety metrics from saved per-item answers with ground-truth provenance and per-entry rollback/OFF way-back exemptions
     - `scripts/checks/file-layout-check.mjs` — flags newly added repo root clutter and duplicate canonical directories
     - `scripts/lib/product-profile.mjs` — validates `.product/profile.json`
     - `scripts/guards/plan-pass.mjs` & `scripts/guards/gate-mode.mjs` — plan tier, skip-switch, and brainstorm-skip helpers

## Important: Global Scope of Installed Rules & Hooks

Running `./install.sh` symlinks `founder-kit`, `compound-design`, and `compound-engineering` into `~/.gemini/config/plugins/`. Once Antigravity reloads, **the rules in `founder-kit` and hooks in `compound-design` apply across every workspace you open in Antigravity**.

- **Switch off `compound-design` hooks:** Remove or rename `~/.gemini/config/plugins/compound-design/hooks.json` (or unlink `compound-design`).
- **Switch off `founder-kit` plan gate:** Keep `plugins/founder-kit/plan-gate-mode.json` set to `{"mode":"log"}` (warning-only default).
- **Uninstall completely (removes symlinks only, leaves your data untouched):**
  ```bash
  cd ~/ai/studio-workflow && ./uninstall.sh
  ```

## Prerequisites

- **macOS (Apple Silicon or Intel) or Linux**
- **Node.js 22+** (required alongside Bun if you use Bun — all proof scripts and tests run on Node ESM + `node --test`)
  ```bash
  brew install node@22
  ```
- **Antigravity** (primary agent) + **Claude Code CLI** (independent adversarial judge)
- **Chrome / Chromium** (optional, for headless `cd-mock` Day/Night PNG captures)

## 1-Command Install

```bash
git clone <repo-url> ~/ai/studio-workflow
cd ~/ai/studio-workflow
./install.sh
```

What `install.sh` does:
- Verifies Node.js 22+ is available.
- Symlinks `founder-kit`, `compound-design`, and `compound-engineering` into `~/.gemini/config/plugins/`.
- Creates the independent-judge workspace `~/ai/claude-rechecks/{queue,pass,verdicts,redchecks,evidence}` (override with `FK_RECHECK_DIR`).
- Seeds a starter `~/.cd/taste-canon.json` if you don't have one yet.

## Per-Project Setup

In each repository you build with Studio, add:
1. `docs/product-spine.md` — mission, hard laws, active bets, and non-goals.
2. `.product/profile.json` — modules, allowed routes, signal-chain budget, ratchets, optional `domainEvals`, and optional `fileLayout`.
3. `.cd/rules.md` — project-specific UI/taste decisions.
