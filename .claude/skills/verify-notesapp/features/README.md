# NotesApp feature map

What a user can actually do, and what proves each one works. This is the
maintained source for verification: a proof that drives one convenient entry
point is incomplete while this index lists others.

Ordered by how much of the product breaks if the feature is wrong.

| Feature | What it is | Spec |
| --- | --- | --- |
| [notes-and-editor](notes-and-editor.md) | Writing, and that the writing survives | `core-flow.spec.ts` |
| [entity-recognition](entity-recognition.md) | Names become canon entities and link themselves | `core-flow`, `entity-lifecycle`, `type-inference` |
| [mind-map](mind-map.md) | The graph of entities and their relationships | `graph.spec.ts` |
| [trash](trash.md) | Deleting without losing | `trash.spec.ts` |

Not yet mapped, and worth adding when a journey needs them: collections
(`collections.spec.ts`), folders (`folders.spec.ts`), markdown import
(`import.spec.ts`), the tab shell and focus mode (`shell.spec.ts`).

## The rule that applies to every feature here

There is no server and no API. Every assertion about data has to come from
IndexedDB via `readStore(page, storeName)`, or from the UI after a reload.
Anything that claims to persist is unproven until it has survived one.
