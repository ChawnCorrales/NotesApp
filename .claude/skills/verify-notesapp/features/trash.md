# Trash

Deleting a note without losing it. Small surface, and the one place where a
bug costs the user real work.

## Sub-features

- Deleting a note moves it to the trash rather than removing it.
- Restoring a note with its content intact.
- A trashed note drops out of an entity's backlinks, and returns on restore.
- A trashed note is excluded from search.
- Emptying the trash asks first, then deletes for good.
- The trash survives a reload.

## How to get to it (user POV)

Delete a note from its tab or sidebar row; it appears in the trash section.
Restoring puts it back where it was. Emptying the trash is the only
irreversible action in the app, and it confirms first.

## Driving it with Playwright

```ts
await openApp(page);
await createNote(page, "Discarded draft");
await typeInEditor(page, "Kestrel owes the harbourmaster a favour.");
await settle(page);
// delete, then:
await expect(page.getByTestId("trashed-note")).toContainText("Discarded draft");
```

Handles: `trashed-note`. Backlink assertions use `backlink(page, title)` from
the helpers.

Side effect to assert: the note still exists in `readStore(page, "notes")`
with a trashed flag after trashing, and is **gone** after emptying. Those are
two different claims and need two different checks.

## Gotchas

- **Emptying asks first.** A journey that clicks empty and asserts the trash
  is clear, without handling the confirmation, is asserting on a dialog.
- **Restore has to bring back the backlinks too**, not just the note. The
  backlink index is derived, so a restore that fixes the note and not the
  index looks correct on the note's own page and wrong everywhere else.
- **Search exclusion is a separate code path** from the trash list. A note can
  sit correctly in the trash and still turn up in results.
- This is the one feature where the generated skill's cleanup advice matters:
  if you drive it in the browser pane, the trashed notes persist into the next
  journey, because that profile is shared.
