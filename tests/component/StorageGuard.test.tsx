/**
 * Saying so when the browser has not promised to keep the campaign
 * (STATE-OF-THE-APP §2).
 *
 * The bug being fixed is the word "silently": a best-effort IndexedDB can be
 * evicted under disk pressure and the GM finds out by opening an empty app.
 * So these check the two halves that matter — that a refusal is surfaced, and
 * that a grant stays out of the way. A warning shown to everyone is a warning
 * nobody reads, which would leave the real case just as invisible.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CampaignProvider } from "@/components/campaign-context";
import { StorageGuard } from "@/components/StorageGuard";
import { resetDatabase } from "../helpers/campaign";

/**
 * Replaces only navigator.storage, rather than the whole navigator: userEvent
 * reads other things off it, and swapping it wholesale breaks the clicks.
 */
function answerPersistWith(result: boolean | "absent"): Promise<void> {
  if (result === "absent") {
    Reflect.deleteProperty(navigator, "storage");
    return Promise.resolve();
  }
  // Resolves once the component has actually asked, so a test that expects
  // silence can wait for the answer rather than for an arbitrary tick.
  let asked: () => void;
  const answered = new Promise<void>((resolve) => {
    asked = resolve;
  });
  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: {
      persisted: async () => false,
      persist: async () => {
        asked();
        return result;
      },
    },
  });
  return answered;
}

beforeEach(async () => {
  await resetDatabase();
  window.localStorage.clear();
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "storage");
});

function renderGuard() {
  return render(
    <CampaignProvider>
      <StorageGuard />
    </CampaignProvider>,
  );
}

describe("the storage warning", () => {
  it("appears when the browser refuses to persist the campaign", async () => {
    answerPersistWith(false);
    renderGuard();

    const warning = await screen.findByTestId("storage-warning");
    expect(warning.textContent).toMatch(/has not guaranteed storage/i);
  });

  it("offers the backup in the warning itself", async () => {
    // The export already existed; it lived in a File menu that someone about
    // to lose a campaign has no reason to open. Reaching it has to be part of
    // being told about the risk.
    answerPersistWith(false);
    renderGuard();

    expect(await screen.findByTestId("storage-backup")).toBeTruthy();
  });

  it("stays out of the way once the browser has promised to keep the data", async () => {
    const answered = answerPersistWith(true);
    renderGuard();

    // Wait for the request to be answered before concluding it stayed quiet,
    // otherwise this would pass simply by running before the effect did.
    await act(async () => {
      await answered;
    });
    expect(screen.queryByTestId("storage-warning")).toBeNull();
  });

  it("warns when there is no Storage API to ask at all", async () => {
    answerPersistWith("absent");
    renderGuard();

    expect(await screen.findByTestId("storage-warning")).toBeTruthy();
  });

  it("does not come back after it has been dismissed", async () => {
    answerPersistWith(false);
    const first = renderGuard();

    await userEvent.click(await screen.findByTestId("storage-dismiss"));
    expect(screen.queryByTestId("storage-warning")).toBeNull();

    // A bar that returns every morning trains the GM to dismiss it unread,
    // which costs more than it protects.
    first.unmount();
    const answered = answerPersistWith(false);
    renderGuard();
    await act(async () => {
      await answered;
    });
    expect(screen.queryByTestId("storage-warning")).toBeNull();
  });
});
