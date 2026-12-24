/**
 * Carrying a world into the next campaign, from the GM's side of it.
 *
 * One test. The integration suite already covers every table and every
 * reference that cannot survive a partial selection; what only a browser can
 * show is that the whole gesture works — fork, land in the new campaign, and
 * find the world there without the finished story.
 */

import { expect, test } from "@playwright/test";
import {
  createEntityFromTrailingWord,
  createNote,
  openApp,
  settle,
  typeInEditor,
} from "./helpers";

test("a forked campaign arrives with the world and not the old notes", async ({
  page,
}) => {
  await openApp(page);

  // A world worth carrying: one note, one entity recognised in it.
  await createNote(page, "Session 1");
  await typeInEditor(page, "The party met Marrow");
  await createEntityFromTrailingWord(page, "Marrow", "Characters");
  await settle(page);

  await page.getByTestId("campaign-switcher").click();
  await page.getByTestId("campaign-fork").click();

  const dialog = page.getByTestId("fork-dialog");
  await expect(dialog).toBeVisible();
  // The defaults are the point: the world comes, the session notes do not.
  await expect(page.getByTestId("fork-entities")).toBeChecked();
  await expect(page.getByTestId("fork-notes")).not.toBeChecked();

  await page.getByTestId("fork-name").fill("The Hollow Crown");
  await page.getByTestId("fork-confirm").click();
  await expect(dialog).toBeHidden();

  // Landed in the new campaign.
  await expect(page.getByTestId("campaign-switcher")).toContainText("The Hollow Crown");

  // The entity came with it. The canon counts entries per section rather than
  // listing names, so the count is what says Marrow arrived.
  await page
    .getByRole("navigation", { name: "Campaign navigation" })
    .getByRole("button", { name: "❦ All sections" })
    .click();
  // By section name, not by text: "Characters" is a substring of "Player
  // Characters", so a hasText filter would match either card.
  await expect(
    page.locator("[data-testid='canon-section'][data-section-name='Characters']"),
  ).toContainText("1 entry");

  // The notes stayed behind.
  await expect(page.getByTestId("recent-notes")).not.toContainText("Session 1");
});
