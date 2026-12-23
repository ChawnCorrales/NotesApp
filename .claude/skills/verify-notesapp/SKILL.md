---
name: verify-notesapp
description: Drive the real NotesApp in a browser to prove a change works — launch the dev server, exercise a user journey through the UI, and capture evidence. Use when a change needs proof beyond a passing test suite, when a reviewer asks "did you actually see it work", or before claiming a UI or persistence change is done.
---

# Verify NotesApp

NotesApp is a local-first campaign-notes app: a Next.js front end with no server
of its own and no login. Every piece of data lives in the browser's IndexedDB,
which is the single most important fact here. There is no API to curl and no
database to query — if you did not drive the UI, you did not verify anything.

Read this cold, mid-task, having never seen the app. Everything below is from
this repository, not an example.

## Launch

```bash
npm run dev          # Next dev server on http://localhost:3000
```

Ready means the page renders the shell, not that the port answers. Next serves
a port before the first compile finishes, so a request can arrive at a blank
document. Wait for the sidebar:

```
page.getByTestId("recent-notes")
```

The app needs no migrations, no seed data, no env vars and no auth. A fresh
browser profile opens an empty campaign, which is the state most journeys want.

**Preferred launch in Claude Code:** `preview_start {name: "notesapp"}`, which
is already configured in `.claude/launch.json`. Never start a dev server with
Bash; it outlives the turn.

**Isolation.** The dev server binds port 3000 and only one can hold it, but
that is not the isolation that matters: each Playwright browser context gets
its own IndexedDB, so parallel journeys do not see each other's data. The
browser pane is the exception — it keeps one profile, so a journey driven there
inherits whatever the last one left behind. Clear it, or drive through
Playwright, before trusting a "there is nothing here yet" assertion.

Teardown: `preview_stop {serverId}` for the id `preview_start` returned, or
stop the background task you started. Never kill node by name — this machine
runs other sessions.

## Doctor

One read-only check that answers "is this instance worth driving?":

```bash
curl -s -o /dev/null -w "%{http_code}" http://localhost:3000   # expect 200
```

Then confirm the shell actually rendered, by whichever driver you are using:

- **Playwright:** `await expect(page.getByTestId("recent-notes")).toBeVisible()`.
- **Browser pane:** `read_page {filter: "interactive"}` and look for the
  menubar (File/Edit/View/Insert), the sidebar sections, and the **Mind map**
  button. Do **not** search for a `data-testid` here — `find` and
  `read_page` walk the accessibility tree, so a testid matches nothing. This
  skill said otherwise until a run proved it wrong.

If the port answers but the shell is missing, the compile failed. Read the dev
server's output (`preview_logs`) before touching anything else — a Next
compile error shows there and nowhere in the page.

## Drive

The harness already exists: **Playwright**, 17 specs in `tests/e2e/`, and a
helper module written for exactly this. Use it before writing anything new.

```ts
import { openApp, createNote, typeInEditor, selectWordInEditor,
         createEntityFromTrailingWord, settle, mentions, content,
         backlink, openSidebarNote, readStore, liftOnto, dragOnto,
         SETTLE_MS } from "./helpers";
```

- `openApp(page)` — load and wait for the shell.
- `createNote(page, title)` / `openSidebarNote(page, title)`.
- `typeInEditor(page, text)` — types into the real contenteditable.
- `selectWordInEditor(page, word)` — a genuine text selection, which is what
  raises the selection menu.
- `readStore(page, storeName)` — reads IndexedDB from inside the page. **This
  is how you verify a side effect**, since nothing else can see the data.
- `settle(page)` — waits `SETTLE_MS` (1600ms). Entity recognition is debounced
  and saving more so; an assertion that does not settle first is a flake.

Prefer stable handles. There are 41 `data-testid` attributes in `src/`; find
them with `grep -rhoE 'data-testid="[^"]+"' src/`. Never drive by coordinates —
the one place that needs them is drag, and `liftOnto`/`dragOnto` already wrap it.

**To drive ad hoc rather than write a spec**, use the browser pane:
`read_page` for structure and refs, `computer` to click and type,
`javascript_tool` only to inspect. Keep in mind it shares one profile.

## Evidence

Write proofs to `verification/` at the repo root (gitignored). Name each run
`verification/<journey>-<UTC timestamp>/`.

Capture, per journey:

1. **The action** — a screenshot or the `read_page` tree at the moment of the
   interaction, not only the end state.
2. **The resulting UI** — what the user would now see.
3. **The side effect** — the IndexedDB rows, via `readStore`. A UI that shows
   the right thing while nothing persisted is the failure mode this app is
   most prone to, because every write is async and debounced.
4. **A reload** — for anything that claims to persist, reload and assert again.
   IndexedDB writes can be pending when the UI already looks settled.

Proof standards. Exercise the path a user takes: click the control, type in the
editor, drag the node. Never call a service function, seed the database
directly, or set React state to reach the end condition — `src/lib/services/`
is reachable from a test and proves nothing about the UI. Mocks are not
appropriate here; there is no external system to isolate.

## Cleanup

1. Stop only what you started, by its id (`preview_stop`, or the background
   task id). Never by process name.
2. Delete scratch notes and entities the run created **if** you drove the
   browser pane, since its profile persists. A Playwright context needs
   nothing — it is discarded with the browser.
3. Leave `verification/` alone. The evidence outlives the teardown; that is
   the point of it.

Confirm after cleanup that the evidence is still on disk. A cleanup that eats
the proof has failed.

## Helpers

This skill ships no scripts of its own. It deliberately leans on
`tests/e2e/helpers.ts`, which is maintained with the suite and therefore cannot
drift from the app the way a copy here would. Run a single journey with:

```bash
npx playwright test tests/e2e/<spec>.ts -g "<test name>"
```
