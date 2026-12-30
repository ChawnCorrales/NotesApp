/**
 * Telling the GM when the browser has not promised to keep their campaign
 * (STATE-OF-THE-APP §2).
 *
 * The rest of the suite pre-dismisses this banner through openApp, because a
 * persistent bar whose visibility depends on the browser's persist() policy
 * would shift the layout of every unrelated test. This spec is where it is
 * opted back in and actually driven.
 *
 * persist() is forced to refuse here rather than trusted to. Chrome decides
 * from site engagement, so a real answer differs between a developer's
 * browser and a CI runner — exactly the kind of environment dependence that
 * makes a suite flaky. Forcing it means a failure here is the app's fault.
 */

import { expect, test, type Page } from "@playwright/test";
import { createNote, openApp, settle } from "./helpers";

/** Makes the browser refuse persistent storage, before any app code runs. */
async function refusePersistence(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: {
        persisted: async () => false,
        persist: async () => false,
      },
    });
  });
}

const warning = (page: Page) => page.getByTestId("storage-warning");

test("an empty campaign is not warned about losing work it has not done", async ({
  page,
}) => {
  await refusePersistence(page);
  await openApp(page, { showStorageWarning: true });
  await settle(page);

  // The browser has refused, so the only thing keeping this quiet is the gate.
  await expect(warning(page)).toHaveCount(0);
});

test("the warning arrives with the first note, and carries the backup", async ({
  page,
}) => {
  await refusePersistence(page);
  await openApp(page, { showStorageWarning: true });
  await createNote(page, "Session 1");

  await expect(warning(page)).toBeVisible();
  await expect(warning(page)).toContainText("has not guaranteed storage");

  // The export already existed in the File menu. Someone about to lose a
  // campaign has no reason to open that menu, so it has to be reachable from
  // the warning itself.
  await expect(page.getByTestId("storage-backup")).toBeVisible();
});

test("dismissing the warning keeps it gone across a reload", async ({ page }) => {
  await refusePersistence(page);
  await openApp(page, { showStorageWarning: true });
  await createNote(page, "Session 1");
  await expect(warning(page)).toBeVisible();

  await page.getByTestId("storage-dismiss").click();
  await expect(warning(page)).toHaveCount(0);

  // A bar that returns every morning trains the GM to dismiss it unread.
  await page.reload();
  // A page that has not rendered yet carries no warning either, so wait for the
  // app to actually be back before reading anything into its absence.
  await expect(
    page.getByRole("navigation", { name: "Campaign navigation" }),
  ).toBeVisible();
  await expect(
    page.getByTestId("recent-notes").getByRole("button", { name: "Session 1", exact: true }),
  ).toBeVisible();
  await expect(warning(page)).toHaveCount(0);
});

test("the warning does not claim the transient-notice role", async ({ page }) => {
  // role="status" is this app's channel for what just happened — folder
  // notices, the undo toast. A persistent bar claiming it made getByRole
  // ambiguous across seven existing assertions, which is how this was found.
  await refusePersistence(page);
  await openApp(page, { showStorageWarning: true });
  await createNote(page, "Session 1");
  await expect(warning(page)).toBeVisible();

  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Storage warning" })).toBeVisible();
});
