# compound-design (cd)

Private Claude Code plugin: make any screen better. Captures the screens, finds what is wrong as evidence, fixes it in your taste.
This is v0.1.0, unit U1: the repo, the manifests, three ported specialists and the privacy hook. No remote; do not push.

## Try it on a scratch project (never user scope in this phase)

```
claude --plugin-dir ~/ai/cd                      # one session
claude plugin marketplace add ~/ai/cd            # then install with -s local
claude plugin install compound-design@compound-design -s local
```

Skills show as `compound-design:<name>`.

## Update

Edit, bump `version` in `.claude-plugin/plugin.json` and the marketplace entry, then
`claude plugin validate ~/ai/cd`, `claude plugin marketplace update compound-design`,
`claude plugin update compound-design@compound-design`, restart open sessions.

## Layers

- Personal taste: `~/.cd/taste.json` (override `CD_TASTE_PATH`). Never in this repo.
- Project: `<repo>/.cd/profile.json`, `rules.md`.
- Evidence: `~/.cache/cd/evidence/` (never in git).

## Privacy hook

`git config core.hooksPath scripts/githooks`. It reads `CD_PRIVACY_HOST` and `CD_PRIVACY_TERMS` from the environment
(`CD_PRIVACY_STRICT=1` refuses when either is missing) and scans `tests/fixtures/`, `evals/` and `profiles/example/`.
The repo holds no host and no personal path.

## Capture (U4)

`capture/setup.sh` once (pinned playwright 1.55.0, axe and chromium in `~/.cache/cd`; Node 18+).

- Web: `node capture/web.mjs --profile .cd/profile.json --project . [--build]`. Every route x device x state cell gets a
  PNG, an axe JSON and a manifest entry in `~/.cache/cd/evidence/<project>/<run>/`. Only 127.0.0.1 (and the profile's
  font hosts) is reachable; blocked requests are listed in the manifest. No Brave or Chrome fallback.
- iOS: `capture/ios.sh --profile ... --sim <shared sim> --app <App.app> --state screen.state | --all`. Always a private
  clone, erased, hook-cleared, deleted on exit. Refuses a shared sim, launch args outside the profile's invented sets,
  a declared backend with no `pre_launch_hook`, and the booted-simulator cap.
- `capture/manifest.mjs validate <manifest.json>`, `capture/sheet.py --manifest ... --out sheet.png`,
  `eye/tokens.mjs <dtcg-file | k-doctrine:path>`.

## The a11y tier (every surface, never silent)

`eye/a11y.mjs`. Web: axe per captured cell. Native: `profile.a11y.native` = `flutter` (`a11y/flutter/cd_a11y.dart`,
seeded by cd-init into the app: labels and roles, 44 pt targets, contrast, text scale 2.0 / 3.1, Tab / Shift-Tab /
Esc with visible focus, Reduce Motion, per atlas row) or `xcui` (`a11y/ios/CdA11yAuditTests.swift`,
`performAccessibilityAudit`). `eye-check.mjs a11y --project .` prints every row. A surface with no tier, a row with
no result, a stale or partial result, or a drifted harness is an open coverage row and an `a11y-tier-missing`
finding. VoiceOver, the XCUITest audit and the hardware keyboard stay `pending-device` until `<results>/device.json`
records them.

## Tests

`node --test tests/`. The Flutter harness's own check (`tests/flutter/`, invented widgets) runs with
`CD_FLUTTER_SELFTEST=1 node --test tests/a11y-flutter.test.mjs` (needs `flutter` on PATH; one light `flutter test`).

## Specialists


## The receipt guard (U6)

`hooks/hooks.json` arms `hooks/receipt-guard.mjs` on Stop and SubagentStop. In a session where the eye ran, a reply
whose FINDINGS block does not begin with a receipt that a passing `eye-check.mjs validate` printed in this session
(or that lists a different count) is refused, with the two fixes. `- none (validator did not pass: <reason>)` always
passes. It arms only on an eye run (a cd-eye Skill call, `node .../eye-check.mjs <cmd>`, the slash command) in the
current turn, refuses at most once (`stop_hook_active` passes), and never judges a SubagentStop without its own transcript.
The header is `FINDINGS` in any case (a heading or bold allowed) followed by nothing or by the receipt. A transcript
that never names the eye is not parsed: 0.28 s on a 124 MB transcript, 2026-10-14.
