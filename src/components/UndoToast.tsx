"use client";

/**
 * A short-lived offer to put something back.
 *
 * The app has no undo. TipTap gives the note editor its own, but nothing else
 * does, and the mind map removes relationships on a single keypress — canon the
 * GM wrote by hand, gone with no way back.
 *
 * Deliberately not a general notification system. It says one thing, about one
 * action just taken, and it is the only way back from that action, so it is a
 * control rather than an announcement. A real undo stack is a larger piece of
 * work and this does not pretend to be one: once it times out, the chance is
 * gone, which is why the wait is generous.
 */

import { useEffect } from "react";

/** Long enough to notice, read, and decide, without lingering over the map. */
const LINGER_MS = 8000;

interface Props {
  message: string;
  onUndo: () => void;
  onDismiss: () => void;
}

export function UndoToast({ message, onUndo, onDismiss }: Props) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, LINGER_MS);
    return () => clearTimeout(timer);
  }, [onDismiss]);

  return (
    <div
      /*
       * `status` rather than `alert`: a screen reader should hear this when it
       * reaches a pause, not be interrupted mid-sentence. Nothing has gone
       * wrong — the GM did this on purpose.
       */
      role="status"
      aria-live="polite"
      className="pointer-events-auto absolute bottom-6 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-strong bg-raised px-4 py-2.5 shadow-2xl"
    >
      <span className="text-sm text-ink-muted">{message}</span>
      <button
        type="button"
        data-testid="undo-remove"
        onClick={onUndo}
        className="rounded border border-candle px-2.5 py-1 text-xs text-candle transition-colors hover:bg-candle/10"
      >
        Undo
      </button>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDismiss}
        className="text-ink-faint transition-colors hover:text-ink"
      >
        ✕
      </button>
    </div>
  );
}
