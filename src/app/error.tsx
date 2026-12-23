"use client";

/**
 * What the GM sees when a render throws.
 *
 * Without this the app is a white screen — and to someone whose campaign
 * exists only in this browser, a white screen reads as "I have lost
 * everything". That reading is wrong, and saying so is most of this page's
 * job: a thrown render never touches IndexedDB, so the notes are exactly
 * where they were.
 *
 * It offers the backup too, because the one moment a GM most wants a copy of
 * their campaign is the moment the app looks broken. That export deliberately
 * goes through `ensureCampaign` rather than the campaign context: the
 * provider tree is the thing that just failed, so this page cannot assume any
 * of it still works.
 *
 * `retry` rather than `reset` — Next 16.3 made `retry` the stable prop, and it
 * re-renders inside a transition instead of only clearing the error state.
 */

import { useCallback, useEffect, useState } from "react";
import { ensureCampaign, exportCampaign } from "@/lib/services";
import { downloadZip } from "@/lib/export/download";
import { safeFileName } from "@/lib/export/files";

export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // No error reporting service to send this to — the app has no server. The
    // console is the only place a bug report can be copied from.
    console.error(error);
  }, [error]);

  const backUp = useCallback(async () => {
    setBusy(true);
    setFailed(false);
    try {
      const campaign = await ensureCampaign();
      const files = await exportCampaign(campaign.id);
      downloadZip(safeFileName(campaign.name) + ".zip", files);
    } catch {
      // The database itself may be what broke. Saying the backup failed is
      // better than a button that looks like it worked.
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, []);

  return (
    <main
      data-testid="app-error"
      className="flex h-screen flex-col items-center justify-center gap-5 px-6 text-center"
    >
      <div className="max-w-prose space-y-3">
        <h1 className="text-lg font-medium text-ink">
          Something went wrong while drawing the page.
        </h1>
        <p className="text-sm text-ink-muted">
          Your campaign is stored in this browser and this error did not touch
          it. Trying again usually redraws the page from the same, intact data.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => retry()}
          data-testid="app-error-retry"
          className="rounded border border-strong px-3 py-1 text-sm text-ink hover:bg-raised"
        >
          Try again
        </button>
        <button
          type="button"
          onClick={backUp}
          disabled={busy}
          data-testid="app-error-backup"
          className="rounded border border-hair px-3 py-1 text-sm text-ink-muted hover:border-strong hover:text-ink disabled:opacity-50"
        >
          {busy ? "Preparing…" : "Download a backup"}
        </button>
      </div>

      {failed && (
        <p className="text-xs text-blood" data-testid="app-error-backup-failed">
          The backup could not be created. The archive itself may be
          unreachable — leave this tab open and try again before reloading.
        </p>
      )}

      <details className="max-w-prose text-left text-xs text-ink-faint">
        <summary className="cursor-pointer">Technical detail</summary>
        <p className="mt-2 break-words font-mono">
          {error.message || "No message."}
        </p>
        {error.digest && <p className="mt-1 font-mono">digest: {error.digest}</p>}
      </details>
    </main>
  );
}
