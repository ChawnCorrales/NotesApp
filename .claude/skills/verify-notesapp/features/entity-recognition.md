# Entity recognition and canon

The product. A name in a note becomes a canon entity, and from then on every
mention of it links itself — including in notes written before the entity
existed.

## Sub-features

- Selecting a word and creating an entity from it.
- Category inference: the app guesses Character/Location/Faction from the
  sentence and pre-selects it, as a default rather than a decision.
- Type learning: correcting a guess teaches the correction.
- Retroactive backlinks — an entity created later links notes already written.
- Aliases resolving to one entity.
- Suppressing a match ("not this entity") without deleting anything.
- Deleting and merging entities.

## How to get to it (user POV)

Type a name in a note, select it, and the selection menu offers to create an
entity. Afterwards the name is highlighted wherever it appears, and clicking
it opens a popover that leads to the entity's page. The entity shows up in
the Canon sidebar section under its category.

## Driving it with Playwright

```ts
await openApp(page);
await createNote(page, "Session 12");
await typeInEditor(page, "Kestrel is a smuggler in Tidewater.");
await selectWordInEditor(page, "Kestrel");
await page.getByTestId("selection-create").click();
await page.getByTestId("confirm-relationship").click();   // or the type dialog
await settle(page);
await expect(mentions(page)).toContainText("Kestrel");
```

Handles: `selection-menu`, `selection-create`, `selection-ignore`,
`selection-link`, `selection-link-option`, `type-suggestion` (the inferred
category), `mention-popover`, `popover-open-entity`,
`popover-not-this-entity` (suppress), `canon-section`, `section-entity`,
`learned-word`, `delete-entity`, `confirm-delete-entity`, `merge-entity`.

Side effects to assert: `readStore(page, "entities")` and the mention index.
A highlight in the editor is a render, not a record.

## Gotchas

- **Recognition is debounced on top of autosave.** This is the feature most
  prone to a flaky assertion; `settle(page)` is not optional here.
- **A name inside a longer word must not match** — there is a test for exactly
  that ("does not match an entity name inside a longer word"). A journey that
  only checks the positive case misses the regression that matters.
- **The category guess is a default, not a decision.** Driving it by accepting
  the pre-selection proves the happy path only; changing it is a separate
  journey, and the one that exercises type learning.
- **Deleting is refused until confirmed**, so `delete-entity` alone does
  nothing — `confirm-delete-entity` is a required second step.
- Deleting an entity must leave the writing untouched. Assert the note body
  after deletion, not just that the entity is gone.
