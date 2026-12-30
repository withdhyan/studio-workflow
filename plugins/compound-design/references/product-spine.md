# Product Spine

The one living page that says why the product exists and what is being bet on now. Read it on demand.
`.product/profile.json` names it in `spinePath`. The founder owns it. Agents read it and propose changes.

## The four parts

### 1. Business Trajectory & Why Now
Where the business is heading, what changed that makes this the moment, and what would make us stop.

### 2. Human Psychology & Medium Physics
What the person feels and fears at the moment of use, and what the medium allows (screen, touch, voice, time).
Apply Dieter Rams restraint: as little design as possible, nothing that does not serve the job.

### 3. Living Reference Canon
- **Reference clips:** short captures of the behaviour to match, each with one line on why.
- **Case Law:** settled calls with date and reason, at most `20`. A new one replaces a weaker one.
- **Friction Log:** observed snags from real use, not opinions.

### 4. Active Bets
- At most `2` active bets (`## Active Bets`, one top-level bullet each).
- Each has a fixed appetite (time we are willing to spend) that does not stretch.
- Everything else sits under `## Not Now`. A third bet waits there until one moves out.
- Each product sets its own **Evidence Ladder**: what counts as weak, fair and strong proof that a bet works.

```
## Active Bets
- <bet> | appetite: <time> | next rung: <evidence>

## Not Now
- <idea> | why it waits
```

## How to work from it

- **Creative Selection (Apple):** for a tricky interaction, make 2–3 rough working variations in `cd-mock`,
  try them, pick one, then polish only that one.
- **Diagnose, not prescribe (Pixar):** feedback names what fails and for whom. The maker chooses the fix.

## Evidence Inbox

Learnings reach the Spine only through the founder.

1. `cd-compound` appends a proposed update (claim, evidence, part it touches) to the evidence inbox:
   `inboxDir` in the profile, else `.product/evidence-inbox/`. It lives outside the Spine.
2. The inbox is capped at `10` open entries. When full, stop adding and raise the release card.
3. Entries are batched into 1 release card showing before and after. The founder approves or rejects.
4. Agents never edit the Spine directly. Check each write with `checkEvidenceInboxWrite`
   (`scripts/checks/instruction-budget.mjs` in founder-kit).

## When to stop

Fail closed. Refuse the write, and say why, if the target is the Spine, is outside the evidence inbox, or cannot
be resolved. Refuse a third bet: hold at most 2 active bets. If the Spine is missing, say so; do not invent one.
