# State of the app

An honest read of where NotesApp stands, written 2026-12-23 against `main` at
`0eb2638`. Weighted toward one question: **what stops someone who is not you
from succeeding with this?** That lens is deliberate — the decision to open the
app to other users is what makes most of the gaps below matter.

Numbers are from the tree at that commit: 60 source files / 14,403 lines,
49 test files / 11,018 lines, 625 unit tests and 139 end-to-end tests.

---

## Working well

**The service boundary is real, not aspirational.** `src/lib/services/index.ts`
is the only door to data, it documents its own reasoning, and the UI respects
it — no component reaches into `lib/db`. This is why moving to a server is a
decision rather than a rewrite. Most projects this size have already leaked
their storage engine into their views.

**The tests assert behaviour, not implementation.** A roughly 0.76:1 test-to-
source ratio, and more to the point, the right kind: four branches were merged
in one afternoon and the suite proved within minutes that nothing had broken.
That property is worth more than the ratio.

**The entity machinery is the actual product.** Type inference, learning from
corrections, mention indexing, the map that builds itself. Nothing else does
this, and it is what a session-recording feature would compound.

**Comments explain why, not what.** The drag-and-drop header, the service seam,
the drag-shield rationale in `sort-preview.tsx`. Decisions can be reconstructed
instead of re-derived.

**The recent interaction polish holds up.** Drag preview, FLIP slides,
reduced-motion handling, keyboard paths.

---

## What stops a stranger

Ranked by how badly each one costs a new user's trust.

### 1. Desktop only

Zero responsive utilities (`sm:` / `md:` / `lg:`) anywhere in `src/components`.
The sidebar is a fixed `w-64`. A GM at a table is plausibly on a tablet or a
phone, and today that is unusable rather than merely cramped.

This is the largest piece of real work on the list and the one that most
directly decides who can use the app.

### 2. Data can vanish silently

No `navigator.storage.persist()`, no eviction warning, no backup prompt.
Browsers evict IndexedDB under storage pressure, and for a local-first app that
is the existential failure: a GM loses a campaign and there is no copy
anywhere. `exportCampaign` exists and works, but it lives in a File menu a new
user has no reason to open.

### 3. One campaign, permanently "Untitled Campaign"

No `createCampaign` or `listCampaigns` in the UI, and no rename. A GM running
two games cannot. Everyone's app is also called the same thing, which reads as
unfinished the moment it is seen by anyone else.

### 4. A render error blanks the whole app

No error boundary anywhere in the tree. One thrown error in render gives a
white screen — and to a user whose data exists only in that browser, a white
screen reads as "I have lost everything", whether or not that is true.

### 5. No onboarding

A new user lands in an empty campaign with twelve sections and no hint of the
core loop: write, highlight a name, create an entity, watch the map build
itself. The best thing the app does is invisible until someone explains it.

### 6. Nothing is virtualised

Every note and entity renders at once. Fine at fifty. Unknown at five thousand,
and there is no test that would say — the one performance test covers entity
recognition scan time, not list rendering.

### 7. Accessibility is half-built

58 `aria-label`s and 23 roles is genuine effort. But there is exactly one live
region in the codebase and it is in `UndoToast`, there are zero `tabIndex`
usages, and the Alt+arrow section reordering announces nothing — so the one
path built specifically for people not using a mouse gives no feedback.

---

## Maintainability note

Not user-facing, but worth watching: `GraphView.tsx` is 1,051 lines with 32
hooks. It is the only file that has drifted past what fits on one screen, and
it is where new graph features keep landing.

---

## The pattern worth noticing

Items 2, 3, 4 and 5 are all *absent* things rather than broken things. That is
exactly why none of the 764 tests catch them: a test suite checks that what
exists behaves, and says nothing about what was never built. Every one of them
would be caught in thirty seconds by watching one unfamiliar person try to use
the app.

## Rough order, by value per hour

- **2 and 4 together**: roughly an afternoon, and they remove the two ways a
  user loses faith permanently.
- **3**: a weekend.
- **5**: small, once there is something to onboard *into* (so after 3).
- **1**: the big one, and the one that actually opens the door.
- **6 and 7**: real, but they bite later than the rest.

---

## Deliberately parked

- **Mini-Jira / general project management.** Considered and dropped: it
  competes head-on with free, excellent incumbents and uses none of the entity
  machinery. The strong version of the idea — tasks that attach to canon
  entities — stays open.
- **Session recording to notes.** Parked, not rejected. It is the strongest
  feature on the table because it compounds everything already built, and the
  campaign canon doubles as a vocabulary list for biasing transcription of
  invented proper nouns. It forces the same local-first-or-service decision
  that a multi-user app does.
