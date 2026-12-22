"use client";

/**
 * Naming the relationship that a dragged connection stands for.
 *
 * Dragging between two nodes says *that* two entities are connected; only the
 * GM can say *how*. Writing the edge immediately and leaving the label to be
 * corrected later would fill the campaign's canon with "related to" that
 * nobody goes back to — §32 treats stated relationships as canon, so the
 * question is asked once, while the intent is still in the GM's head.
 *
 * Blank is allowed, because refusing to record a connection the GM has just
 * drawn is worse than recording it vaguely. createRelationship files those as
 * "related to".
 *
 * The same dialog edits one afterwards. A first guess at how two entities are
 * connected is often wrong, and the place a GM looks to correct it is the words
 * on the line — so the label opens this, already filled in, with the way to
 * remove the connection kept here too rather than hidden behind a keypress.
 */

import { useEffect, useRef, useState } from "react";

interface Props {
  sourceName: string;
  targetName: string;
  onConfirm: (relationshipType: string) => void;
  onClose: () => void;
  /** Pre-fills the field; editing an existing relationship rather than naming a new one. */
  initialValue?: string;
  /** Offered only when editing. Its absence is what makes this a create dialog. */
  onRemove?: () => void;
}

export function ConnectEntitiesDialog({
  sourceName,
  targetName,
  onConfirm,
  onClose,
  initialValue = "",
  onRemove,
}: Props) {
  const [value, setValue] = useState(initialValue);
  const input = useRef<HTMLInputElement>(null);
  const editing = onRemove !== undefined;

  useEffect(() => {
    input.current?.focus();
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-[18vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={
          editing ? "Edit this relationship" : "Name this relationship"
        }
        className="w-full max-w-lg rounded-lg border border-strong bg-raised shadow-2xl"
      >
        <div className="border-b border-hair px-5 py-4">
          <p className="mb-1 text-xs uppercase tracking-wider text-ink-faint">
            {editing ? "Relationship" : "New relationship"}
          </p>
          <p className="text-sm text-ink-muted">
            <span className="text-ink">{sourceName}</span>
            <span aria-hidden="true"> → </span>
            <span className="text-ink">{targetName}</span>
          </p>
        </div>

        <div className="px-5 py-4">
          <label
            htmlFor="relationship-type"
            className="mb-1 block text-xs uppercase tracking-wider text-ink-faint"
          >
            How are they connected?
          </label>
          <input
            id="relationship-type"
            ref={input}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onConfirm(value);
              }
            }}
            placeholder="works in, knows, controls…"
            className="w-full bg-transparent text-lg text-ink placeholder:text-ink-faint focus:outline-none"
          />
          {/* The sentence the edge will read as, built live. Blank showing
              “related to” is why no separate note about the default is needed. */}
          <p className="mt-2 text-xs text-ink-faint">
            Reads as “{sourceName} {value.trim() || "related to"} {targetName}”.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-hair px-5 py-3">
          {onRemove ? (
            /* Left of the divider, away from Save, because it is the one
               action here that throws something away. */
            <button
              type="button"
              data-testid="remove-relationship"
              onClick={onRemove}
              className="mr-auto rounded border border-hair px-3 py-1 text-sm text-ink-faint transition-colors hover:border-blood hover:text-blood"
            >
              Remove
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-hair px-3 py-1 text-sm text-ink-muted transition-colors hover:border-strong hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="confirm-relationship"
            onClick={() => onConfirm(value)}
            className="rounded border border-candle px-3 py-1 text-sm text-candle transition-colors hover:bg-candle/10"
          >
            {editing ? "Save" : "Add"}
          </button>
        </div>
      </div>
    </div>
  );
}
