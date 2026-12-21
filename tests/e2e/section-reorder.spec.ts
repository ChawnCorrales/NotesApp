/**
 * Reordering Canon sections by dragging them.
 *
 * The order of the sections is the GM's own filing system, and the sidebar is
 * the list they actually look at — so it was the one place that order could
 * not be changed. The Canon grid offered it, by arrow buttons and by dragging
 * a card.
 *
 * Only a real browser has a DataTransfer, so the gesture can only be exercised
 * end to end. What is asserted is never "the drag happened": it is the order
 * the GM is left looking at, and that the order survives a reload, since a
 * reorder that is not written down is just a trick of the current render.
 */

import { expect, test, type Page } from "@playwright/test";
import {
  content,
  createEntityFromTrailingWord,
  createNote,
  openApp,
  settle,
  typeInEditor,
} from "./helpers";

function sidebar(page: Page) {
  return page.getByRole("navigation", { name: "Campaign navigation" });
}

function section(page: Page, name: string) {
  return sidebar(page).locator(`[data-section-name="${name}"]`);
}

/** The sidebar's sections, in the order they are shown. */
async function sidebarOrder(page: Page) {
  return sidebar(page)
    .locator("[data-section-name]")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-section-name") ?? ""),
    );
}

/** The Canon grid's sections, in the order they are shown. */
async function gridOrder(page: Page) {
  return content(page)
    .locator("[data-testid='canon-section']")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-section-name") ?? ""),
    );
}

/**
 * A note in the sidebar's Recent list, which really is draggable.
 *
 * Reached by role rather than by text: the row's label is a span inside the
 * button, and dragging a span starts no drag at all — which makes a test that
 * asks for nothing to happen pass without ever trying.
 */
function draggableNote(page: Page, title: string) {
  return page
    .getByTestId("recent-notes")
    .getByRole("button", { name: title, exact: true });
}

async function openCanon(page: Page) {
  await sidebar(page).getByRole("button", { name: "❦ All sections" }).click();
  await expect(content(page).getByRole("heading", { level: 1 })).toBeVisible();
}

test("a section dragged onto another takes its place", async ({ page }) => {
  await openApp(page);
  const before = await sidebarOrder(page);

  // Characters leads the list; Factions sits two below it.
  expect(before.slice(0, 4)).toEqual([
    "Characters",
    "Player Characters",
    "Locations",
    "Factions",
  ]);

  await section(page, "Characters").dragTo(section(page, "Factions"));

  await expect
    .poll(async () => (await sidebarOrder(page)).slice(0, 4))
    .toEqual(["Player Characters", "Locations", "Factions", "Characters"]);
});

test("dragging a section upwards puts it above the one it landed on", async ({
  page,
}) => {
  await openApp(page);

  await section(page, "Factions").dragTo(section(page, "Characters"));

  await expect
    .poll(async () => (await sidebarOrder(page)).slice(0, 4))
    .toEqual(["Factions", "Characters", "Player Characters", "Locations"]);
});

test("the new order is still there after a reload", async ({ page }) => {
  await openApp(page);
  await section(page, "Locations").dragTo(section(page, "Characters"));
  await expect
    .poll(async () => (await sidebarOrder(page))[0])
    .toBe("Locations");

  await page.reload();
  await expect(sidebar(page).locator("[data-section-name]").first()).toBeVisible();
  expect((await sidebarOrder(page))[0]).toBe("Locations");
});

/*
 * The sidebar and the Canon grid are the same list. A GM who reorders in one
 * and then looks at the other has every right to expect what they just did.
 */
test("the Canon grid shows an order set from the sidebar", async ({ page }) => {
  await openApp(page);
  await section(page, "Items").dragTo(section(page, "Characters"));
  await expect.poll(async () => (await sidebarOrder(page))[0]).toBe("Items");

  await openCanon(page);
  expect((await gridOrder(page))[0]).toBe("Items");
});

test("a section dragged in the Canon grid moves the sidebar too", async ({
  page,
}) => {
  await openApp(page);
  await openCanon(page);

  const card = (name: string) =>
    content(page).locator(`[data-testid='canon-section'][data-section-name='${name}']`);
  await card("Quests").dragTo(card("Characters"));

  await expect.poll(async () => (await gridOrder(page))[0]).toBe("Quests");
  expect((await sidebarOrder(page))[0]).toBe("Quests");
});

/*
 * The sidebar row is a drop target twice over: a section lands *as* that row,
 * an entity lands *in* it. Getting those the wrong way round would either
 * scramble the GM's filing or silently refuse to file anything.
 */
test("an entity dropped on a section still files it there", async ({ page }) => {
  await openApp(page);
  await createNote(page, "Session 1");
  await typeInEditor(page, "The party meets Marrow at dusk.");
  await createEntityFromTrailingWord(page, "Marrow", "Characters");
  await settle(page);

  const orderBefore = await sidebarOrder(page);

  await section(page, "Characters").click();
  const marrow = content(page).locator("[data-entity-name='Marrow']");
  await expect(marrow).toBeVisible();
  await marrow.dragTo(section(page, "Locations"));

  // Filed under Locations, and nothing has been reordered.
  await section(page, "Locations").click();
  await expect(content(page).locator("[data-entity-name='Marrow']")).toBeVisible();
  expect(await sidebarOrder(page)).toEqual(orderBefore);
});

/* A note is neither of those things, so it moves nothing and files nothing. */
test("a note dropped on a section reorders nothing", async ({ page }) => {
  await openApp(page);
  await createNote(page, "Session 1");
  await settle(page);

  const orderBefore = await sidebarOrder(page);
  await draggableNote(page, "Session 1").dragTo(section(page, "Factions"));

  expect(await sidebarOrder(page)).toEqual(orderBefore);
});

/*
 * What is being dragged now travels in the drag itself rather than in the
 * page's state, so a card that was picked up and abandoned cannot be moved by
 * whatever is dropped next.
 *
 * This is a contract rather than a fixed bug: the old grid kept the moving
 * card in state and accepted any drop on a card, which looks like it should
 * misfire this way, but it could not be made to. The invariant is worth
 * holding whichever way that went.
 */
test("a card picked up and abandoned does not move on the next drop", async ({
  page,
}) => {
  await openApp(page);
  await createNote(page, "Session 1");
  await settle(page);
  await openCanon(page);

  const card = (name: string) =>
    content(page).locator(`[data-testid='canon-section'][data-section-name='${name}']`);
  const orderBefore = await gridOrder(page);

  // Picked up, then let go somewhere that is not a section.
  await card("Characters").dragTo(sidebar(page).getByPlaceholder("Search…"));
  expect(await gridOrder(page)).toEqual(orderBefore);

  // Something else entirely, dropped on a card.
  await draggableNote(page, "Session 1").dragTo(card("Factions"));

  expect(await gridOrder(page)).toEqual(orderBefore);
});
