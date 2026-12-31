/**
 * The workspace shell: Campaign Canon, sections, tabs, toolbar, global create.
 *
 * These check the app behaves like a workspace rather than a single document —
 * that things stay open, that the Canon is browsable, and that a section can be
 * reshaped without touching what is filed under it.
 */

import { expect, test, type Page } from "@playwright/test";
import {
  createEntityFromTrailingWord,
  createNote,
  openApp,
  readStore,
  typeInEditor,
} from "./helpers";

function sections(page: Page) {
  return page.locator('[data-testid="canon-section"]');
}

function tabs(page: Page) {
  return page.locator('[data-testid="tab"]');
}

function section(page: Page, name: string) {
  return page.locator(`[data-testid="canon-section"][data-section-name="${name}"]`);
}

test("opens on the Campaign Canon with a card per section", async ({ page }) => {
  await openApp(page);

  await expect(sections(page)).toHaveCount(12);
  await expect(section(page, "Characters")).toBeVisible();
  await expect(section(page, "Locations")).toBeVisible();
  await expect(section(page, "Deities")).toBeVisible();
});

test("a section card opens that section, and counts reflect the notes", async ({
  page,
}) => {
  await openApp(page);

  // Nothing filed yet.
  await expect(section(page, "Characters")).toContainText("0 entries");

  await createNote(page, "Session 1");
  await typeInEditor(page, "The party meets Marrow");
  await createEntityFromTrailingWord(page, "Marrow", "Characters");

  await page
    .getByRole("navigation", { name: "Campaign navigation" })
    .getByRole("button", { name: "❦ All sections" })
    .click();

  await expect(section(page, "Characters")).toContainText("1 entry");

  await section(page, "Characters").getByRole("button").first().click();
  await expect(page.getByLabel("Section name")).toHaveValue("Characters");
  await expect(page.locator('[data-testid="section-entity"]')).toHaveCount(1);
});

test("sections can be renamed, recoloured and hidden", async ({ page }) => {
  await openApp(page);

  await section(page, "Deities").getByRole("button", { name: "Edit Deities" }).click();

  const nameField = page.getByLabel("Section name");
  await nameField.fill("Powers That Be");
  await page.getByRole("button", { name: "Icon ♆" }).click();
  // Enter commits, same as the Done button. Used here because the card sits low
  // in a grid that reflows as each edit saves, and clicking mid-reflow is a
  // fight with the layout rather than a test of the feature.
  await nameField.press("Enter");

  await expect(section(page, "Powers That Be")).toBeVisible();
  await expect(section(page, "Deities")).toHaveCount(0);

  // Hiding takes it off the board without destroying anything.
  await section(page, "Powers That Be")
    .getByRole("button", { name: "Edit Powers That Be" })
    .click();
  // Hide commits by itself, so there is no Enter to press afterwards. There
  // used to be, and it was a race: hiding reflows the grid and unmounts the
  // editor card, so the press landed on a detached input and failed with
  // "element was detached from the DOM". It only ever surfaced under full-suite
  // contention, which is why it sat here for a while looking harmless.
  await page.getByRole("button", { name: "Hide" }).click();

  await expect(sections(page)).toHaveCount(11);
  await expect(page.getByRole("button", { name: /Show hidden \(1\)/ })).toBeVisible();
});

test("a new section can be created and ordered", async ({ page }) => {
  await openApp(page);

  await page.getByRole("button", { name: "+ New section" }).click();
  const nameField = page.getByLabel("Section name");
  await nameField.fill("Ships");
  await nameField.press("Enter");

  await expect(section(page, "Ships")).toBeVisible();
  await expect(sections(page)).toHaveCount(13);

  const names = () =>
    sections(page).evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-section-name")),
    );

  // A new section lands last.
  await expect.poll(names).toEqual(expect.arrayContaining(["Ships"]));
  expect((await names()).at(-1)).toBe("Ships");

  await section(page, "Ships").getByRole("button", { name: "Move Ships earlier" }).click();

  /*
   * Against storage, not the grid. The earlier comment here had it backwards:
   * the arrow renders `sort-preview.tsx`'s optimistic order and fires the write
   * without awaiting it, so the grid redrawing is not the reorder being saved,
   * and polling the DOM would pass on the preview alone.
   */
  await expect
    .poll(async () => {
      const types = (await readStore(page, "entityTypes")) as {
        name: string;
        sortOrder: number;
        hidden?: boolean;
      }[];
      return types
        .filter((t) => !t.hidden)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((t) => t.name)
        .at(-2);
    })
    .toBe("Ships");
});

test("tabs keep separate views open", async ({ page }) => {
  await openApp(page);

  await expect(tabs(page)).toHaveCount(1);

  await createNote(page, "Session 1");
  await typeInEditor(page, "The party made camp.");

  // A second tab starts on the Canon, leaving the note where it was.
  await page.getByRole("button", { name: "New tab" }).click();
  await expect(tabs(page)).toHaveCount(2);
  await expect(sections(page).first()).toBeVisible();

  await tabs(page).first().click();
  await expect(page.getByLabel("Note title")).toHaveValue("Session 1");

  await tabs(page).nth(1).click();
  await expect(sections(page).first()).toBeVisible();
});

test("closing a tab returns to its neighbour", async ({ page }) => {
  await openApp(page);

  await createNote(page, "Session 1");
  await page.getByRole("button", { name: "New tab" }).click();
  await expect(tabs(page)).toHaveCount(2);

  await tabs(page).nth(1).getByRole("button", { name: /^Close/ }).click();

  await expect(tabs(page)).toHaveCount(1);
  await expect(page.getByLabel("Note title")).toHaveValue("Session 1");
});

test("the toolbar navigates and the global button creates", async ({ page }) => {
  await openApp(page);

  await page.getByRole("menuitem", { name: "View" }).click();
  // "Mind map" appears twice in this menu: once to navigate, once under
  // "Start on". The first is the navigation item.
  await page.getByRole("menuitem", { name: "Mind map" }).first().click();
  await expect(page.getByText("The map is empty.")).toBeVisible();

  await page.getByRole("menuitem", { name: "View" }).click();
  await page.getByRole("menuitem", { name: "Campaign canon" }).first().click();
  await expect(sections(page).first()).toBeVisible();

  await page.getByTestId("global-create").click();
  await page.getByRole("menuitem", { name: "New note" }).click();
  await expect(page.getByLabel("Note title")).toBeVisible();
});

test("the sidebar can be hidden from the View menu", async ({ page }) => {
  await openApp(page);

  const sidebar = page.getByRole("navigation", { name: "Campaign navigation" });
  await expect(sidebar).toBeVisible();

  await page.getByRole("menuitem", { name: "View" }).click();
  await page.getByRole("menuitem", { name: "Hide sidebar" }).click();

  await expect(sidebar).toBeHidden();
});

/*
 * Reaching the mind map.
 *
 * It is the view the GM comes back to between everything else, and every way
 * of getting to it — the sidebar, the View menu, the palette — hands the
 * current tab over, so whatever was being read has to be found again
 * afterwards. The button in the top bar takes them to the map's own tab.
 */
test("the top bar opens the mind map without closing what was open", async ({
  page,
}) => {
  await openApp(page);
  await createNote(page, "Session 1");
  await expect(tabs(page)).toHaveCount(1);

  await page.getByTestId("open-mind-map").click();

  await expect(page.getByText("The map is empty.")).toBeVisible();
  await expect(tabs(page)).toHaveCount(2);

  // The note is still where it was, rather than having been navigated away.
  await tabs(page).first().click();
  await expect(page.getByLabel("Note title")).toHaveValue("Session 1");
});

/* Otherwise every trip to the map would leave another copy behind. */
test("the top bar returns to the map's tab rather than opening another", async ({
  page,
}) => {
  await openApp(page);
  await createNote(page, "Session 1");

  await page.getByTestId("open-mind-map").click();
  await expect(tabs(page)).toHaveCount(2);

  await tabs(page).first().click();
  await expect(page.getByLabel("Note title")).toHaveValue("Session 1");

  await page.getByTestId("open-mind-map").click();
  await expect(page.getByText("The map is empty.")).toBeVisible();
  await expect(tabs(page)).toHaveCount(2);
});

test("the top bar marks itself while the map is the view", async ({ page }) => {
  await openApp(page);
  const button = page.getByTestId("open-mind-map");
  await expect(button).not.toHaveAttribute("aria-current", "page");

  await button.click();
  await expect(page.getByText("The map is empty.")).toBeVisible();
  await expect(button).toHaveAttribute("aria-current", "page");
});

/*
 * A map reached the old way is still the map, so the button has to find it
 * rather than open a second one beside it.
 */
test("the top bar finds a map opened from the sidebar", async ({ page }) => {
  await openApp(page);

  await page
    .getByRole("navigation", { name: "Campaign navigation" })
    .getByRole("button", { name: "Mind map" })
    .click();
  await expect(page.getByText("The map is empty.")).toBeVisible();
  await expect(tabs(page)).toHaveCount(1);

  await page.getByTestId("open-mind-map").click();
  await expect(tabs(page)).toHaveCount(1);
  await expect(page.getByText("The map is empty.")).toBeVisible();
});

/* Focus mode is the document and nothing else; the palette still reaches it. */
test("the top-bar button is gone in focus mode", async ({ page }) => {
  await openApp(page);
  await expect(page.getByTestId("open-mind-map")).toBeVisible();

  await page.getByRole("menuitem", { name: "View" }).click();
  await page.getByRole("menuitem", { name: "Focus mode" }).click();

  await expect(page.getByTestId("open-mind-map")).toBeHidden();
});
