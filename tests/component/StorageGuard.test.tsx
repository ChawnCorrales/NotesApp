/**
 * Saying so when the browser has not promised to keep the campaign
 * (STATE-OF-THE-APP §2).
 *
 * The bug being fixed is the word "silently": a best-effort IndexedDB can be
 * evicted under disk pressure and the GM finds out by opening an empty app.
 * So these check the halves that matter — that a refusal is surfaced, that a
 * grant stays out of the way, and that the warning waits until there is
 * something to lose. A warning shown to everyone is a warning nobody reads,
 * which would leave the real case just as invisible.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CampaignProvider } from "@/components/campaign-context";
import { StorageGuard } from "@/components/StorageGuard";
import {
  createNoteWithText,
  createTestCampaign,
  resetDatabase,
  type TestCampaign,
} from "../helpers/campaign";

let fixture: TestCampaign;

/**
 * Replaces only navigator.storage, rather than the whole navigator: userEvent
 * reads other things off it, and swapping it wholesale breaks the clicks.
 *
 * Returns a promise that resolves once the component has actually asked, so a
 * test expecting silence can wait for the answer rather than an arbitrary tick.
 */
function answerPersistWith(result: boolean | "absent"): Promise<void> {
  if (result === "absent") {
    Reflect.deleteProperty(navigator, "storage");
    return Promise.resolve();
  }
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

/** Gives the campaign something worth protecting. */
async function writeSomething() {
  await createNoteWithText(fixture.campaign.id, "Session 1", "The gate opened.");
}

beforeEach(async () => {
  await resetDatabase();
  fixture = await createTestCampaign();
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
    await writeSomething();
    answerPersistWith(false);
    renderGuard();

    const warning = await screen.findByTestId("storage-warning");
    expect(warning.textContent).toMatch(/has not guaranteed storage/i);
  });

  it("offers the backup in the warning itself", async () => {
    // The export already existed; it lived in a File menu that someone about
    // to lose a campaign has no reason to open. Reaching it has to be part of
    // being told about the risk.
    await writeSomething();
    answerPersistWith(false);
    renderGuard();

    expect(await screen.findByTestId("storage-backup")).toBeTruthy();
  });

  it("warns when there is no Storage API to ask at all", async () => {
    await writeSomething();
    answerPersistWith("absent");
    renderGuard();

    expect(await screen.findByTestId("storage-warning")).toBeTruthy();
  });

  it("stays quiet until the GM has written something to lose", async () => {
    // An empty campaign is the first thing a new user sees. Warning them about
    // losing work they have not done yet is frightening and untrue, and it is
    // the one moment the app most needs to look welcoming.
    const answered = answerPersistWith(false);
    renderGuard();

    await act(async () => {
      await answered;
    });
    expect(screen.queryByTestId("storage-warning")).toBeNull();
  });

  it("stays out of the way once the browser has promised to keep the data", async () => {
    await writeSomething();
    const answered = answerPersistWith(true);
    renderGuard();

    // Wait for the request to be answered before concluding it stayed quiet,
    // otherwise this would pass simply by running before the effect did.
    await act(async () => {
      await answered;
    });
    expect(screen.queryByTestId("storage-warning")).toBeNull();
  });

  it("does not come back after it has been dismissed", async () => {
    await writeSomething();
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
