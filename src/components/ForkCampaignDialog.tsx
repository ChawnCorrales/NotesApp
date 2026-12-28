"use client";

/**
 * Choosing what a new campaign inherits.
 *
 * A fork is almost never all-or-nothing. A sequel in the same city wants the
 * whole cast; a new arc after a time skip wants the world without three hundred
 * session notes burying the eight entities that still matter. So the GM picks,
 * and the default is the world without the finished story.
 *
 * The categories are not on the list. A campaign without them has nothing to
 * file anything under, so they always come — and carrying the source's own
 * rather than the defaults is part of the point: a GM who renamed "Factions" to
 * "Houses" was describing their world, not configuring an app.
 */

import { useCallback, useEffect, useState } from "react";
import type { ForkSelection } from "@/lib/services";

interface Choice {
  key: keyof ForkSelection;
  label: string;
  hint: string;
}

const CHOICES: Choice[] = [
  {
    key: "entities",
    label: "People, places and things",
    hint: "Their names, aliases, links and positions on the map.",
  },
  {
    key: "learned",
    label: "What the app has learned",
    hint: "Which names it recognises, and what it files them as.",
  },
  {
    key: "collections",
    label: "Collections",
    hint: "Your curated lists, keeping whatever comes with them.",
  },
  {
    key: "notes",
    label: "Session notes",
    hint: "The written history, with its folders and tags.",
  },
];

export function ForkCampaignDialog({
  sourceName,
  onFork,
  onClose,
}: {
  sourceName: string;
  onFork: (name: string, selection: ForkSelection) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [selection, setSelection] = useState<ForkSelection>({
    entities: true,
    learned: true,
    collections: true,
    // Off by default: the sequel is a new story, and inheriting the old one's
    // notes is the thing most likely to bury what still matters.
    notes: false,
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const toggle = useCallback((key: keyof ForkSelection) => {
    setSelection((current) => ({ ...current, [key]: !current[key] }));
  }, []);

  const submit = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onFork(name, selection);
    } finally {
      setBusy(false);
    }
  }, [busy, name, onFork, selection]);

  // Nothing selected is a legitimate choice — it means "the categories only",
  // which is a clean campaign that still looks like this GM's. So there is
  // nothing here to disable the button for.
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-[14vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Start a campaign from this one"
        data-testid="fork-dialog"
        className="w-full max-w-lg rounded-lg border border-strong bg-raised shadow-2xl"
      >
        <div className="border-b border-hair px-5 py-4">
          <label
            htmlFor="fork-name"
            className="mb-1 block text-xs uppercase tracking-wider text-ink-faint"
          >
            New campaign from {sourceName}
          </label>
          <input
            id="fork-name"
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void submit();
            }}
            placeholder="Untitled Campaign"
            data-testid="fork-name"
            className="w-full bg-transparent text-lg text-ink placeholder:text-ink-faint focus:outline-none"
          />
        </div>

        <fieldset className="px-5 py-4">
          <legend className="mb-3 text-xs uppercase tracking-wider text-ink-faint">
            Carry over
          </legend>

          {CHOICES.map((choice) => (
            <label
              key={choice.key}
              className="mb-3 flex cursor-pointer items-start gap-3 last:mb-0"
            >
              <input
                type="checkbox"
                checked={selection[choice.key]}
                onChange={() => toggle(choice.key)}
                data-testid={`fork-${choice.key}`}
                className="mt-1 accent-candle"
              />
              <span>
                <span className="block text-sm text-ink">{choice.label}</span>
                <span className="block text-xs text-ink-faint">{choice.hint}</span>
              </span>
            </label>
          ))}

          {/*
            Worth saying plainly rather than letting them find it later: the
            notes arrive with their text intact but nothing linked in them.

            Deliberately not role="status". That is this app's transient-notice
            channel — the undo toast, folder notices, the graph's messages — and
            the e2e suite reads it with getByRole("status"). This is standing
            advice beside a checkbox, not something that just happened.
          */}
          {selection.notes && !selection.entities && (
            <p className="mt-3 rounded border border-hair px-3 py-2 text-xs text-ink-muted">
              Notes without the people, places and things will keep their words
              but lose their links.
            </p>
          )}
        </fieldset>

        <div className="flex justify-end gap-2 border-t border-hair px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded px-3 py-1.5 text-sm text-ink-muted hover:bg-candle/10"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit()}
            data-testid="fork-confirm"
            className="rounded border border-candle/50 px-3 py-1.5 text-sm text-candle hover:bg-candle/15 disabled:opacity-50"
          >
            {busy ? "Starting…" : "Start campaign"}
          </button>
        </div>
      </div>
    </div>
  );
}
