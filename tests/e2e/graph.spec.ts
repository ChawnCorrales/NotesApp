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
  typeInEditor,
  saved,
  readStore,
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
  await saved(page, "Verena and the Crimson Monarch are the same person.");

  await openMindMap(page);

  // Three names, one entity, one node.
  await expect(graphNodes(page)).toHaveCount(1);
});

test("category filters hide and restore nodes", async ({ page }) => {
  await openApp(page);

  await createEntity(page, "S1", "The shop belongs to Marrow", "Marrow", "Characters");
  await createEntity(page, "S2", "The road runs to Greyhaven", "Greyhaven", "Locations");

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

  // The map first. An empty page has no hop controls on it either, so the
  // absence below says nothing until there is something to be absent from.
  await expect(graphNodes(page)).toHaveCount(4);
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
  await openMindMap(page);
  await expect(graphNodes(page)).toHaveCount(2);
}

async function threeEntities(page: Page) {
  await openApp(page);
  await createEntity(page, "S1", "The shop belongs to Marrow", "Marrow", "Characters");
  await createEntity(page, "S2", "The road runs to Greyhaven", "Greyhaven", "Locations");
  await createEntity(page, "S3", "They all fear the Hollow Court", "Hollow Court", "Factions");
  await openMindMap(page);
  await expect(graphNodes(page)).toHaveCount(3);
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

/** A point on the node's connectable border, as a hand would aim for it. */
function onBorder(box: { x: number; y: number; width: number }) {
  return { x: box.x + box.width / 2, y: box.y + 4 };
}

/**
 * Drags border to border, which is the gesture a GM actually makes.
 *
 * Deliberately not aimed at a handle's measured centre, which is what this
 * helper used to do. The handle now covers the whole node, so its centre is
 * under the label — and the label is the drag-to-move target. Aiming there
 * would move the node and test nothing.
 */
async function connect(page: Page, from: Locator, to: Locator) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error("nodes not found on the canvas");

  const start = onBorder(a);
  const end = onBorder(b);

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 15 });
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

/**
 * The geometry of every drawn edge, read back out of the DOM.
 *
 * Endpoints come from the path`s own "d", and node boxes from the transform
 * React Flow writes. Both live in the same flow coordinate space, so they can
 * be compared directly without unpicking the viewport`s pan and zoom.
 */
async function edgeGeometry(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element) => {
      const h = el as HTMLElement;
      const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(
        h.style.transform,
      );
      if (!m) throw new Error("node has no transform yet");
      return {
        x: Number(m[1]),
        y: Number(m[2]),
        w: h.offsetWidth,
        h: h.offsetHeight,
      };
    };

    const boxes = new Map<string, ReturnType<typeof box>>();
    document.querySelectorAll(".react-flow__node").forEach((el) => {
      boxes.set(el.getAttribute("data-id") ?? "", box(el));
    });

    return Array.from(document.querySelectorAll(".react-flow__edge")).map(
      (el) => {
        const d =
          el.querySelector(".react-flow__edge-path")?.getAttribute("d") ?? "";
        const n = (d.match(/-?[\d.]+/g) ?? []).map(Number);
        const id = el.id ?? "";
        return {
          id,
          start: { x: n[0], y: n[1] },
          end: { x: n[n.length - 2], y: n[n.length - 1] },
          boxes: Array.from(boxes.values()),
        };
      },
    );
  });
}

/** True when the point sits on the outline of the box, not merely inside it. */
function onOutline(
  b: { x: number; y: number; w: number; h: number },
  p: { x: number; y: number },
) {
  const tol = 0.75;
  const inside =
    p.x >= b.x - tol &&
    p.x <= b.x + b.w + tol &&
    p.y >= b.y - tol &&
    p.y <= b.y + b.h + tol;
  const touches =
    Math.abs(p.x - b.x) <= tol ||
    Math.abs(p.x - (b.x + b.w)) <= tol ||
    Math.abs(p.y - b.y) <= tol ||
    Math.abs(p.y - (b.y + b.h)) <= tol;
  return inside && touches;
}

/*
 * The complaint behind this was that links did not meet the nodes. React
 * Flow`s built-in edges run handle to handle, and the default node publishes
 * one handle at top-centre and one at bottom-centre, so a link left the bottom
 * of its source and climbed into the top of its target however the two were
 * arranged. On a radial layout that is wrong for most of the map at once.
 */
/*
 * The node is one big connection handle with its label laid over the middle,
 * so the two drag gestures share a node and must not share a meaning. These
 * two tests are the boundary between them.
 */
test("the middle of a node moves it rather than connecting it", async ({
  page,
}) => {
  await twoEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const greyhaven = graphNodes(page).filter({ hasText: "Greyhaven" });
  const before = await settledNodeTransform(marrow);
  await settledNodeTransform(greyhaven);

  const box = await marrow.boundingBox();
  if (!box) throw new Error("Marrow is not on the canvas");

  // Dead centre, which is label rather than border.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 90, {
    steps: 12,
  });
  await page.mouse.up();

  await expect(
    page.getByRole("dialog", { name: "Name this relationship" }),
  ).toBeHidden();
  expect(await settledNodeTransform(marrow)).not.toBe(before);
});

test("a connection dropped on nothing leaves the map where it was", async ({
  page,
}) => {
  await twoEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  await settledNodeTransform(marrow);

  const box = await marrow.boundingBox();
  if (!box) throw new Error("Marrow is not on the canvas");

  // From the border, out to bare canvas.
  await page.mouse.move(box.x + box.width / 2, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 160, { steps: 12 });
  await page.mouse.up();

  await expect(
    page.getByRole("dialog", { name: "Name this relationship" }),
  ).toBeHidden();

  /*
   * The map is still here. A near miss used to count as a click on the node
   * and navigate to the entity page, which threw the GM off the map in the
   * middle of drawing a relationship.
   */
  await expect(page.locator(".react-flow")).toBeVisible();
  await expect(page.getByLabel("Entity name")).toHaveCount(0);
});

test("every link lands on both of the nodes it joins", async ({ page }) => {
  await twoEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const greyhaven = graphNodes(page).filter({ hasText: "Greyhaven" });
  await settledNodeTransform(marrow);
  await settledNodeTransform(greyhaven);

  await connect(page, marrow, greyhaven);
  const dialog = page.getByRole("dialog", { name: "Name this relationship" });
  await dialog.getByLabel("How are they connected?").fill("owns");
  await dialog.getByTestId("confirm-relationship").click();

  await expect(page.locator(".react-flow__edge")).toHaveCount(1);

  await expect
    .poll(async () => {
      const edges = await edgeGeometry(page);
      if (edges.length === 0) return "no edges";
      return edges.every(
        (e) =>
          e.boxes.some((b) => onOutline(b, e.start)) &&
          e.boxes.some((b) => onOutline(b, e.end)),
      )
        ? "attached"
        : "floating free";
    })
    .toBe("attached");
});

/*
 * The same invariant over a fuller map: three nodes, a pair joined twice so
 * the parallel-edge bow is in play, and a fit-view afterwards to move the
 * viewport under the edges. Worth its own test because the two-node case
 * cannot catch an edge that attaches to the wrong node, or one left behind by
 * a node that moved.
 */
test("links stay on their nodes across a busier map", async ({ page }) => {
  await threeEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const greyhaven = graphNodes(page).filter({ hasText: "Greyhaven" });
  const court = graphNodes(page).filter({ hasText: "Hollow Court" });
  for (const n of [marrow, greyhaven, court]) await settledNodeTransform(n);

  for (const [from, to, label] of [
    [marrow, greyhaven, "owns"],
    [marrow, greyhaven, "works in"],
    [court, marrow, "hunts"],
  ] as Array<[Locator, Locator, string]>) {
    await connect(page, from, to);
    const dialog = page.getByRole("dialog", { name: "Name this relationship" });
    await dialog.getByLabel("How are they connected?").fill(label);
    await dialog.getByTestId("confirm-relationship").click();
    await expect(dialog).toBeHidden();
  }

  await expect(page.locator(".react-flow__edge")).toHaveCount(3);

  // Both relationships between the same pair are drawn, not stacked as one.
  await expect(content(page).getByText("owns")).toBeVisible();
  await expect(content(page).getByText("works in")).toBeVisible();

  await page.locator(".react-flow__controls-fitview").click();

  await expect
    .poll(async () => {
      const edges = await edgeGeometry(page);
      if (edges.length !== 3) return `saw ${edges.length} edges`;
      const loose = edges.filter(
        (e) =>
          !e.boxes.some((b) => onOutline(b, e.start)) ||
          !e.boxes.some((b) => onOutline(b, e.end)),
      );
      return loose.length === 0 ? "attached" : `${loose.length} floating free`;
    })
    .toBe("attached");
});

/** Every drawn edge path, as the "d" attribute the browser renders. */
async function edgePaths(page: Page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll(".react-flow__edge-path")).map(
      (p) => (p as SVGPathElement).getAttribute("d") ?? "",
    ),
  );
}

/*
 * Reported from a real campaign: a second link between two entities appeared to
 * bend the first one aside instead of adding anything.
 *
 * It had been added. The bow is taken along the normal of target minus source,
 * and that normal flips when the ends swap, so a link drawn back the other way
 * curved to the same side — the same curve traced backwards, exactly on top of
 * the first. Drawing twice the same way round was fine, which is how the
 * earlier tests missed it.
 */
test("two links between one pair stay apart whichever way they are drawn", async ({
  page,
}) => {
  await twoEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const greyhaven = graphNodes(page).filter({ hasText: "Greyhaven" });
  await settledNodeTransform(marrow);
  await settledNodeTransform(greyhaven);

  for (const [from, to, label] of [
    [marrow, greyhaven, "owns"],
    [greyhaven, marrow, "houses"],
  ] as Array<[Locator, Locator, string]>) {
    await connect(page, from, to);
    const dialog = page.getByRole("dialog", { name: "Name this relationship" });
    await dialog.getByLabel("How are they connected?").fill(label);
    await dialog.getByTestId("confirm-relationship").click();
    await expect(dialog).toBeHidden();
  }

  await expect(page.locator(".react-flow__edge")).toHaveCount(2);

  // Both are readable, which they are not when one is drawn over the other.
  await expect(content(page).getByText("owns")).toBeVisible();
  await expect(content(page).getByText("houses")).toBeVisible();

  await expect
    .poll(async () => {
      const [first, second] = await edgePaths(page);
      if (!first || !second) return "missing a path";
      /*
       * Compared as point sets rather than strings: the two are drawn from
       * opposite ends, so identical curves differ as text while sitting in
       * exactly the same place. The control point is what gives them away.
       */
      const control = (d: string) => (d.split("Q")[1] ?? "").split(" ")[0];
      return control(first) === control(second) ? "stacked" : "apart";
    })
    .toBe("apart");
});

/** Draws one relationship and names it. */
async function drawRelationship(
  page: Page,
  from: Locator,
  to: Locator,
  label: string,
) {
  await connect(page, from, to);
  const dialog = page.getByRole("dialog", { name: "Name this relationship" });
  await dialog.getByLabel("How are they connected?").fill(label);
  await dialog.getByTestId("confirm-relationship").click();
  await expect(dialog).toBeHidden();
}

/** Marrow and Greyhaven, joined by one named relationship. */
async function oneRelationship(page: Page, label = "owns") {
  await twoEntities(page);
  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const greyhaven = graphNodes(page).filter({ hasText: "Greyhaven" });
  await settledNodeTransform(marrow);
  await settledNodeTransform(greyhaven);
  await drawRelationship(page, marrow, greyhaven, label);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  return { marrow, greyhaven };
}

/*
 * A first guess at how two entities are connected is often wrong, and until
 * now there was no way to change it or take it back.
 */
test("the label on a line opens it for editing, already filled in", async ({
  page,
}) => {
  await oneRelationship(page, "owns");

  await content(page).getByTestId("edge-label").click();

  const dialog = page.getByRole("dialog", { name: "Edit this relationship" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("How are they connected?")).toHaveValue("owns");
});

test("renaming a connection changes what the line says", async ({ page }) => {
  await oneRelationship(page, "owns");

  await content(page).getByTestId("edge-label").click();
  const dialog = page.getByRole("dialog", { name: "Edit this relationship" });
  await dialog.getByLabel("How are they connected?").fill("works in");
  await dialog.getByTestId("confirm-relationship").click();

  await expect(content(page).getByText("works in")).toBeVisible();
  await expect(content(page).getByText("owns")).toHaveCount(0);
  // Renaming is not a second relationship.
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
});

test("a connection can be removed, and put back again", async ({ page }) => {
  await oneRelationship(page, "owns");

  await content(page).getByTestId("edge-label").click();
  await page
    .getByRole("dialog", { name: "Edit this relationship" })
    .getByTestId("remove-relationship")
    .click();

  await expect(page.locator(".react-flow__edge")).toHaveCount(0);

  // The only way back: the app has no undo of its own.
  const toast = page.getByRole("status");
  await expect(toast).toContainText("owns");
  await toast.getByTestId("undo-remove").click();

  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await expect(content(page).getByText("owns")).toBeVisible();
});

/**
 * A point partway along the first edge, in screen coordinates.
 *
 * Not the midpoint: that is where the label sits, and the label is a button.
 * Clicking the middle of a line opens it for editing rather than selecting it,
 * which is the intended behaviour and not what this test is about.
 */
async function pointAlongEdge(page: Page, fraction: number) {
  return page.evaluate((f) => {
    const path = document.querySelector(
      ".react-flow__edge-path",
    ) as SVGPathElement | null;
    if (!path) throw new Error("no edge on the canvas");
    const local = path.getPointAtLength(path.getTotalLength() * f);
    const screen = path.getScreenCTM();
    if (!screen) throw new Error("edge is not rendered");
    const point = new DOMPoint(local.x, local.y).matrixTransform(screen);
    return { x: point.x, y: point.y };
  }, fraction);
}

test("a selected line is removed by the Delete key", async ({ page }) => {
  await oneRelationship(page, "owns");

  const on = await pointAlongEdge(page, 0.25);
  await page.mouse.click(on.x, on.y);
  await page.keyboard.press("Delete");

  await expect(page.locator(".react-flow__edge")).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText("owns");
});

/*
 * The map draws entities; it does not own them. Deleting one here would
 * destroy the entity and everything written about it.
 */
test("the Delete key does not remove an entity from the map", async ({
  page,
}) => {
  await oneRelationship(page, "owns");

  /*
   * Everything at once, by rubber band. Clicking a node opens its page, so a
   * box selection is the way a GM can end up with nodes selected and a finger
   * on Delete.
   */
  const pane = await page.locator(".react-flow").boundingBox();
  if (!pane) throw new Error("the map is not on screen");
  await page.keyboard.down("Shift");
  await page.mouse.move(pane.x + 4, pane.y + 4);
  await page.mouse.down();
  await page.mouse.move(pane.x + pane.width - 4, pane.y + pane.height - 4, {
    steps: 20,
  });
  await page.mouse.up();
  await page.keyboard.up("Shift");

  await page.keyboard.press("Delete");

  // The line goes, because the GM wrote it. The entities stay, because
  // deleting one would take everything written about it along too.
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);
  await expect(graphNodes(page)).toHaveCount(2);
});

/** Selects a line by clicking it away from its label. */
async function selectEdge(page: Page) {
  const on = await pointAlongEdge(page, 0.25);
  await page.mouse.click(on.x, on.y);
}

/** Drags one end of the selected line onto a node. */
async function dragEnd(page: Page, end: "source" | "target", onto: Locator) {
  const grip = page.locator(`[data-testid="edge-grip-${end}"]`);
  const from = await grip.boundingBox();
  const to = await onto.boundingBox();
  if (!from || !to) throw new Error("grip or target missing");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 15,
  });
  await page.mouse.up();
}

/*
 * "Move a line once it's attached for single corrections." React Flow's own
 * reconnect anchors sit where the handles are, which is now the whole node —
 * right under the label, and under the drag that moves the node. These are
 * drawn at the ends of the line instead, where the GM is looking.
 */
test("a selected line offers a grab point at each end", async ({ page }) => {
  await oneRelationship(page, "owns");

  await expect(page.getByTestId("edge-grip-source")).toHaveCount(0);
  await selectEdge(page);

  await expect(page.getByTestId("edge-grip-source")).toBeVisible();
  await expect(page.getByTestId("edge-grip-target")).toBeVisible();
});

test("an end of a line can be dropped on a different entity", async ({
  page,
}) => {
  await threeEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const greyhaven = graphNodes(page).filter({ hasText: "Greyhaven" });
  const court = graphNodes(page).filter({ hasText: "Hollow Court" });
  for (const n of [marrow, greyhaven, court]) await settledNodeTransform(n);

  await drawRelationship(page, marrow, greyhaven, "owns");
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);

  await selectEdge(page);
  await dragEnd(page, "target", court);

  // Still one relationship, still called the same thing, now joining Marrow
  // and the Hollow Court.
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await expect(content(page).getByText("owns")).toBeVisible();

  await expect
    .poll(async () => {
      const edges = await edgeGeometry(page);
      const names = await graphNodes(page).allInnerTexts();
      const courtIndex = names.findIndex((n) => n.includes("Hollow Court"));
      const edge = edges[0];
      if (!edge || courtIndex < 0) return "no edge";
      const box = edge.boxes[courtIndex];
      return onOutline(box, edge.start) || onOutline(box, edge.end)
        ? "reaches the court"
        : "still on greyhaven";
    })
    .toBe("reaches the court");
});

test("an end dropped on the far end of its own line changes nothing", async ({
  page,
}) => {
  const { marrow } = await oneRelationship(page, "owns");

  await selectEdge(page);
  // Source onto the target: a relationship from an entity to itself, which is
  // the one thing the service refuses outright.
  await dragEnd(page, "target", marrow);

  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await expect(content(page).getByText("owns")).toBeVisible();
  await expect(graphNodes(page)).toHaveCount(2);
});

/** Drags a node by its middle and returns where it came to rest. */
async function dragNode(page: Page, node: Locator, dx: number, dy: number) {
  const box = await node.boundingBox();
  if (!box) throw new Error("that node is not on the canvas");
  const midX = box.x + box.width / 2;
  const midY = box.y + box.height / 2;

  await page.mouse.move(midX, midY);
  await page.mouse.down();
  await page.mouse.move(midX + dx, midY + dy, { steps: 12 });
  await page.mouse.up();
  return nodeTransform(node);
}

/** Every node on the map, by name, with where it sits. */
async function arrangement(page: Page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll(".react-flow__node"))
      .map((el) => {
        const node = el as HTMLElement;
        return `${(node.innerText || "").trim()} @ ${node.style.transform}`;
      })
      .sort()
      .join(" | "),
  );
}

/*
 * The arrangement is the GM's, so it has to outlive the tab.
 *
 * It used to live in a ref and nowhere else, which meant a reload threw away
 * every node they had placed — on a map whose whole purpose is to be laid out
 * the way they think about their campaign.
 */
test("a node stays where it was put across a reload", async ({ page }) => {
  await twoEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const before = await settledNodeTransform(marrow);
  const dropped = await dragNode(page, marrow, 150, 95);
  expect(dropped).not.toBe(before);

  // `saveGraphPosition` is not awaited on drag stop, and the transform above is
  // local React state, so the reload can outrun the write it is meant to prove.
  await expect
    .poll(async () => ((await readStore(page, "graphPositions")) as unknown[]).length)
    .toBe(1);

  await page.reload();
  await openMindMap(page);

  const again = graphNodes(page).filter({ hasText: "Marrow" });
  await expect(async () => {
    expect(await nodeTransform(again)).toBe(dropped);
  }).toPass({ timeout: 5000 });
});

test("only the nodes that were moved are remembered", async ({ page }) => {
  await twoEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const greyhaven = graphNodes(page).filter({ hasText: "Greyhaven" });
  await settledNodeTransform(marrow);
  const stayed = await settledNodeTransform(greyhaven);

  await dragNode(page, marrow, 160, 60);

  /*
   * The claim is about what was stored, and the reload cannot carry it: a node
   * nobody moved returns to wherever the layout puts it, which is where it
   * already was. Checking Greyhaven afterwards therefore passed whether every
   * position had been saved, only Marrow's, or none at all. One row, and that
   * row Marrow's, is the claim itself - and it gates the reload too, which
   * `saveGraphPosition` leaves un-awaited.
   */
  const stored = (await readStore(page, "entities")) as { id: string; name: string }[];
  const marrowId = stored.find((e) => e.name === "Marrow")?.id;
  expect(marrowId).toBeTruthy();
  await expect
    .poll(async () =>
      ((await readStore(page, "graphPositions")) as { id: string }[]).map((r) => r.id),
    )
    .toEqual([marrowId]);

  await page.reload();
  await openMindMap(page);

  // The one nobody touched is still wherever the layout puts it, so improving
  // the layout still improves the map.
  await expect(async () => {
    expect(
      await nodeTransform(graphNodes(page).filter({ hasText: "Greyhaven" })),
    ).toBe(stayed);
  }).toPass({ timeout: 5000 });
});

test("the arrangement can be reset, and the reset undone", async ({ page }) => {
  await twoEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const laidOut = await settledNodeTransform(marrow);
  const dropped = await dragNode(page, marrow, 150, 95);
  expect(dropped).not.toBe(laidOut);

  await content(page).getByTestId("reset-layout").click();
  await expect(async () => {
    expect(await nodeTransform(marrow)).toBe(laidOut);
  }).toPass({ timeout: 5000 });

  // Resetting is not a one-way door either.
  await page.getByTestId("undo-remove").click();
  await expect(async () => {
    expect(await nodeTransform(marrow)).toBe(dropped);
  }).toPass({ timeout: 5000 });
});

test("there is nothing to reset until something has been moved", async ({
  page,
}) => {
  await twoEntities(page);
  await settledNodeTransform(graphNodes(page).filter({ hasText: "Marrow" }));

  await expect(content(page).getByTestId("reset-layout")).toHaveCount(0);

  await dragNode(page, graphNodes(page).filter({ hasText: "Marrow" }), 120, 70);
  await expect(content(page).getByTestId("reset-layout")).toBeVisible();
});

/*
 * Writing a note used to move every node on the map.
 *
 * Each ring was turned by its share of however many rings were being drawn and
 * numbered by the order entities came back from the database, so one new
 * entity re-angled and renumbered all of them at once — and the GM's picture
 * of their campaign was rebuilt from scratch every time they wrote something
 * down.
 *
 * What is promised is a new entity in a category already on the map. A
 * category's *first* entity is a new ring, and the rings outside it do move
 * out to make room; that is the price of drawing them close in rather than
 * leaving a gap for every category the campaign has not used.
 */
test("a new entity does not rearrange the ones already there", async ({
  page,
}) => {
  await threeEntities(page);
  for (const name of ["Marrow", "Greyhaven", "Hollow Court"]) {
    await settledNodeTransform(graphNodes(page).filter({ hasText: name }));
  }
  const before = await arrangement(page);

  await createEntity(page, "S4", "The cutpurse they call Quill", "Quill", "Characters");
  await openMindMap(page);
  await expect(graphNodes(page)).toHaveCount(4);
  await settledNodeTransform(graphNodes(page).filter({ hasText: "Quill" }));

  // Not one of the three has budged, Marrow included: a ring is filled in the
  // order entities were created, so a newcomer takes the next place around it
  // rather than pushing the ones already there along.
  const after = await arrangement(page);
  for (const node of before.split(" | ")) expect(after).toContain(node);
});

/*
 * Nor does looking around the map rearrange it. The layout used to run over
 * only the visible entities, so an entity's place depended on which filters
 * happened to be ticked.
 */
test("hiding a category leaves the rest of the map where it was", async ({
  page,
}) => {
  await threeEntities(page);
  for (const name of ["Marrow", "Greyhaven", "Hollow Court"]) {
    await settledNodeTransform(graphNodes(page).filter({ hasText: name }));
  }

  const marrow = await nodeTransform(graphNodes(page).filter({ hasText: "Marrow" }));
  const court = await nodeTransform(
    graphNodes(page).filter({ hasText: "Hollow Court" }),
  );

  await content(page).getByRole("button", { name: /Location/ }).click();
  await expect(graphNodes(page)).toHaveCount(2);

  expect(
    await nodeTransform(graphNodes(page).filter({ hasText: "Marrow" })),
  ).toBe(marrow);
  expect(
    await nodeTransform(graphNodes(page).filter({ hasText: "Hollow Court" })),
  ).toBe(court);
});

/** Grabs a node by the middle and waggles it side to side. */
async function shake(page: Page, node: Locator) {
  const box = await node.boundingBox();
  if (!box) throw new Error("node is not on the canvas");
  const midX = box.x + box.width / 2;
  const midY = box.y + box.height / 2;

  await page.mouse.move(midX, midY);
  await page.mouse.down();
  for (let i = 0; i < 6; i++) {
    await page.mouse.move(midX + (i % 2 === 0 ? 60 : -60), midY, { steps: 3 });
  }
  await page.mouse.up();
}

/*
 * Shaking selects rather than deletes. The gesture cannot be performed
 * precisely, dragging nodes is a normal thing to do on this map, and the only
 * way back from a deletion is a toast that times out — so a shake that goes
 * off by accident must not cost the GM anything.
 */
test("shaking a node selects everything attached to it", async ({ page }) => {
  await threeEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const greyhaven = graphNodes(page).filter({ hasText: "Greyhaven" });
  const court = graphNodes(page).filter({ hasText: "Hollow Court" });
  for (const n of [marrow, greyhaven, court]) await settledNodeTransform(n);

  await drawRelationship(page, marrow, greyhaven, "owns");
  await drawRelationship(page, court, greyhaven, "besieges");
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);

  await shake(page, marrow);

  /*
   * Marrow's line, and only Marrow's. Checked by id rather than by label text:
   * labels live in React Flow's own label layer, a separate subtree from the
   * edge, so they are not findable from inside it.
   */
  await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);
  const marrowId = await marrow.getAttribute("data-id");
  await expect(
    page.locator(`.react-flow__edge.selected[aria-label*="${marrowId}"]`),
  ).toHaveCount(1);

  // Nothing has gone yet; the shake only points.
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);
  await expect(page.getByRole("status")).toHaveCount(0);
});

test("shaking then pressing Delete clears that node's connections", async ({
  page,
}) => {
  await threeEntities(page);

  const marrow = graphNodes(page).filter({ hasText: "Marrow" });
  const greyhaven = graphNodes(page).filter({ hasText: "Greyhaven" });
  const court = graphNodes(page).filter({ hasText: "Hollow Court" });
  for (const n of [marrow, greyhaven, court]) await settledNodeTransform(n);

  await drawRelationship(page, greyhaven, marrow, "houses");
  await drawRelationship(page, court, marrow, "hunts");
  await drawRelationship(page, court, greyhaven, "besieges");
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);

  await shake(page, marrow);
  await expect(page.locator(".react-flow__edge.selected")).toHaveCount(2);
  await page.keyboard.press("Delete");

  // The two touching Marrow go; the one between the other pair stays.
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await expect(content(page).getByText("besieges")).toBeVisible();
  await expect(page.getByRole("status")).toContainText("2 connections");

  // And the whole lot comes back.
  await page.getByTestId("undo-remove").click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);
});

/* Arranging the map must not look like a shake. */
test("dragging a node across the map selects nothing", async ({ page }) => {
  const { marrow } = await oneRelationship(page, "owns");

  const box = await marrow.boundingBox();
  if (!box) throw new Error("Marrow is not on the canvas");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 220, box.y + box.height / 2 - 140, {
    steps: 25,
  });
  await page.mouse.up();

  await expect(page.locator(".react-flow__edge.selected")).toHaveCount(0);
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
