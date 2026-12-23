# Notes and the editor

Writing campaign notes. The foundation — if this is wrong, nothing else
matters, because every other feature reads what the editor wrote.

## Sub-features

- Creating a note and giving it a title.
- Typing into the body (a real contenteditable, TipTap/ProseMirror).
- Autosave, which is debounced.
- Reopening a note from the sidebar with its content intact.
- Search over note content.

## How to get to it (user POV)

The app opens on the shell with a sidebar listing recent notes. A new note
comes from the global create control; an existing one from its sidebar row.
There is no save button — the user types and leaves.

## Driving it with Playwright

```ts
await openApp(page);
await createNote(page, "Session 12");
await typeInEditor(page, "Kestrel met the harbourmaster at dawn.");
await settle(page);                       // autosave is debounced
await page.reload();
await openSidebarNote(page, "Session 12");
await expect(content(page)).toContainText("harbourmaster");
```

Handles: `recent-notes` (the sidebar list), `global-create` (new note),
`tab` (the open tabs).

Side effect to assert: `await readStore(page, "notes")` contains the note with
its body — not just that the editor displays it.

## Gotchas

- **Autosave is debounced.** Asserting straight after `typeInEditor` reads the
  previous state. Always `settle(page)` first; `SETTLE_MS` is 1600ms and was
  chosen against the real debounce, not guessed.
- **Reload is the only real proof of persistence.** An IndexedDB write can
  still be in flight while the UI looks settled, so a passing in-page
  assertion says nothing about whether the note survives.
- **Do not seed through `src/lib/services/`.** It is reachable from a test and
  would skip the editor entirely, which is the thing under test.
- There is no login and no server, so there is nothing to authenticate and no
  request to intercept.
