"use client";

/**
 * Tells the GM when the browser has not guaranteed their campaign's storage.
 *
 * Asking for persistence is the useful half of this; saying so when the answer
 * was no is the half that stops the failure being silent. A campaign that
 * exists only in a best-effort IndexedDB can be evicted when the disk fills,
 * and the GM would learn about it by opening the app to an empty archive.
 *
 * So the banner appears only when the browser actually refused — a granted
 * request renders nothing at all, because a warning shown to everyone is a
 * warning nobody reads. It carries the export with it rather than pointing at
 * the File menu, since the whole problem is that someone at risk of losing a
 * campaign has no reason to go looking there.
 *
 * It also waits for there to be something to lose. An empty campaign is the
 * first thing a new user sees, and warning them about losing data they have
 * not written yet is both frightening and untrue. One note is the point at
 * which the risk becomes real, and it is also the point at which the GM has
 * seen enough of the app for the warning to mean anything.
 */

import { useLiveQuery } from "dexie-react-hooks";
import { useCallback, useEffect, useState } from "react";
import { exportCampaign, listRecentNotes } from "@/lib/services";
import { downloadZip } from "@/lib/export/download";
import { safeFileName } from "@/lib/export/files";
import { isAtRisk, requestPersistence } from "@/lib/storage/persistence";
import { useCampaign } from "./campaign-context";

const DISMISS_KEY = "notesapp.storage-warning-dismissed";

/**
 * Dismissal is remembered for good, not for the session.
 *
 * The risk does not go away, but a bar that returns every morning teaches the
 * GM to dismiss it without reading — which costs more than it protects. The
 * export stays in the File menu for anyone who wants it afterwards.
 */
function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    // Private mode, or storage blocked outright. Showing the warning is the
    // safe side of this particular coin.
    return false;
  }
}

export function StorageGuard() {
  const { campaign } = useCampaign();
  const campaignId = campaign?.id;

  /**
   * Whether this campaign holds anything worth protecting.
   *
   * Asks for one row off the same index the sidebar's recent list uses, so
   * this costs a single read rather than a count of the campaign. It reads
   * live notes only: a campaign whose one note is in the trash still has
   * nothing to lose.
   */
  const hasNotes = useLiveQuery(
    () =>
      campaignId
        ? listRecentNotes(campaignId, 1).then((notes) => notes.length > 0)
        : Promise.resolve(false),
    [campaignId],
    false,
  );
  const [atRisk, setAtRisk] = useState(false);
  // Read straight into state rather than in an effect. StorageGuard renders
  // inside AppShell, which page.tsx only mounts once it is on the client, so
  // there is no server render here to disagree with — and readDismissed()
  // answers false if it is ever reached without a window anyway.
  const [dismissed, setDismissed] = useState(readDismissed);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Asking the browser is a subscription to an external system, which is
    // what an effect is for; the answer arrives in a callback rather than
    // synchronously, so it does not cascade renders.
    void requestPersistence().then((status) => {
      if (!cancelled) setAtRisk(isAtRisk(status));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const dismiss = useCallback(() => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Nothing to do: the banner stays gone for this session either way.
    }
  }, []);

  const backUp = useCallback(async () => {
    if (!campaign) return;
    setBusy(true);
    setFailed(false);
    try {
      const files = await exportCampaign(campaign.id);
      downloadZip(safeFileName(campaign.name) + ".zip", files);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, [campaign]);

  if (!atRisk || dismissed || !hasNotes) return null;

  return (
    // Deliberately not role="status". In this app that role is the
    // transient-notice channel — folder notices, the undo toast, the graph
    // toasts — and both the e2e suite and a screen reader read it that way. A
    // bar that persists until dismissed is chrome, so it announces itself as a
    // labelled region instead of competing with messages about what just
    // happened.
    <section
      aria-label="Storage warning"
      data-testid="storage-warning"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-candle/40 bg-candle/10 px-3 py-2 text-xs text-ink"
    >
      <span>
        <strong className="font-medium">This browser has not guaranteed storage for your campaign.</strong>{" "}
        It is saved on this device, but the browser may clear it if space runs
        low. A backup is the only copy that would survive that.
      </span>

      <span className="ml-auto flex items-center gap-2">
        {failed && (
          <span className="text-blood" data-testid="storage-backup-failed">
            The backup failed.
          </span>
        )}
        <button
          type="button"
          onClick={backUp}
          disabled={busy || !campaign}
          data-testid="storage-backup"
          className="rounded border border-strong px-2 py-0.5 hover:bg-raised disabled:opacity-50"
        >
          {busy ? "Preparing…" : "Download a backup"}
        </button>
        <button
          type="button"
          onClick={dismiss}
          data-testid="storage-dismiss"
          className="rounded border border-hair px-2 py-0.5 text-ink-muted hover:border-strong hover:text-ink"
        >
          Dismiss
        </button>
      </span>
    </section>
  );
}
