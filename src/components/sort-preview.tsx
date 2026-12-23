/**
 * Showing where a dragged thing will land, while it is still in hand.
 *
 * Dropping a tile and then watching the grid rearrange answers the question a
 * beat too late: the GM has already let go. Parting the others as the pointer
 * crosses them turns the drag into the preview — what is on screen while the
 * tile is held is exactly what will be stored when it is released, so there is
 * nothing left to check afterwards.
 *
 * Nothing here draws or animates. A provisional order is all it produces, and
 * the list renders in that order instead of the stored one; the rows slide
 * because `useReorderAnimation` is watching the order they are rendered in and
 * cannot tell a provisional change from a committed one.
 *
 *
 * Why the list is covered while a drag is live
 * -------------------------------------------
 * A drop only happens where the last `dragover` was cancelled, and the browser
 * tracks that per element. Parting the list puts a *different* row under a
 * stationary pointer, and `dragover` only fires as the pointer moves — so the
 * row that arrives under it is never offered one, the drag is left with no
 * accepted target, and releasing it ends the drag with `dragend` and no `drop`
 * at all. The GM watches the list part and then snap straight back.
 *
 * `shield` is the answer: one element over the whole list, there only for the
 * length of the drag, that nothing can move. It is what the pointer is over
 * from the first `dragover` to the release however much the rows rearrange
 * underneath, so the drop stays allowed and arrives. Taking the rows out of
 * hit-testing instead does not work — a drag source that stops being
 * hit-testable is a cancelled drag, and the drag dies on the spot.
 *
 * Which row the pointer is over is then a question of geometry rather than
 * something to ask the browser, since the browser only ever sees the shield.
 * See `slotAt`.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { carries, draggedId, markDragged } from "@/lib/dnd";

/** Marks a row for measuring. Set by `rowProps`, read by `measure`. */
const ROW_ATTRIBUTE = "data-sort-id";

/**
 * Puts a provisional order back into the full one.
 *
 * Only part of a list is usually on screen — hidden sections are still in the
 * stored order and still have to come back out of it with their places intact.
 * The rows that are shown take the slots they already occupied, in their new
 * order, and everything else stays at the index it was at.
 */
function merge(full: string[], shownOrder: string[]): string[] {
  const queue = [...shownOrder];
  const shown = new Set(shownOrder);
  return full.map((id) => (shown.has(id) ? (queue.shift() as string) : id));
}

/** Where each row sits, in the order they are laid out. */
function measure(container: Element): DOMRect[] {
  return Array.from(container.querySelectorAll(`[${ROW_ATTRIBUTE}]`)).map((row) =>
    row.getBoundingClientRect(),
  );
}

/**
 * Which slot a point falls in.
 *
 * Slots, not rows. A reorder only ever permutes which row is drawn in which
 * place — the places themselves keep still for as long as the list is the same
 * length — so they are measured once when the drag arrives and then trusted,
 * and nothing that happens to the rows afterwards can move the target out from
 * under the pointer.
 *
 * Falling back to the nearest centre covers the gaps between tiles and the
 * margins around them, where the pointer is plainly heading somewhere even
 * though it is over nothing.
 */
function slotAt(slots: DOMRect[], x: number, y: number): number {
  let nearest = 0;
  let shortest = Infinity;

  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index];
    if (x >= slot.left && x <= slot.right && y >= slot.top && y <= slot.bottom) {
      return index;
    }

    const dx = x - (slot.left + slot.right) / 2;
    const dy = y - (slot.top + slot.bottom) / 2;
    const distance = dx * dx + dy * dy;
    if (distance < shortest) {
      shortest = distance;
      nearest = index;
    }
  }

  return nearest;
}

/** Moves `id` to `to`, shifting the rest along. Null when nothing would move. */
function toSlot(order: string[], id: string, to: number): string[] | null {
  const from = order.indexOf(id);
  if (from === -1 || from === to || to < 0 || to >= order.length) return null;

  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

export interface SortPreview {
  /** The order to render in: provisional while dragging, else the stored one. */
  order: string[];
  /** What is in hand, so the row it came from can be shown as lifted. */
  moving: string | null;
  /**
   * Spread onto the one element that wraps every row.
   *
   * It must be positioned — `relative` — because `shield` covers it.
   */
  containerProps: {
    onDragOver: (event: React.DragEvent) => void;
    onDrop: (event: React.DragEvent) => void;
  };
  /** Rendered inside the container. Null until a drag reaches the list. */
  shield: React.ReactNode;
  /** Spread onto each row. */
  rowProps: (id: string) => {
    draggable: true;
    onDragStart: (event: React.DragEvent) => void;
  } & Record<typeof ROW_ATTRIBUTE, string>;
  /** Moves a row one place, for the keyboard and for arrow buttons. */
  nudge: (id: string, delta: -1 | 1) => void;
}

export function useSortPreview({
  dragType,
  shown,
  full,
  commit,
}: {
  /** The drag payload this list reorders on. Anything else is left alone. */
  dragType: string;
  /** Ids currently on screen, in stored order. */
  shown: string[];
  /** Every id, in stored order, including the ones not on screen. */
  full: string[];
  /** Writes an order. Given the full list, never just the shown part. */
  commit: (order: string[]) => Promise<void>;
}): SortPreview {
  const [preview, setPreview] = useState<string[] | null>(null);
  const [moving, setMoving] = useState<string | null>(null);

  /**
   * Whether a drag has actually reached this list, as opposed to merely
   * having been started somewhere. What raises `shield`.
   */
  const [engaged, setEngaged] = useState(false);

  const shownKey = shown.join();
  const membersKey = useMemo(() => [...shown].sort().join(), [shown]);

  const latest = useRef({ shown, full, commit, preview });
  useEffect(() => {
    latest.current = { shown, full, commit, preview };
  });

  /** Where the rows sit, measured once when a drag first reaches this list. */
  const slots = useRef<DOMRect[] | null>(null);

  /**
   * Whether a drop has been taken and is on its way to the database.
   *
   * The provisional order has to outlive the drop. Clearing it there would
   * put the stored order back on screen for however long the write takes to
   * come round through the live query, which is a visible flinch back to the
   * old arrangement and a second slide to undo it. It is let go further down,
   * once what is stored says the same thing — at which point nothing on screen
   * changes and nothing slides.
   */
  const committing = useRef(false);

  /*
   * Let go during render rather than from an effect. This is state that the
   * render about to happen has already made redundant, and React asks for
   * those to be corrected before the render instead of after it — an effect
   * would cost a second render to arrive at the same place.
   *
   * Two things end it: the stored order catching up, which is the ordinary
   * close of a drop; and the rows themselves changing, which leaves a
   * provisional order describing a list that no longer exists. Releasing it on
   * the first costs no movement, because what is let go of and what replaces
   * it say the same thing.
   *
   * `committing` is left alone here and reset when the next drag begins, so
   * that nothing is written during a render.
   */
  if (preview) {
    const settled = shownKey === preview.join();
    const sameRows = [...preview].sort().join() === membersKey;
    if (settled || !sameRows) setPreview(null);
  }

  /**
   * Puts the rows back, unless a drop has already taken them.
   *
   * Bound to the window rather than to the rows. A drag that started here can
   * end anywhere — on another list, or outside the browser, or cancelled with
   * Escape — and `dragend` only ever reaches the row it was picked up from. A
   * list that merely parted for a drag of someone else's is told nothing at
   * all. Without listening wider than the rows themselves, an abandoned drag
   * would leave the gap open for good.
   */
  const release = useCallback(() => {
    slots.current = null;
    setEngaged(false);
    setMoving(null);
    if (committing.current) return;
    setPreview(null);
  }, []);

  useEffect(() => {
    if (!moving && !preview) return;
    window.addEventListener("dragend", release);
    window.addEventListener("drop", release);
    return () => {
      window.removeEventListener("dragend", release);
      window.removeEventListener("drop", release);
    };
  }, [moving, preview, release]);

  const onDragOver = useCallback(
    (event: React.DragEvent) => {
      const carried = draggedId(event, dragType);
      if (!carried) return;

      // Every one of these, or the drop that follows is not allowed.
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setMoving((row) => (row === carried ? row : carried));
      setEngaged(true);

      if (!slots.current) slots.current = measure(event.currentTarget);

      const base = latest.current.preview ?? latest.current.shown;
      const next = toSlot(
        base,
        carried,
        slotAt(slots.current, event.clientX, event.clientY),
      );
      if (next) setPreview(next);
    },
    [dragType],
  );

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      if (!carries(event, dragType)) return;
      event.preventDefault();
      setMoving(null);

      // What the GM is looking at is what gets stored.
      const order = latest.current.preview;
      if (!order) return;

      committing.current = true;
      void latest.current.commit(merge(latest.current.full, order)).catch(() => {
        committing.current = false;
        setPreview(null);
      });
    },
    [dragType],
  );

  const rowProps = useCallback(
    (id: string) =>
      ({
        draggable: true as const,
        [ROW_ATTRIBUTE]: id,
        onDragStart: (event: React.DragEvent) => {
          markDragged(event, dragType, id);
          event.dataTransfer.effectAllowed = "move";
          committing.current = false;
          slots.current = null;
          setMoving(id);
        },
      }) as ReturnType<SortPreview["rowProps"]>,
    [dragType],
  );

  /**
   * Moves a row one place and shows it there at once.
   *
   * Taken through the provisional order rather than straight to the database,
   * for the same reason a drag is. A press works from where the list is *now*,
   * and "now" only reaches `shown` once the write has been round the live
   * query — so two presses in quick succession both read the same order, and
   * the second either repeats the first or undoes it. Chaining them through
   * the provisional order means each press builds on the one before it, and
   * the row sets off the moment the key is hit rather than a beat later.
   */
  const nudge = useCallback((id: string, delta: -1 | 1) => {
    const { full: everything } = latest.current;
    const rows = latest.current.preview ?? latest.current.shown;

    const next = toSlot(rows, id, rows.indexOf(id) + delta);
    if (!next) return;

    committing.current = true;
    setPreview(next);
    void latest.current.commit(merge(everything, next)).catch(() => {
      committing.current = false;
      setPreview(null);
    });
  }, []);

  return {
    order: preview ?? shown,
    moving,
    containerProps: { onDragOver, onDrop },
    /*
     * Raised by the first `dragover` to reach this list — not at the moment a
     * row is picked up, and not at the first reorder.
     *
     * Both of those were tried. A cover that appears under the pointer as the
     * drag begins stops the drag dead before it has produced a single
     * `dragover`. Waiting for the first reorder is one event too late: when
     * that reorder is the last `dragover` of the drag, the cover is raised
     * after it, so the release lands on an element that was never offered one
     * and the drop is refused — the same failure it is here to prevent.
     *
     * The first `dragover` is the earliest safe moment. Nothing has moved
     * yet, so the rows are still sound as the target; from then on the cover
     * is, and they can rearrange as freely as they like.
     */
    shield: engaged ? (
      <div aria-hidden="true" className="absolute inset-0 z-10" />
    ) : null,
    rowProps,
    nudge,
  };
}
