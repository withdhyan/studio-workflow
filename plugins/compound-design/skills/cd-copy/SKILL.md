---
disable-model-invocation: true
name: cd-copy
description: >-
  Generic copy scorecard for user-facing strings: plain verbs, per-word cuts, silence by default, honest numbers,
  no text that explains an act. Use before committing any change to user-facing words when the project names no
  copy skill of its own. The project's profile or rules add the voice.
---
# cd-copy: words that earn their place

This skill holds no voice. The project's rules (or its own copy skill, `profile.specialists.copy`, which then wins) set persona, case, and tone. `cd-copy` is the shared scorecard every voice extends.

## Step 0: the guard (always first)

```
node "$HOME/.gemini/config/plugins/compound-design/scripts/project-cd.mjs"
```

`go`: continue. `stop <where> <path>`: not an error, do not retry. Hand the request to the project's own cd at `<path>`, which names the project's copy skill, and stop here.

## Step 1: resolve project copy specialist

Read `<project>/.cd/profile.json` if present. If `specialists.copy` lists entries:
- Relative path `<spec>` -> read `<project>/<spec>`.
- Bare skill name `<spec>` (other than `cd-copy`) -> read the first existing file among `<project>/.agents/skills/<spec>/SKILL.md`, `$HOME/.gemini/config/skills/<spec>/SKILL.md`, or `<project>/.claude/skills/<spec>/SKILL.md`.
- That specialist sets persona, case, and voice; apply the shared scorecard below alongside it.

## Three grains, coarse to fine

1. **Silence:** A sentence that changes nothing for the reader is not rendered.
2. **No tautology:** Cut a predicate that adds nothing.
3. **Per word:** Cut any word whose removal costs no meaning ("in order to" -> "to"). Prefer a precise noun over adjective + noun, a strong verb over verb + adverb, the user's word over a category word. Precision first, then brevity.

## Patterns

- **Acts & options:** Plain verbs a thumb can choose ("save", "undo", "send it"), never enum names. Contrastive options show `verb + 1-line consequence`. Multi-step acts (`2+` steps) use a numbered list; 1 step is a sentence.
- **Errors:** What failed, then what is being done or what only the reader can do.
- **Empty states:** What the silence means and the one act that changes it, or nothing at all.
- **Uncertainty & time:** Name uncertainty plainly ("not enough data yet"). Express time in real units (`~8 min`, `by oct`), never `"soon"`.
- **Asks & answers:** Asks name the act wanted and prefer a one-tap answer. Answers put conclusion first; a number with its denominator beats an adjective.

## Scorecard (run before every commit touching user-facing strings)

1. Read aloud: would a sharp, terse person say it to a peer?
2. Template key, raw id, long float, enum name, or truncated fragment visible? Fail.
3. Does every rate-implying count carry its denominator?
4. Performed emotion (praise, urgency, exclamation)? Fail.
5. Would deleting the string change what the reader does next? If not, delete it.
6. Do machine consumers still receive structured fields while the sentence goes to screen?
7. Per-word cut: any word to delete or swap for a shorter exact one? Fix it.
8. Text explaining an act or standing in for a button? Fail. Acts read by form (icon, placement, motion); words live in the accessibility label. Critical acts are real controls.
9. Numbers: at most 2 meaningful digits on screen (`0.67`, `7h 40m`, `3/7`); raw value stays in data.

## Where copy is fixed

Composers own copy; views render it. Fix strings where composed, never by patching views.
