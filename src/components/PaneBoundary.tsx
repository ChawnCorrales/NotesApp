"use client";

/**
 * Keeps one broken view from taking the whole app down with it.
 *
 * The route-level `app/error.tsx` is the net under everything, but it replaces
 * the entire page: a crash while drawing the mind map would cost the GM their
 * sidebar, their tabs and their place. This boundary sits around the active
 * pane only, so the rest of the chrome survives and the obvious recovery —
 * switch to another tab — is still available.
 *
 * `catchError` rather than a hand-rolled React boundary because it knows about
 * the framework: `redirect()` and `notFound()` throw internally, and a plain
 * boundary would swallow them.
 *
 * Note that this app is a single route. Next clears a caught error on client
 * navigation, which never happens here, so the caller is responsible for
 * keying this per view — see `viewKey` in AppShell.
 */

import { catchError, type ErrorInfo } from "next/error";

/**
 * JavaScript can throw anything, and the error on ErrorInfo is typed as
 * unknown to say so — the example in the Next docs reads error.message
 * straight off it, which does not actually compile. Narrow rather than cast,
 * so a thrown string or a plain object still yields something readable
 * instead of "undefined".
 */
function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "No message.";
}

function PaneFallback(
  props: { label: string },
  { error, retry }: ErrorInfo,
) {
  return (
    <div
      // role="alert" rather than "status": something has just failed, and
      // "status" is this app's transient-notice channel, which the e2e suite
      // reads with getByRole("status").
      role="alert"
      data-testid="pane-error"
      className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center"
    >
      <div className="max-w-prose space-y-2">
        <h2 className="text-sm font-medium text-ink">
          {props.label} could not be displayed.
        </h2>
        <p className="text-xs text-ink-muted">
          The rest of the app is still working and nothing has been lost — open
          another tab, or try drawing this one again.
        </p>
      </div>

      <button
        type="button"
        onClick={() => retry()}
        data-testid="pane-error-retry"
        className="rounded border border-strong px-3 py-1 text-xs text-ink hover:bg-raised"
      >
        Try again
      </button>

      <details className="max-w-prose text-left text-xs text-ink-faint">
        <summary className="cursor-pointer">Technical detail</summary>
        <p className="mt-2 break-words font-mono">
          {messageOf(error)}
        </p>
      </details>
    </div>
  );
}

export const PaneBoundary = catchError(PaneFallback);
