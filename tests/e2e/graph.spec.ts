/**
 * The campaign mind map (PRD sections 16-18).
 *
 * The graph is meant to emerge from writing rather than be built. These tests
 * check that what emerges is correct: one node per entity, edges for stated
 * relationships, and nodes that lead back to the entity they represent.
 */

import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  content,
  createEntityFromTrailingWord,
  createNote,
  openApp,
  settle,
  typeInEditor,
} from "./helpers";

function graphNodes(page: Page) {
  return page.locator(".react-flow__node");
}

async function openMindMap(page: Page) {
  await page
    .getByRole("navigation", { name: "Campaign navigation" })
    .getByRole("button", { name: "Mind map" })
    .click();
}

async function createEntity(
  page: Page,
  noteTitle: string,
  sentence: string,
  name: string,
  category: string,
) {
  await createNote(page, noteTitle);
  await typeInEditor(page, sentence);
  await createEntityFromTrailingWord(page, name, category);
}

test("entities appear as nodes and lead back to their page", async ({ page }) => {
  await openApp(page);

  await createEntity(page, "S1", "The shop belongs to Marrow", "Marrow", "Characters");
  await createEntity(page, "S2", "The road runs to Greyhaven", "Greyhaven", "Locations");
  await settle(page);

  await openMindMap(page);

  await expect(graphNodes(page)).toHaveCount(2);
  await expect(graphNodes(page).first()).toBeVisible();

  // Clicking a node opens that entity, not merely some entity.
  await graphNodes(page).filter({ hasText: "Greyhaven" }).click();
  await expect(page.getByLabel("Entity name")).toHaveValue("Greyhaven");
});

test("a stated relationship becomes an edge", async ({ page }) => {
  await openApp(page);

  await createEntity(page, "S1", "The shop belongs to Marrow", "Marrow", "Characters");
  await createEntity(page, "S2", "The road runs to Greyhaven", "Greyhaven", "Locations");

  // Record the relationship on Greyhaven's page (we are already on it).
  await page.getByPlaceholder(/works in, knows/).fill("contains");
  await page.getByLabel("Related entity").selectOption({ label: "Marrow" });
  await content(page).getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("contains")).toBeVisible();

  await settle(page);
  await openMindMap(page);

  await expect(graphNodes(page)).toHaveCount(2);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
});

test("aliases do not produce a second node for the same entity", async ({ page }) => {
  await openApp(page);

  await createEntity(
    page,
    "Court",
    "The court answers to the Red Queen",
    "Red Queen",
    "Characters",
  );

  const aliasField = page.getByPlaceholder(/Add alias/);
  await aliasField.fill("Verena");
  await aliasField.press("Enter");
  await aliasField.fill("The Crimson Monarch");
  await aliasField.press("Enter");

  await createNote(page, "Session 9");
  await typeInEditor(page, "Verena and the Crimson Monarch are the same person.");
  await settle(page);

  await openMindMap(page);

  // Three names, one entity, one node.
  await expect(graphNodes(page)).toHaveCount(1);
});

test("category filters hide and restore nodes", async ({ page }) => {
  await openApp(page);

  await createEntity(page, "S1", "The shop belongs to Marrow", "Marrow", "Characters");
  await createEntity(page, "S2", "The road runs to Greyhaven", "Greyhaven", "Locations");
  await settle(page);

  await openMindMap(page);
  await expect(graphNodes(page)).toHaveCount(2);

  await content(page).getByRole("button", { name: /Location/ }).click();
  await expect(graphNodes(page)).toHaveCount(1);

  await content(page).getByRole("button", { name: /Location/ }).click();
  await expect(graphNodes(page)).toHaveCount(2);
});

test("the empty graph explains itself", async ({ page }) => {
  await openApp(page);
  await createNote(page, "Just notes");
  await typeInEditor(page, "Nothing has been flagged yet.");

  await openMindMap(page);

  await expect(page.getByText("The map is empty.")).toBeVisible();
});

/**
 * Focus mode (PRD section 17).
 *
 * "Show only entities within two relationship hops of Marrow" — the reason the
 * map stays usable once a campaign has more entities than fit on a screen.
 *
 * These assert on how many nodes are drawn, because that is the whole promise:
 * fewer things, chosen by their distance from one.
 */

/** Builds a small chain: Marrow — Greyhaven — Cult, plus an unrelated Ash. */
async function buildChain(page: Page) {
  await openApp(page);

  await createEntity(page, "S1", "The shop belongs to Marrow", "Marrow", "Characters");
  await createEntity(page, "S2", "They rode to Greyhaven", "Greyhaven", "Locations");
  await createEntity(page, "S3", "The Cult meets at dusk", "Cult", "Factions");
  await createEntity(page, "S4", "Ash waits alone", "Ash", "Characters");
  await settle(page);

  // Relate them by hand, so the edges are stated rather than inferred.
  await relate(page, "Characters", "Marrow", "works in", "Greyhaven");
  await relate(page, "Locations", "Greyhaven", "hosts", "Cult");
}

/**
 * States a relationship from the entity page of `from`.
 *
 * Reached through the sidebar section and the card's `data-entity-name`
 * rather than through search: an earlier version went via the search results
 * and could not find the entity reliably, which made four tests fail for a
 * reason that had nothing to do with the graph.
 */
async function relate(page: Page, section: string, from: string, kind: string, to: string) {
  const sidebar = page.getByRole("navigation", { name: "Campaign navigation" });

  await sidebar.locator(`[data-section-name="${section}"]`).click();
  await content(page).locator(`[data-entity-name="${from}"]`).click();
  await expect(content(page).getByLabel("Entity name")).toHaveValue(from);

  await content(page).getByPlaceholder("works in, knows, controls…").fill(kind);
  await content(page).getByLabel("Related entity").selectOption({ label: to });
  await content(page).getByRole("button", { name: "Add", exact: true }).click();

  // The relationship lands in the list before the next step depends on it.
  await expect(content(page).getByText(kind, { exact: true })).toBeVisible();
}
test("focusing narrows the map to a neighbourhood", async ({ page }) => {
  await buildChain(page);
  await openMindMap(page);

  await expect(graphNodes(page)).toHaveCount(4);

  await content(page).getByLabel("Focus on an entity").selectOption({ label: "Marrow" });

  // Marrow, Greyhaven, Cult — but not Ash, who is connected to nothing.
  await expect(graphNodes(page)).toHaveCount(3);
  await expect(content(page).getByTestId("focus-summary")).toContainText("3 of 4");
});

test("one hop shows less than two", async ({ page }) => {
  await buildChain(page);
  await openMindMap(page);

  await content(page).getByLabel("Focus on an entity").selectOption({ label: "Marrow" });
  await content(page).getByTestId("hops-1").click();

  // Just Marrow and Greyhaven.
  await expect(graphNodes(page)).toHaveCount(2);
});

test("the whole map comes back", async ({ page }) => {
  await buildChain(page);
  await openMindMap(page);

  await content(page).getByLabel("Focus on an entity").selectOption({ label: "Marrow" });
  await expect(graphNodes(page)).toHaveCount(3);

  await content(page).getByTestId("clear-focus").click();

  await expect(graphNodes(page)).toHaveCount(4);
  await expect(content(page).getByTestId("focus-summary")).toHaveCount(0);
});

test("the hop controls only appear once something is focused", async ({ page }) => {
  await buildChain(page);
  await openMindMap(page);

  await expect(content(page).getByTestId("hops-2")).toHaveCount(0);

  await content(page).getByLabel("Focus on an entity").selectOption({ label: "Marrow" });

  await expect(content(page).getByTestId("hops-2")).toBeVisible();
});

/**
 * The viewport belongs to the GM, not to the graph.
 *
 * The canvas used to carry a `key` built from the graph's contents, so React
 * Flow remounted whenever anything about the rendered graph changed — and a
 * remount resets pan, zoom and every node the GM had dragged. Renaming an
 * entity or toggling a category was enough to throw the view away. Toggling a
 * category is also the cheapest way to change the contents, so it is what
 * these use to catch a regression.
 */

function viewport(page: Page) {
  return page.locator(".react-flow__viewport");
}

/** The viewport transform, once React Flow's zoom transition has settled. */
async function settledTransform(page: Page): Promise<string> {
  let last = "";
  await expect
    .poll(
      async () => {
        const now = (await viewport(page).getAttribute("style")) ?? "";
        const settled = now !== "" && now === last;
        last = now;
        return settled;
      },
      { intervals: Array<number>(10).fill(150) },
    )
    .toBe(true);
  return last;
}

async function twoEntities(page: Page) {
  await openApp(page);
  await createEntity(page, "S1", "The shop belongs to Marrow", "Marrow", "Characters");
  await createEntity(page, "S2", "The road runs to Greyhaven", "Greyhaven", "Locations");
  await settle(page);
  await openMindMap(page);
  await expect(graphNodes(page)).toHaveCount(2);
}

test("zoom survives a category filter", async ({ page }) => {
  await twoEntities(page);

  await page.locator(".react-flow__controls-zoomin").click();
  const zoomed = await settledTransform(page);

  await content(page).getByRole("button", { name: /Location/ }).click();
  await expect(graphNodes(page)).toHaveCount(1);

  // The graph re-rendered with fewer nodes, and the GM is still where they were.
  expect(await settledTransform(page)).toBe(zoomed);
});

/** A node's position in flow coordinates, as React Flow writes it. */
async function nodeTransform(node: Locator): Promise<string> {
  return node.evaluate((el) => (el as HTMLElement).style.transform);
}

/**
 * Waits until a node has stopped moving, and returns where it stopped.
 *
 * The map's first paint is not its last: the graph arrives through a live
 * query and the layout is recomputed as entities land, so a node measured too
 * early has moved on by the time a mouse press arrives — and the press then
 * lands on empty canvas and pans the view instead of dragging the node.
 */
async function settledNodeTransform(node: Locator): Promise<string> {
  let last = "";
  await expect
    .poll(
      async () => {
        const now = await nodeTransform(node);
        const settled = now !== "" && now === last;
        last = now;
        return settled;
      },
      { intervals: Array<number>(12).fill(120) },
    )
    .toBe(true);
  return last;
}

test("a dragged node stays where the GM put it", async ({ page }) => {
  await twoEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const before = await settledNodeTransform(marrow);
  const box = await marrow.boundingBox();
  if (!box) throw new Error("Marrow has no box to drag");

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 140,
    box.y + box.height / 2 + 90,
    { steps: 12 },
  );
  await page.mouse.up();

  /*
   * Asserted on the node's own transform rather than its screen box.
   *
   * A bounding box is the flow position *plus* the viewport, and an earlier
   * version of this test compared boxes — which made it fail roughly one run
   * in three for reasons that had nothing to do with pinning. The transform is
   * the position React Flow actually stores.
   *
   * This also fails loudly when the drag does not engage the node at all,
   * instead of trivially passing because nothing moved.
   */
  const dropped = await nodeTransform(marrow);
  expect(dropped).not.toBe(before);

  // Hiding Locations recomputes the ring layout for everything left on the map.
  await content(page).getByRole("button", { name: /Location/ }).click();
  await expect(graphNodes(page)).toHaveCount(1);

  await expect(async () => {
    expect(await nodeTransform(marrow)).toBe(dropped);
  }).toPass({ timeout: 5000 });
});

/**
 * Getting to the map from an entity (the way in the GM actually wants).
 *
 * Focus mode could already show one entity's neighbourhood, but only from the
 * map's own picker — which means knowing to go to the map first and then
 * finding the name again. The button reverses that.
 */

/** Opens an entity's page through the sidebar section it is filed under. */
async function openEntity(page: Page, section: string, name: string) {
  await page
    .getByRole("navigation", { name: "Campaign navigation" })
    .locator(`[data-section-name="${section}"]`)
    .click();
  await content(page).locator(`[data-entity-name="${name}"]`).click();
  await expect(content(page).getByLabel("Entity name")).toHaveValue(name);
}

test("an entity page opens its own neighbourhood in the map", async ({ page }) => {
  await buildChain(page);
  await openEntity(page, "Characters", "Marrow");

  await content(page).getByTestId("show-in-mind-map").click();

  // The same three as focusing Marrow by hand: him, Greyhaven, Cult — not Ash.
  await expect(graphNodes(page)).toHaveCount(3);
  await expect(content(page).getByTestId("focus-summary")).toContainText("3 of 4");
});

test("clearing the navigated focus stays cleared", async ({ page }) => {
  await buildChain(page);
  await openEntity(page, "Characters", "Marrow");
  await content(page).getByTestId("show-in-mind-map").click();
  await expect(graphNodes(page)).toHaveCount(3);

  // The focus arrived as a prop, so the GM's own override has to win over it —
  // otherwise the next render puts Marrow straight back.
  await content(page).getByTestId("clear-focus").click();

  await expect(graphNodes(page)).toHaveCount(4);
  await expect(content(page).getByTestId("focus-summary")).toHaveCount(0);
});

/**
 * The same way in, from the section cards.
 *
 * Reaching an entity's neighbourhood took opening the entity first. The cards
 * in a section are where the GM is already looking at a list of characters, so
 * the card carries the control too.
 */

/** Opens a Canon section's card list from the sidebar. */
async function openSection(page: Page, section: string) {
  await page
    .getByRole("navigation", { name: "Campaign navigation" })
    .locator(`[data-section-name="${section}"]`)
    .click();
}

test("a section card opens that entity's neighbourhood", async ({ page }) => {
  await buildChain(page);
  await openSection(page, "Characters");

  await content(page)
    .getByRole("button", { name: "Show Marrow in the mind map" })
    .click();

  await expect(graphNodes(page)).toHaveCount(3);
  await expect(content(page).getByTestId("focus-summary")).toContainText("3 of 4");
});

test("the section picker on a card does not render its own label", async ({ page }) => {
  await buildChain(page);
  await openSection(page, "Characters");

  const picker = content(page).getByRole("combobox", {
    name: "Move Marrow to another section",
  });

  // The bug: a 24px-wide select still paints its selected option, so the card
  // showed the section name clipped to "Charact…" and read as broken text.
  // Transparent text is what keeps the glyph behind it legible instead.
  await expect(picker).toHaveCSS("color", "rgba(0, 0, 0, 0)");

  // It still has to say what it does, for anyone who hovers or uses a reader.
  await expect(picker).toHaveAttribute("title", "Move to another section");

  // And it still works.
  await picker.selectOption({ label: "Factions" });
  await expect(content(page).locator('[data-entity-name="Marrow"]')).toHaveCount(0);
});

/**
 * Drawing a relationship on the map (the connector handles).
 *
 * The handles were always rendered — React Flow puts them on its default nodes
 * — but nothing listened, so dragging between two entities was a gesture that
 * did nothing at all. It now asks what the connection means, because a
 * relationship with no type is a guess rather than canon.
 */

/** Drags from one node's source handle to another's target handle. */
async function connect(page: Page, from: Locator, to: Locator) {
  const a = await from.locator(".react-flow__handle.source").boundingBox();
  const b = await to.locator(".react-flow__handle.target").boundingBox();
  if (!a || !b) throw new Error("connector handles not found on the nodes");

  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 15 });
  await page.mouse.up();
}

test("dragging between two nodes records a relationship", async ({ page }) => {
  await twoEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const greyhaven = graphNodes(page).filter({ hasText: "Greyhaven" });
  await settledNodeTransform(marrow);
  await settledNodeTransform(greyhaven);

  // Nothing connects them yet: they are named in separate notes.
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);

  await connect(page, marrow, greyhaven);

  const dialog = page.getByRole("dialog", { name: "Name this relationship" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("How are they connected?").fill("owns");
  await dialog.getByTestId("confirm-relationship").click();

  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await expect(content(page).getByText("owns")).toBeVisible();
});

test("abandoning the dialog records nothing", async ({ page }) => {
  await twoEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const greyhaven = graphNodes(page).filter({ hasText: "Greyhaven" });
  await settledNodeTransform(marrow);
  await settledNodeTransform(greyhaven);

  await connect(page, marrow, greyhaven);
  await expect(
    page.getByRole("dialog", { name: "Name this relationship" }),
  ).toBeVisible();

  // Drawing a line and thinking better of it must not leave canon behind.
  await page.keyboard.press("Escape");

  await expect(
    page.getByRole("dialog", { name: "Name this relationship" }),
  ).toHaveCount(0);
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);
});
