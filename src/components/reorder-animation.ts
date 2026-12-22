/**
 * Sliding things into place when their order changes.
 *
 * A reorder that happens between two frames is a jump: the GM sees the list
 * before and the list after, and has to work out what moved by reading it.
 * Watching the row travel says it in the one way that needs no attention.
 *
 * This is the FLIP trick, hand-rolled. Each element's position is remembered
 * on every commit; when the order changes, the element is put back where it
 * was with a transform and then animated to nothing — so the browser does the
 * layout once, and only the transform moves. There is no library behind it and
 * no wrapper component: a list opts in by handing each row a ref.
 */

import { useCallback, useLayoutEffect, useRef } from "react";

/** How long a row takes to reach its new place. */
const SLIDE_MS = 190;

/** Quick to leave, slow to arrive, which reads as weight rather than speed. */
const SLIDE_EASING = "cubic-bezier(0.2, 0, 0, 1)";

/** Below this, the move is not worth watching and may be a rounding artefact. */
const WORTH_MOVING = 1;

/** Where a row sits once everything has settled, in viewport coordinates. */
interface Slot {
  left: number;
  top: number;
}

const STILL: Slot = { left: 0, top: 0 };

/**
 * Whether the GM has asked their system for less movement.
 *
 * Checked here rather than left to the stylesheet. The global
 * `prefers-reduced-motion` rule collapses CSS animations and transitions, and
 * these are neither — an animation driven from JavaScript is invisible to it,
 * and would be the one thing on the screen that still moved.
 */
function wantsStillness(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * How far a slide still in flight has this row pushed off its slot.
 *
 * Only ever asked of a row whose slide is still running, because it costs a
 * style recalculation and is zero the rest of the time.
 */
function displacement(element: HTMLElement): Slot {
  if (typeof DOMMatrixReadOnly !== "function") return STILL;
  const transform = getComputedStyle(element).transform;
  if (!transform || transform === "none") return STILL;
  try {
    const matrix = new DOMMatrixReadOnly(transform);
    return { left: matrix.m41, top: matrix.m42 };
  } catch {
    return STILL;
  }
}

/**
 * Animates registered elements to their new positions when `order` changes.
 *
 * `order` is whatever states the current arrangement — ids joined together is
 * usually enough. Positions are re-recorded on every commit, not only when the
 * order changes: anything else that moves a row, such as a list above it
 * growing, must not be mistaken for a reorder the next time one happens.
 *
 * Returns a function that gives each row its ref: `ref={place(id)}`.
 */
export function useReorderAnimation(order: string) {
  const elements = useRef(new Map<string, HTMLElement>());
  const places = useRef(new Map<string, Slot>());
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const running = useRef(new Map<string, Animation>());
  const previous = useRef(order);

  useLayoutEffect(() => {
    const reordered = previous.current !== order;
    previous.current = order;

    for (const [id, element] of elements.current) {
      /*
       * A row may still be travelling from the last reorder. Dragging one tile
       * over another reorders the preview every time the pointer crosses a
       * tile, so slides overlapping is the normal case rather than the odd one.
       *
       * Two things follow from it. `getBoundingClientRect` reports where the
       * row is drawn, transform included — so the slot it is heading for is
       * that rect less however far the slide currently has it pushed off, and
       * recording the drawn position instead would poison every later
       * comparison. And the next slide has to start from where the row looks
       * to be rather than from the slot it was last given, or it would jump
       * back before setting off.
       */
      const slide = running.current.get(id);
      const carried =
        slide && slide.playState === "running" ? displacement(element) : STILL;

      const rect = element.getBoundingClientRect();
      const after: Slot = {
        left: rect.left - carried.left,
        top: rect.top - carried.top,
      };

      const before = places.current.get(id);
      places.current.set(id, after);

      // A row that has only just appeared has nowhere to travel from.
      if (!reordered || !before || wantsStillness()) continue;

      const dx = before.left - after.left + carried.left;
      const dy = before.top - after.top + carried.top;
      if (Math.abs(dx) < WORTH_MOVING && Math.abs(dy) < WORTH_MOVING) continue;

      // Cancelled only once there is a replacement to put in its place, so an
      // unrelated re-render never snaps a row out of mid-slide.
      slide?.cancel();
      running.current.set(
        id,
        element.animate(
          [
            { transform: `translate(${dx}px, ${dy}px)` },
            { transform: "translate(0px, 0px)" },
          ],
          { duration: SLIDE_MS, easing: SLIDE_EASING },
        ),
      );
    }
  });

  return useCallback((id: string) => {
    const held = refs.current.get(id);
    if (held) return held;

    /*
     * One ref callback per id, and it is never thrown away.
     *
     * React hands a callback ref `null` when it detaches, and this kept no
     * callback once that happened — so the next render built a new function,
     * whose new identity made React detach and reattach again, every render,
     * for ever. Each of those detaches cleared the row's remembered position,
     * so by the time an order actually changed there was nothing to compare
     * against and nothing ever moved. Development double-invokes refs on
     * mount, which was enough to start it.
     *
     * The remembered position survives a detach, which is the whole point.
     * A list fed by its own live query blinks through empty while the query
     * reruns after a write, so the rows are torn down and rebuilt between the
     * commit that moved them and the commit that draws them moved. Forgetting
     * where they were during that blink left nothing to travel from, and the
     * grid went back to jumping — only in the views whose data arrives that
     * way, which is the sort of difference that looks like nothing at all.
     *
     * Positions are only ever read for an element that is currently mounted,
     * so one left behind by a row that truly went away is never used; it is
     * overwritten if that row returns.
     */
    const ref = (element: HTMLElement | null) => {
      if (element) {
        elements.current.set(id, element);
        return;
      }
      elements.current.delete(id);
    };
    refs.current.set(id, ref);
    return ref;
  }, []);
}
