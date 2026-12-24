"use client";

/**
 * The campaign the GM is in, and the way to another one.
 *
 * Sits where the campaign name already was, at the top of the sidebar, because
 * that is where you look to answer "which campaign am I in?" — the question the
 * switcher exists to change the answer to.
 *
 * Starting a campaign asks for no name. It cannot usefully: a name typed into a
 * dialog before the campaign exists is a name chosen before there is anything
 * to name it after. The new campaign arrives as "Untitled Campaign" with its
 * canon heading editable in place, so naming it is the same gesture as renaming
 * it later.
 */

import { useCallback, useEffect, useState } from "react";
import { useCampaign } from "./campaign-context";
import { ForkCampaignDialog } from "./ForkCampaignDialog";
import type { ForkSelection } from "@/lib/services";

export function CampaignSwitcher() {
  const { campaign, campaigns, switchCampaign, startCampaign, forkCurrentCampaign } =
    useCampaign();
  const [open, setOpen] = useState(false);
  const [forking, setForking] = useState(false);

  // Escape closes it, the way every other transient surface in the app behaves.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const choose = useCallback(
    (campaignId: string) => {
      setOpen(false);
      // Recorded even when it is the campaign already open. Picking the one
      // you are in is how you say "stay here", and until it is written the
      // app is only here by pickCampaign's guess — the next reload could
      // move you somewhere else entirely.
      switchCampaign(campaignId);
    },
    [switchCampaign],
  );

  const start = useCallback(async () => {
    setOpen(false);
    await startCampaign("Untitled Campaign");
  }, [startCampaign]);

  const fork = useCallback(
    async (name: string, selection: ForkSelection) => {
      await forkCurrentCampaign(name, selection);
      setForking(false);
    },
    [forkCurrentCampaign],
  );

  return (
    <div className="relative border-b border-hair px-4 py-4">
      <button
        type="button"
        aria-label="Switch campaign"
        aria-expanded={open}
        data-testid="campaign-switcher"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 text-left"
      >
        <span className="truncate text-sm font-semibold tracking-wide text-ink">
          {campaign?.name ?? "…"}
        </span>
        <span aria-hidden="true" className="ml-auto text-xs text-ink-faint">
          {open ? "▴" : "▾"}
        </span>
      </button>

      {open && (
        <div
          data-testid="campaign-list"
          className="absolute inset-x-2 top-full z-30 mt-1 overflow-hidden rounded border border-strong bg-raised shadow-xl"
        >
          {campaigns.map((entry) => (
            <button
              key={entry.id}
              type="button"
              data-testid="campaign-option"
              aria-current={entry.id === campaign?.id ? "true" : undefined}
              onClick={() => choose(entry.id)}
              className={`block w-full truncate px-3 py-2 text-left text-sm hover:bg-candle/10 ${
                entry.id === campaign?.id ? "text-candle" : "text-ink"
              }`}
            >
              {entry.name}
            </button>
          ))}

          {campaign && (
            <button
              type="button"
              data-testid="campaign-fork"
              onClick={() => {
                setOpen(false);
                setForking(true);
              }}
              className="block w-full border-t border-hair px-3 py-2 text-left text-sm text-ink-muted hover:bg-candle/10"
            >
              ❧ Start from this one
            </button>
          )}

          <button
            type="button"
            data-testid="campaign-new"
            onClick={() => void start()}
            className="block w-full border-t border-hair px-3 py-2 text-left text-sm text-ink-muted hover:bg-candle/10"
          >
            + New campaign
          </button>
        </div>
      )}

      {forking && campaign && (
        <ForkCampaignDialog
          sourceName={campaign.name}
          onFork={fork}
          onClose={() => setForking(false)}
        />
      )}
    </div>
  );
}
