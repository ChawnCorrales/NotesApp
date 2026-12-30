/**
 * The last words typed, kept somewhere that survives the page dying.
 *
 * The editor debounces its writes by 600ms, which is right — a write per
 * keystroke would thrash IndexedDB and the mention index with it. The cost is a
 * window: type a sentence, close the tab inside that window, and the sentence
 * was never written. Measured before this existed, reloading 0ms and 300ms
 * after typing lost the text; 700ms and 1200ms kept it, tracking the debounce
 * exactly.
 *
 * Flushing on pagehide does not close that window on its own. The handler does
 * run — that was verified, not assumed — but IndexedDB is asynchronous, and the
 * page is gone before the transaction commits. Nothing arranged out of
 * listeners fixes that.
 *
 * localStorage is synchronous. A setItem during pagehide has completed by the
 * time the handler returns, so the words are somewhere real before the page
 * dies. That is the whole reason this module exists, and the reason it stores
 * text rather than going through the database like everything else.
 *
 * It is a holding pen, not a second source of truth. A draft is written only
 * when a save is still pending, and cleared the moment one lands. Anything left
 * behind on load is evidence of a page that died mid-sentence, and is offered
 * back to the editor exactly once.
 */

const PREFIX = "notesapp.unsaved-draft.";

export interface UnsavedDraft {
  /** TipTap's JSON for the document, as the editor would have saved it. */
  content: string;
  /** Flattened text, so a restore does not have to re-derive it. */
  text: string;
  /** When it was stashed, to compare against what the database holds. */
  at: number;
}

function store(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    // Private-mode Safari throws on access rather than returning null.
    return null;
  }
}

export function readDraft(noteId: string): UnsavedDraft | null {
  const local = store();
  if (!local) return null;
  try {
    const raw = local.getItem(PREFIX + noteId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UnsavedDraft>;
    // A half-written or hand-edited entry is not worth restoring from.
    if (typeof parsed.content !== "string" || typeof parsed.at !== "number") {
      return null;
    }
    return { content: parsed.content, text: parsed.text ?? "", at: parsed.at };
  } catch {
    return null;
  }
}

export function writeDraft(noteId: string, draft: UnsavedDraft): void {
  const local = store();
  if (!local) return;
  try {
    local.setItem(PREFIX + noteId, JSON.stringify(draft));
  } catch {
    // A full store is the one case worth caring about, and there is still
    // nothing useful to do in it: the debounced save remains the main path, and
    // this was only ever the net under it.
  }
}

export function clearDraft(noteId: string): void {
  const local = store();
  if (!local) return;
  try {
    local.removeItem(PREFIX + noteId);
  } catch {
    // Left behind, it would be discarded on load anyway: a draft no newer than
    // what the database holds is not a recovery.
  }
}
