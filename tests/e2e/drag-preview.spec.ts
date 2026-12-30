/**
 * Watching a dragged section find its place.
 *
 * The order of the sections is the GM's filing system, and reordering it used
 * to mean dropping a row and then reading the redrawn list to see what had
 * happened. The list now parts as the row is carried over it, so the answer is
 * already on screen while there is still time to change it.
 *
 * Every test here looks at the list *mid-gesture*, with the drag still in
 * hand — which is the only place the behaviour exists. Waiting until after the
 * release would be testing the reorder, which `section-reorder.spec.ts`
 * already covers.
 */

import { expect, test, type Page } from "@playwright/test";
import { content, liftOnto, openApp, sectionsStored } from "./helpers";

function sidebar(page: Page) {
  return page.getByRole("navigation", { name: "Campaign navigation" });
}

function section(page: Page, name: string) {
  return sidebar(page).locator(`[data-section-name="${name}"]`);
}

async function sidebarOrder(page: Page) {
  return sidebar(page)
    .locator("[data-section-name]")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-section-name") ?? ""),
    );
}

async function gridOrder(page: Page) {
  return content(page)
    .locator("[data-testid='canon-section']")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-section-name") ?? ""),
    );
}

async function openCanon(page: Page) {
  await sidebar(page).getByRole("button", { name: "❦ All sections" }).click();
  await expect(content(page).getByRole("heading", { level: 1 })).toBeVisible();
}

test("the list parts to show where a section will land", async ({ page }) => {
  await openApp(page);
  const before = await sidebarOrder(page);
  expect(before.slice(0, 4)).toEqual([
    "Characters",
    "Player Characters",
    "Locations",
    "Factions",
  ]);

  await liftOnto(page, section(page, "Characters"), section(page, "Factions"));

  // Still held. The rows have already moved out of the way.
  await expect
    .poll(async () => (await sidebarOrder(page)).slice(0, 4))
    .toEqual(["Player Characters", "Locations", "Factions", "Characters"]);

  await page.mouse.up();
});

/*
 * The promise the preview makes. Anything less than this — a gap that opens
 * somewhere other than where the row lands — would be worse than no preview at
 * all, because the GM would have stopped reading the list afterwards.
 */
test("what the list shows while a section is held is what gets stored", async ({
  page,
}) => {
  await openApp(page);

  await liftOnto(page, section(page, "Locations"), section(page, "Characters"));
  const held = await sidebarOrder(page);
  expect(held[0]).toBe("Locations");
  await page.mouse.up();

  // The drop commits without being awaited - `sort-preview.tsx` fires the write
  // and returns - so a reload on its heels can read the old order straight back.
  // Waiting on storage here is also this test's own claim, stated once: what the
  // list showed mid-gesture is what ends up on disk.
  await sectionsStored(page, held);

  await page.reload();
  await expect(section(page, "Characters")).toBeVisible();
  expect(await sidebarOrder(page)).toEqual(held);
});

test("a section released outside the list leaves the order alone", async ({
  page,
}) => {
  await openApp(page);
  const before = await sidebarOrder(page);

  await liftOnto(page, section(page, "Characters"), section(page, "Factions"));
  await expect
    .poll(async () => (await sidebarOrder(page))[0])
    .toBe("Player Characters");

  // Carried back out of the list and dropped on nothing.
  const away = await sidebar(page).getByLabel("Search").boundingBox();
  await page.mouse.move(away!.x + 10, away!.y + 5, { steps: 8 });
  await page.mouse.up();

  await expect.poll(async () => sidebarOrder(page)).toEqual(before);
});

/*
 * Escape is the standard way out of a drag, and the browser reports a drag
 * cancelled that way exactly as it reports one it merely refused to accept —
 * same event, same empty drop effect, same last pointer position. Telling them
 * apart is why the drop event is what commits rather than the drag ending.
 */
test("Escape puts the rows back", async ({ page }) => {
  await openApp(page);
  const before = await sidebarOrder(page);

  await liftOnto(page, section(page, "Characters"), section(page, "Factions"));
  await expect
    .poll(async () => (await sidebarOrder(page))[0])
    .toBe("Player Characters");

  await page.keyboard.press("Escape");
  await page.mouse.up();

  await expect.poll(async () => sidebarOrder(page)).toEqual(before);
});

test("the Canon grid parts as a card crosses it", async ({ page }) => {
  await openApp(page);
  await openCanon(page);

  const card = (name: string) =>
    content(page).locator(`[data-testid='canon-section'][data-section-name='${name}']`);

  await liftOnto(page, card("Quests"), card("Characters"));
  await expect.poll(async () => (await gridOrder(page))[0]).toBe("Quests");

  await page.mouse.up();
  await expect.poll(async () => (await sidebarOrder(page))[0]).toBe("Quests");
});

/*
 * The parting is information, not decoration: it says where the row is going.
 * Someone who has asked their system for less movement still needs to know
 * that, so the list still rearranges — it simply arrives rather than sliding,
 * which `reorder-animation.spec.ts` checks.
 */
test("the list still parts for a GM who asked for less movement", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApp(page);

  await liftOnto(page, section(page, "Characters"), section(page, "Factions"));
  await expect
    .poll(async () => (await sidebarOrder(page)).slice(0, 4))
    .toEqual(["Player Characters", "Locations", "Factions", "Characters"]);

  await page.mouse.up();
});


/*
 * Hidden sections are not on screen but are still in the order, and a reorder
 * of the ones that are shown has to leave them where they were rather than
 * renumbering around them — which is how one would get lost, or two end up
 * claiming the same place.
 *
 * Reordered from the keyboard rather than by dragging. Hiding a section puts a
 * "Show hidden" button in the header, which reflows the grid under a pointer
 * already placed, so the drag picks up a card other than the one aimed at. The
 * subject here is what becomes of the section that is *not* on screen, and the
 * keyboard reaches the same code by a route that cannot miss.
 */
test("a hidden section keeps its place while the rest are reordered", async ({
  page,
}) => {
  await openApp(page);
  await openCanon(page);

  const card = (name: string) =>
    content(page).locator(`[data-testid='canon-section'][data-section-name='${name}']`);

  const full = await gridOrder(page);
  const hiddenAt = full.indexOf("Locations");
  expect(hiddenAt).toBeGreaterThan(0);

  // Hiding it takes the card off the grid, edit panel and all, so there is no
  // "Done" left to press.
  await card("Locations").getByLabel("Edit Locations").click();
  await content(page).getByRole("button", { name: "Hide", exact: true }).click();
  await expect.poll(async () => gridOrder(page)).not.toContain("Locations");

  await section(page, "Quests").focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(async () => (await sidebarOrder(page)).indexOf("Quests")).toBe(4);

  /*
   * Showing it again drops straight back into the panel it was hidden from,
   * which is a card in edit mode rather than a card — so it has to be closed
   * before the grid can be read.
   */
  await content(page).getByRole("button", { name: /Show hidden/ }).click();
  await content(page).getByRole("button", { name: "Done" }).click();
  await expect.poll(async () => gridOrder(page)).toContain("Locations");

  const after = await gridOrder(page);
  expect(after).toHaveLength(full.length);
  expect(after[hiddenAt]).toBe("Locations");
});
