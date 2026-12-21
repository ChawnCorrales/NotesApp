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
import { content, openApp } from "./helpers";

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

  await section(page, "Characters").dragTo(section(page, "Factions"));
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

  await section(page, "Characters").dragTo(section(page, "Factions"));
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
  await card("Quests").dragTo(card("Characters"));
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
