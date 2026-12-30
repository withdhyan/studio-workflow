---
disable-model-invocation: true
name: cd-init
description: >-
  Seeds compound design in a project once: reads the project's CLAUDE.md, pages and stylesheets and writes
  .cd/profile.json and .cd/rules.md with no questions. Never overwrites. Use the first time cd runs in a project
  with no .cd/profile.json, or when the user asks to set cd up.
---
# cd-init: seed a project once

## Step 0: the guard (always first)

```
node "$HOME/.gemini/config/plugins/compound-design/scripts/project-cd.mjs"
```

`go`: continue. `stop <where> <path>`: not an error, do not retry. Hand the request to the project's own cd at
`<path>` and stop here.

## 1. Run it

```
node "$HOME/.gemini/config/plugins/compound-design/eye/layers.mjs" init [<project dir>]
```

It prints JSON: `wrote`, `skipped`, `questions`.

- **The project has a CLAUDE.md: 0 questions.** The profile comes from what is on disk: the surface (a web site or
  an Xcode project), the routes (page permalinks), a build command (Jekyll), the three default device sizes, the
  project's own `verify` scripts as checks, and a DTCG tokens file when one exists. An ios surface gets its a11y
  tier: a Flutter app (pubspec.yaml naming the flutter sdk, at the root or one level down) gets
  `"a11y": {"native": "flutter", ...}` and the harness seeded at `<app>/test/cd_a11y/cd_a11y.dart`; a native iOS
  app gets `"native": "xcui"` and `.cd/a11y/CdA11yAuditTests.swift`. `.cd/rules.md` starts as a
  header; the styling and copy rules in CLAUDE.md stay there until the eye should test one.
- **No CLAUDE.md: at most 3 questions.** The JSON comes back with `questions` and nothing is written. Ask them
  (surface, how it is built or served, the routes that matter), then write `.cd/profile.json` by hand to
  `$HOME/.gemini/config/plugins/compound-design/profiles/profile.schema.json` and check it with `node "$HOME/.gemini/config/plugins/compound-design/eye/layers.mjs" validate-profile <file>`.
- **Never overwrites.** An existing `.cd/profile.json` or `.cd/rules.md` comes back under `skipped`. The a11y
  harness is still seeded as a new file when missing; when the existing profile has no `a11y` field, `todo` says
  the one line to add (until then the ios surface's coverage gate stays shut), and the atlas test to write.

## 2. Then

1. Say in one line what was written and what was skipped.
2. Run `$HOME/.gemini/config/plugins/compound-design/capture/setup.sh` when it exists (it installs only into `~/.cache/cd`, never into the
   project). Before the capture unit lands, say that capture setup is not installed yet and go on.
3. Leave the files for the session to commit. Write nothing to the project's committed settings.
