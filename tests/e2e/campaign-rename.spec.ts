/**
 * Naming the campaign (STATE-OF-THE-APP §3).
 *
 * One test, deliberately. The service and component suites already cover what
 * is stored and what re-renders; the only claim left that needs a real browser
 * is that the name survives a reload — which is the whole point of renaming
 * something in an app whose data never leaves this machine.
 */

import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

test("a renamed campaign keeps its name across a reload", async ({ page }) => {
  await openApp(page);

  const name = page.getByTestId("campaign-name");
  await expect(name).toHaveValue("Untitled Campaign");

  await name.fill("The Hollow Crown");

  // The sidebar header reads the same context, so it is the visible proof that
  // the rename reached the rest of the app rather than just the field.
  await expect(
    page.getByRole("navigation", { name: "Campaign navigation" }),
  ).toContainText("The Hollow Crown");

  await page.reload();
  await expect(page.getByTestId("campaign-name")).toHaveValue("The Hollow Crown");
});
