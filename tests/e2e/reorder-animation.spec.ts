/**
 * Sections sliding to their new places.
 *
 * The animation is driven from JavaScript, so what is asserted is that the
 * browser was actually asked to animate — counted by wrapping `animate` before
 * the page loads. Watching for the movement itself would mean catching a
 * fifth of a second at the right moment, which is a flake waiting to happen.
 *
 * The second test is the one that matters most. The app's global
 * `prefers-reduced-motion` rule collapses CSS animations, and this is not one:
 * an animation driven from JavaScript is invisible to that rule, so without a
 * check of its own it would be the single thing on the screen that still
 * moved for someone who asked for stillness.
 */

import { expect, test, type Page } from "@playwright/test";
import {
  content,
  dragOnto,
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

async function sidebarOrder(page: Page) {
  return sidebar(page)
    .locator("[data-section-name]")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-section-name") ?? ""),
    );
}

/** Counts every call to `Element.animate` made by the page. */
async function countAnimations(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __slides: number };
    w.__slides = 0;
    const original = Element.prototype.animate;
    Element.prototype.animate = function (...args: Parameters<Animatable["animate"]>) {
      w.__slides += 1;
      return original.apply(this, args);
    };
  });
}

function slides(page: Page) {
  return page.evaluate(
    () => (window as unknown as { __slides: number }).__slides,
  );
}

test("a reordered section slides to its new place", async ({ page }) => {
  await countAnimations(page);
  await openApp(page);
  expect(await slides(page)).toBe(0);

  await dragOnto(page, section(page, "Characters"), section(page, "Factions"));
  await expect
    .poll(async () => (await sidebarOrder(page))[0])
    .toBe("Player Characters");

  // Every row between the two ends moved, so more than one of them travelled.
  expect(await slides(page)).toBeGreaterThan(1);
});

test("nothing slides for a GM who asked for less movement", async ({ page }) => {
  await countAnimations(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApp(page);

  await dragOnto(page, section(page, "Characters"), section(page, "Factions"));
  await expect
    .poll(async () => (await sidebarOrder(page))[0])
    .toBe("Player Characters");

  // The order still changed; it simply arrived there.
  expect(await slides(page)).toBe(0);
});

test("the Canon grid slides its cards too", async ({ page }) => {
  await countAnimations(page);
  await openApp(page);
  await sidebar(page).getByRole("button", { name: "❦ All sections" }).click();
  await expect(content(page).getByRole("heading", { level: 1 })).toBeVisible();

  const card = (name: string) =>
    content(page).locator(`[data-testid='canon-section'][data-section-name='${name}']`);

  const before = await slides(page);
  await dragOnto(page, card("Quests"), card("Characters"));
  await expect
    .poll(async () =>
      content(page)
        .locator("[data-testid='canon-section']")
        .first()
        .getAttribute("data-section-name"),
    )
    .toBe("Quests");

  expect(await slides(page)).toBeGreaterThan(before);
});

/*
 * A list that has merely been re-rendered has not been reordered. Positions
 * are re-recorded on every commit for this reason: something else moving a row
 * must not be banked up and spent on the next real reorder.
 */
test("opening a section does not set anything sliding", async ({ page }) => {
  await countAnimations(page);
  await openApp(page);

  await section(page, "Locations").click();
  await expect(content(page).getByText(/Nothing in Locations yet/)).toBeVisible();

  expect(await slides(page)).toBe(0);
});

/*
 * The card grids are not reordered by hand — they are alphabetical, and they
 * move when the search narrows them or their contents change. Those are
 * exactly the moments the GM is hunting for one particular card, which is when
 * having the grid jump underneath them is worst.
 */
test("entity cards slide as the filter narrows them", async ({ page }) => {
  await countAnimations(page);
  await openApp(page);

  for (const [note, sentence, name] of [
    ["S1", "The shop belongs to Marrow", "Marrow"],
    ["S2", "Beside him stands Alder", "Alder"],
    ["S3", "And the cutpurse Quill", "Quill"],
  ] as const) {
    await createNote(page, note);
    await typeInEditor(page, sentence);
    await createEntityFromTrailingWord(page, name, "Characters");
  }
  await settle(page);

  await section(page, "Characters").click();
  const cards = content(page).locator("[data-entity-name]");
  await expect(cards).toHaveCount(3);

  /*
   * Narrowed to Marrow alone, which sorts second — so it has to travel up into
   * the place Alder was in. Dropping the *last* card would have moved nothing
   * and let this pass without the feature.
   */
  const before = await slides(page);
  await content(page).getByLabel("Filter Characters").fill("marrow");
  await expect(cards).toHaveCount(1);

  expect(await slides(page)).toBeGreaterThan(before);
});

test("a filtered grid still arrives instantly under reduced motion", async ({
  page,
}) => {
  await countAnimations(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApp(page);

  for (const [note, sentence, name] of [
    ["S1", "The shop belongs to Marrow", "Marrow"],
    ["S2", "Beside him stands Alder", "Alder"],
  ] as const) {
    await createNote(page, note);
    await typeInEditor(page, sentence);
    await createEntityFromTrailingWord(page, name, "Characters");
  }
  await settle(page);

  await section(page, "Characters").click();
  await expect(content(page).locator("[data-entity-name]")).toHaveCount(2);
  await content(page).getByLabel("Filter Characters").fill("marrow");
  await expect(content(page).locator("[data-entity-name]")).toHaveCount(1);

  expect(await slides(page)).toBe(0);
});

/*
 * The same wiring, in another component. The hook itself is proven by the
 * tests above; what this guards is that this grid's tiles were actually
 * handed their refs, which is the part that is easy to leave out.
 */
test("a collection's tiles slide when one is taken out", async ({ page }) => {
  await countAnimations(page);
  await openApp(page);

  await createNote(page, "Session 12");
  await typeInEditor(page, "The shop belongs to Marrow");
  await createEntityFromTrailingWord(page, "Marrow", "Characters");
  await settle(page);

  // Invent the collection from the first entity, then file the second into it.
  await content(page).getByTestId("add-to-collection").click();
  await page.getByLabel("New collection name").fill("Arc One");
  await page.getByLabel("New collection name").press("Enter");
  await page.keyboard.press("Escape");

  await createNote(page, "Session 13");
  await typeInEditor(page, "Beside him stands Alder");
  await createEntityFromTrailingWord(page, "Alder", "Characters");
  await settle(page);
  await content(page).getByTestId("add-to-collection").click();
  await page
    .getByRole("menu", { name: "Collections" })
    .getByText("Arc One")
    .click();
  await page.keyboard.press("Escape");

  await sidebar(page).getByRole("button", { name: "◫ All collections" }).click();
  await content(page).getByTestId("collection-card").first().click();

  const tiles = content(page).getByTestId("collection-entity");
  await expect(tiles).toHaveCount(2);

  // Alder is in front, so taking it out gives Marrow somewhere to travel from.
  await expect(tiles.first()).toContainText("Alder");
  const before = await slides(page);
  await content(page).getByLabel("Remove Alder from collection").click();
  await expect(tiles).toHaveCount(1);

  expect(await slides(page)).toBeGreaterThan(before);
});
