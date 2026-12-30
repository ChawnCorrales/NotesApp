/**
 * Reaching a second campaign, and still being in it after a reload.
 *
 * One test, because it is the only claim the cheaper suites cannot make: that
 * the remembered choice survives a real page load and beats the fallback that
 * would otherwise drag the GM back.
 *
 * That fallback is not hypothetical. ensureCampaign ends at pickCampaign, which
 * opens whichever campaign holds the most notes and entities — written after
 * two campaigns were provisioned milliseconds apart and the app opened the
 * empty one while every note sat on disk. So this test gives the first campaign
 * a note before starting the second: without the remembered choice, the reload
 * lands back on the campaign with content, every time.
 */

import { expect, test } from "@playwright/test";
import { createNote, openApp } from "./helpers";

test("a campaign started and named is still open after a reload", async ({ page }) => {
  await openApp(page);

  // Content in the first campaign, so the fallback has somewhere to pull back to.
  await createNote(page, "Session 1");

  const switcher = page.getByTestId("campaign-switcher");
  await switcher.click();
  await page.getByTestId("campaign-new").click();

  /*
   * Not "the switcher says Untitled Campaign": the first campaign is called
   * that too, so the switcher said it before the click as well. Left there,
   * this test passed with a New campaign button that did nothing at all - the
   * fill below simply renamed the first campaign, and every assertion after it
   * agreed. What only the new campaign has is an empty Recent list, the first
   * one having been given a note above.
   */
  await expect(
    page
      .getByTestId("recent-notes")
      .getByRole("button", { name: "Session 1", exact: true }),
  ).toHaveCount(0);

  // The name lives on the canon heading, and creating a note left us in the
  // editor, so go there before naming it.
  await page
    .getByRole("navigation", { name: "Campaign navigation" })
    .getByRole("button", { name: "❦ All sections" })
    .click();

  const name = page.getByTestId("campaign-name");
  await expect(name).toHaveValue("Untitled Campaign");
  await name.fill("The Hollow Crown");
  await expect(switcher).toContainText("The Hollow Crown");

  await page.reload();

  // Still the new campaign, not the one holding the note.
  await expect(page.getByTestId("campaign-switcher")).toContainText(
    "The Hollow Crown",
  );
  await page
    .getByRole("navigation", { name: "Campaign navigation" })
    .getByRole("button", { name: "❦ All sections" })
    .click();
  await expect(page.getByTestId("campaign-name")).toHaveValue("The Hollow Crown");
});
