---
disable-model-invocation: true
name: cd-frame
description: >-
  Compound design framing stage: needs, content, then structure (information architecture), before any pixels.
  Use for a new screen or a reworked flow, when the job, the words, the row faces or where a thing lives are not
  settled, or when cd routes here. Ends with the user's IA pick. Not for a copy tweak on a framed screen.
---
# cd-frame: needs, content, structure

Three stages in order, each written to the session doc and gating the next: needs, content, structure, then skeleton (`cd-mock`). None starts without the one before.

## Step 0: the guard (always first)

```
node "$HOME/.gemini/config/plugins/compound-design/scripts/project-cd.mjs"
```

`go`: continue. `stop <where> <path>`: not an error, do not retry; hand off to the cd at `<path>`, stop.

Unless `cd` already did this run, read the layers per step 1 of `../cd/SKILL.md`.

**Product Spine:** read `spinePath` from `.product/profile.json` and follow `../../references/product-spine.md`.
Hold at most `2` active bets; park the rest under `Not Now`.
Fail closed: if a named Spine is missing or unreadable, stop and say so.

## Session doc

One file per piece of work: the path in project rules, else `docs/design/sessions/<date>-<slug>.md`. Examples and payloads are invented, real-shaped; never private live data.

## 1. Needs (strategy, probes, benchmark, scope)

- **Jobs:** The user's top jobs in their own words (at most `3`).
- **Problem:** One statement citing the principle it rests on.
- **Venture into the Unknown (3 divergent probes before converging):**
  1. *Escape hatch:* what forces leaving the app 30 s before, during, or after this flow?
  2. *Other-actor experience:* how does a second person or agent find and act without outside coordination?
  3. *Missing affordance:* what 1 unasked detail turns "works" into effortless?
- **Visual Leading-App Benchmark (any interactive/visual surface):**
  1. Inspect `3–5` leading apps in this exact domain (Apple native, Linear, Things, Raycast, Stripe); note `1` structural win each.
  2. **Spatial reservation:** Fix chrome/control slots so first signal renders without layout jumps.
  3. **Explicit FSM & Slot Morphing:** State the FSM for every control and surface (`idle -> active -> loading -> done/error`). Prefer morphing a slot (mic <-> close, pill <-> card) over extra boxes or close buttons; rank controls into `Primary`, `Secondary (icon-only)`, and `Gesture-tucked metadata` (e.g. timestamps).
  4. **Cognitive-load scan:** Conclusion first, `<= 2`-line chunks, zero competing primary actions, resolved/approved transient states out of chrome.
  5. **2-tier DTCG token translation:** Map visual choices strictly to semantic tokens (Day + Night), zero raw literals.
- **Domain Taxonomy & Existing-UX Parity (before converging):**
  - *Polymorphic coverage:* Before fixing a closed (`<= 12`) primitive catalog, audit all planned/past use cases (approvals, alerts, commerce, travel, media, status) so primitives cover the real domain, not 2–3 demo cards.
  - *Parity inventory (redesigns):* Mark every existing interaction (status unfurls, error indicators, exit paths) `preserved` or `explicitly replaced`; nothing drops silently.
- **Scope:** In, out, applicable states (`profile.states`, else name or mark `"n/a, because"`: first run, empty, loading, error, offline/queued, create, edit, delete with undo, find, back/dismiss, share, settings, accessibility). *(Screen audits and post-build Needs walks: `cd-eye`, `cd-build`.)*

## 2. Content (the real words, before any screen)

Entry: top jobs + real payload shape. Per screen, write:
- a **priority guide** (ranked, not equal weight);
- every user-facing string, scored by `profile.specialists.copy` (else `cd-copy`);
- **every list item's row face** (subject, never kind alone) and every act's accessibility label.

**Findability gate (on the content sheet before IA hides it):** Different subjects never share a face. Test with `>= 3` rows of the same kind and different subjects. A stand-in line is allowed only while data lacks a summary, naming the field that retires it.

## 3. Structure (where it lives, before any screen)

Entry: where it lives, its name, how the user reaches it, what it moves or replaces.
1. **IA map:** One picture: location, paths in, neighbours, what it replaces.
2. **Flow map:** Each top job and its names; the findability gate holds in every list/stack.

**Exit: the user's IA pick (via host blocking question tool `ask_question`, never plain-text A/B lists).**
- One options round, at most `3` options, one picture each: each says **where** it puts the thing (not just look), Option A is the user's literal words, and your recommendation is marked.
- A look-only round before place is picked returns here. A note drafts the next round. Send the pick to `cd-compound`.
- A flow inside one screen only checks the map still holds; no pick.
