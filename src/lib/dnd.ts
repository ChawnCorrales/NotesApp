/**
 * What can be dragged, and onto what.
 *
 * The MIME type is the whole type system for drag-and-drop: a drop target
 * decides whether to accept by asking what kinds the drag is carrying. Distinct
 * types rather than one shared string mean a folder dragged over a collection is
 * simply not a valid drop, without either side checking an id against a table to
 * find out what it is.
 *
 * The payload is always an id. Anything richer would have to be serialised into
 * the drag and would be stale by the time it landed.
 *
 * `DRAG_NOTE` and `DRAG_FOLDER` were one type until collections started
 * accepting drops. Within the folder tree the distinction did not matter,
 * because it tracked the dragged kind in component state — but that state does
 * not cross to another component, and a collection can hold a note while a
 * folder means nothing to it.
 */

/** A note, dragged from the folder tree or the sidebar. */
export const DRAG_NOTE = "application/x-notesapp-note";

/** A folder, dragged within the folder tree. */
export const DRAG_FOLDER = "application/x-notesapp-folder";

/** An entity, dragged from a Canon section. */
export const DRAG_ENTITY = "application/x-notesapp-entity";

/**
 * A Canon section, dragged to reorder it.
 *
 * Sections are reordered in two places — the sidebar and the Canon grid — and
 * a section can be dropped on another section in both. The type matters more
 * here than elsewhere: a sidebar section is already a drop target for entities
 * being refiled, so the two gestures land on the same element and the payload
 * is what tells them apart.
 */
export const DRAG_SECTION = "application/x-notesapp-section";

/** True when a drag event is carrying `type`. */
export function carries(event: React.DragEvent, type: string): boolean {
  return Array.from(event.dataTransfer.types).includes(type);
}

/** The first of `types` the drag is carrying, or null. */
export function carriedType(
  event: React.DragEvent,
  types: readonly string[],
): string | null {
  return types.find((type) => carries(event, type)) ?? null;
}

/**
 * Marks which thing a drag is carrying, readably from `dragover`.
 *
 * The payload can only be read on the drop: `getData` returns an empty string
 * for every other drag event, so a target can be told what *kinds* a drag
 * carries but not which thing. Showing the GM where a tile is about to land
 * needs the id on every `dragover`, so it also goes into the name of a second,
 * data-less type — and `dataTransfer.types` is readable throughout.
 *
 * The browser lower-cases type names, so this only carries an id that is
 * already lower case. Ours are `crypto.randomUUID()`, which is lower-case hex,
 * and `draggedId` lower-cases what it looks for so that the two agree either
 * way. One that did not survive the trip would not be found in the list being
 * reordered, and since the preview is what a drop stores, the reorder would be
 * lost rather than merely unpreviewed — so an id that is not already lower
 * case needs its own marker, not this one.
 */
function marker(type: string, id: string): string {
  return `${type}+id+${id}`.toLowerCase();
}

/** Sets both the payload and the `dragover`-readable marker. */
export function markDragged(
  event: React.DragEvent,
  type: string,
  id: string,
): void {
  event.dataTransfer.setData(type, id);
  event.dataTransfer.setData(marker(type, id), "");
}

/** The id a drag is carrying, from any drag event, or null. */
export function draggedId(event: React.DragEvent, type: string): string | null {
  const prefix = marker(type, "");
  const found = Array.from(event.dataTransfer.types).find((carried) =>
    carried.startsWith(prefix),
  );
  return found ? found.slice(prefix.length) : null;
}
