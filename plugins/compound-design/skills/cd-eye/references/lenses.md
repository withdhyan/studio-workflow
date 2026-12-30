# The lenses and their rule ids

Every finding cites exactly one rule id. A rule id comes from one of three places, and nowhere else:

1. the project rules (`.cd/rules.md`, one bullet per rule),
2. the personal taste file (its `id` fields),
3. this file: every bullet below that starts with a back-quoted id.

The validator (`eye/eye-check.mjs`) reads the ids of this file from those bullets. An id here never changes once
written; retire one by marking it "(retired)" in its text, never by reusing it. When a project or taste rule says the
same thing as a lens rule, cite the more specific one: project, then personal, then lens.

## Severity (all lenses)

| | Meaning | Example |
| --- | --- | --- |
| 0 | not a problem on this evidence | a preference with no rule behind it: do not report it |
| 1 | cosmetic: fix when the screen is touched | a 2 px misalignment visible only at one size |
| 2 | minor: slows or confuses, the user recovers | a label that needs a second read |
| 3 | major: the user fails or errs at a top job, or a stated rule is broken | a destructive act with no undo; a broken taste rule; a control whose label is clipped so far it cannot be read ("searc…", "ri…") |
| 4 | blocker: the job cannot be done, or the screen is unreadable or unusable | text that cannot be read; content cut off with no way to reach it |

A broken project or taste rule is at least 2, and 3 when it sits on a top job. Report 0 never; report 1 only when
the evidence is plain and the fix is small.

## What counts as a finding

- It names something **on a capture** (a cell id from the manifest) or **in a check output** (an id in `checks.json`).
  If you cannot point at the pixel or the line, it is not a finding.
- It breaks a **rule with an id**. A taste you cannot tie to a rule is not a finding; it may be a note in "keep" or
  nothing.
- **Absence is a finding only when the atlas planned the state.** A missing empty, error or loading state is
  reported only for a route or screen whose atlas row names that state (and its capture shows it is missing or
  wrong). A state the atlas marks "n/a, because ..." is not a finding. A state the atlas does not name is a
  coverage note at most, never a finding. A planned state that renders blank is a finding even when its act is
  visible elsewhere on the screen. Silence, filler and one-home rules never cancel a planned state: an empty state
  that names what is missing and offers the one act that fills it is content, not filler. When the rules pull
  apart, report `flows-empty` and name the quiet form in the fix (one line of content and the act, no welcome, no
  hint).
- **One defect, one finding.** The same defect on three devices is one finding citing the clearest cell.
- **Restraint is part of the eye.** On a page that follows its rules, the right report is no findings, plus what to
  keep. Do not fill a quota.

## Deterministic tier (written by `eye-check.mjs det`; only this tier can fail a unit)

- `a11y-contrast`: text contrast below WCAG AA (axe `color-contrast` on web; `textContrastGuideline` or the XCUITest
  contrast audit on native). Severity from axe impact, else 3.
- `a11y-axe`: any other axe violation on a captured cell. Severity from axe impact.
- `a11y-labels`: a native control with no label, no role (VoiceOver does not say "button"), a duplicate label, or an
  unnamed image (the semantics tree; `labeledTapTargetGuideline` counts under targets).
- `a11y-targets`: a native tap target under 44 by 44 pt, at the default size or at AX5 (`iOSTapTargetGuideline`; 48 dp when the profile asks for
  Android), or a tap target with no label.
- `a11y-textscale`: overflow or a render error at text scale 2.0, or 3.1 with Bold Text (iOS AX5), or at the default scale.
- `a11y-keyboard`: Tab misses a visible action, goes out of reading order, Shift-Tab does not step back, focus draws
  nothing, or Esc does not close a sheet, dialog or a layer the project marks dismissible.
- `a11y-motion`: something keeps animating after the screen settles with Reduce Motion on (an indeterminate
  progress indicator is severity 1).
- `a11y-tier-missing`: a surface has no accessibility tier, or the tier left a planned row unchecked, stale or
  partial. Severity 4: the run cannot claim a11y is clean.
- `a11y-contrast-apca`: dark-mode or high-polarity text fails APCA perceptual contrast (`|Lc| < 60` body, `< 45` large/UI).
- `a11y-focus-obscured`: WCAG 2.2 SC 2.4.11 — focused element is hidden or covered by sticky/floating chrome.
- `a11y-target-min-web`: WCAG 2.2 SC 2.5.8 — interactive web target under `24x24` CSS px without spacing exemption.
- `perf-inp-loaf`: web interaction exceeds CWV `INP > 200ms` or triggers Long Animation Frames (`LoAF > 50ms`).

**Every surface has an a11y tier** (`eye/a11y.mjs`): web is axe on every captured cell; a native surface names its
tier in `profile.a11y.native` (`flutter`: the seeded `cd_a11y.dart` harness over every atlas row; `xcui`: the
XCUITest audit). The coverage gate holds one row per atlas row per surface for it, and the device-only checks
(VoiceOver walk, XCUITest audit, hardware keyboard) as `pending-device` rows until a device run records them. A
surface with no tier is an open coverage row, never a pass.
- `tokens-color`: a color value in the served HTML or CSS that is not a color token.
- `tokens-spacing`: a margin, padding or gap value that is not on the tokens' spacing scale.
- `check-failed`: one of the profile's checks exited non-zero.

The lenses below never re-report these; they may cite them as the reason for a related finding.

## usability (Nielsen's ten)

- `nielsen-1`: visibility of system status. The screen shows what is happening, in time, in the form the project
  allows (a project or taste rule may require a dot over a word: cite that rule instead).
- `nielsen-2`: match with the real world. The user's words, the user's order; no system vocabulary on the face.
- `nielsen-3`: user control and freedom. Every act has a way back: undo, cancel, back. A destructive act with no
  way back is at least 3.
- `nielsen-4`: consistency and standards. One name, one look and one place for one thing, across the screens.
- `nielsen-5`: error prevention. The design makes the error hard to make (reversible acts, constraints), not
  warned against after.
- `nielsen-6`: recognition over recall. What the user needs is on the screen, not remembered from another one.
- `nielsen-7`: flexibility and efficiency. The frequent job is the short path.
- `nielsen-8`: aesthetic and minimal design. Nothing on the screen competes with the job without earning its place.
- `nielsen-9`: help users recognize, diagnose and recover from errors. An error says what happened and the way out,
  in plain words.
- `nielsen-10`: help and documentation. Needed only where the act cannot be read from its form; text that explains
  an act is usually a design failure (see `copy-explains-act`).

## ia (information architecture and findability)

- `ia-row-face`: two rows or cards with different subjects share one face (same title, same leading words, same
  icon), so the user cannot tell them apart at a glance.
- `ia-where-it-lives`: an item sits where the user would not look for it, or one kind of item lives in two places.
- `ia-grouping`: a list is grouped or ordered by a rule the user cannot see.
- `ia-hierarchy`: the most important thing on the screen is not the most prominent.
- `ia-duplicate-control`: two identical controls or actions (e.g. duplicate `+` buttons) visible simultaneously on the same surface.

## copy

- `copy-explains-act`: a caption, hint or helper line says what a control does. The control should read by its
  form; the words belong in the accessibility label.
- `copy-plain`: a word the user would not use (a system term, an id, a raw value) on the face of the screen.
- `copy-filler`: words that carry nothing: "Welcome!", "Here you can ...", a status line that says all is fine.
- `copy-consistency`: one thing named two ways on the same screen or flow.

## flows (standard flows; each only when the atlas plans its state)

- `flows-first-run`: the first-run state is blank, broken or asks for what the system could infer.
- `flows-empty`: the empty state is missing (a blank region, a header over nothing) or gives no way forward. A
  visible add control elsewhere does not excuse a blank planned state.
- `flows-loading`: the loading state jumps, flashes or hides what is already known.
- `flows-error`: the error state is missing, raw, or has no way out.
- `flows-offline`: the offline state loses work or does not say what still works.
- `flows-create`: creating an item takes more steps than its fields need.
- `flows-edit`: editing loses context or cannot be cancelled.
- `flows-delete-undo`: a delete has no undo, or guards itself with an "are you sure?" dialog instead of being
  reversible.
- `flows-find`: an item the user has made cannot be found again from where they would look.
- `flows-back`: back does not return to where the user came from, with its state.
- `flows-share`: sharing is missing where the job needs it, or exposes more than the item.
- `flows-settings`: a setting the user needs is missing or buried.
- `flows-a11y`: the flow cannot be done by keyboard or screen reader end to end (a step that only a gesture
  reaches, focus lost after a sheet closes). Single-control defects are the deterministic a11y ids; cite this one
  for the flow-level break, from a capture or a keyboard result.
- `flows-drag-fallback`: WCAG 2.2 SC 2.5.7 — a drag, swipe, or long-press act lacks a single-pointer (1-tap) alternative.

## layout

- `layout-clip`: content is cut off at a planned size (text clipped mid-word, a row cut at the edge) with no way to
  reach it.
- `layout-overflow`: the page scrolls sideways, or an element spills outside its container, at a planned size.
- `layout-target`: a touch target under 44 by 44 points at a touch size.
- `layout-alignment`: elements that belong to one column or row do not line up.

## tells (generic AI-made tells; the web composition specialist holds the full list)

- `tells-generic`: the screen looks like a template: purple gradients, emoji as icons, centred hero over cards,
  shadows and rounding on everything, decoration with no job.
- `tells-filler-ui`: badges, counters, sparkles or "AI" marks with no job on the screen.

## magic (opt in: only when the profile's lenses list "magic")

- `magic-waiting`: the user waits for something the system could have done or known already.
- `magic-asking-twice`: the screen asks for something the user has already said (here, or in their taste or the
  project rules).
- `magic-explaining`: the screen needs words to be understood.
- `magic-taps`: the top job spends more taps than it needs.

The magic block in the report scores each top job 0 to 10 on these four, with one reason, and names the one change
that would lift any score under 6.

## Not yet in this version

- parity (mock against build, by device) and motion (review from frames) arrive with their own engines. Until then
  the project's own harness serves them, and the eye reports neither.
