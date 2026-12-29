/**
 * Shared steps for the end-to-end tests.
 *
 * Each helper performs the action the way a person would — clicking the same
 * buttons, typing into the same editor — so that a regression in the real UI
 * fails the test rather than being routed around.
 */

import { expect, type Locator, type Page } from "@playwright/test";

/** Debounced save (600ms) plus the reindex pass (400ms), with headroom. */
export const SETTLE_MS = 1_600;

/**
 * StorageGuard's dismissal key, duplicated on purpose.
 *
 * Importing it would pull a React module — and Dexie with it — into the
 * Playwright process for the sake of one string. The duplication is safe
 * because storage-warning.spec.ts drives the real banner and would fail if
 * the app stopped honouring this key.
 */
export const STORAGE_WARNING_DISMISSED = "notesapp.storage-warning-dismissed";

export async function openApp(
  page: Page,
  options: { showStorageWarning?: boolean } = {},
): Promise<void> {
  if (!options.showStorageWarning) {
    // Pre-dismiss the storage banner.
    //
    // Whether it appears depends on what the browser decides about
    // persist(), which differs between a developer's Chrome and a headless
    // CI runner and has nothing to do with the feature any given spec is
    // testing. Left uncontrolled it shifts the layout of almost every test —
    // a persistent bar above the menu bar — and that is a flake generator
    // rather than a realistic user simulation. storage-warning.spec.ts opts
    // back in and drives it deliberately.
    await page.addInitScript((key) => {
      window.localStorage.setItem(key, "1");
    }, STORAGE_WARNING_DISMISSED);
  }
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Campaign navigation" })).toBeVisible();
}

/** Creates a note and gives it a title. Returns once the editor is ready. */
export async function createNote(page: Page, title: string): Promise<void> {
  // Always via the sidebar, which is present on every view. The Campaign Canon
  // offers its own "+ New note", but routing every test through one control
  // keeps failures pointing at the feature under test.
  await page
    .getByRole("navigation", { name: "Campaign navigation" })
    .getByRole("button", { name: "+ Quick note" })
    .click();

  const titleField = page.getByLabel("Note title");
  await expect(titleField).toBeVisible();
  // Wait for the editor to actually swap to the new note. Playwright types
  // faster than React commits the navigation, and the title field is briefly
  // still bound to the previous note — filling it then renames the wrong one.
  // A freshly created note always has an empty title, which makes this a real
  // condition rather than a sleep.
  await expect(titleField).toHaveValue("");
  await titleField.fill(title);
}

export async function typeInEditor(page: Page, text: string): Promise<void> {
  const editor = page.locator(".ProseMirror");
  await editor.click();
  await page.keyboard.type(text);
  // Wait until ProseMirror has committed every character. Without this, a
  // following keyboard selection can start while the last few keystrokes are
  // still in flight and select the wrong span — which shows up as an entity
  // named "eyhaven".
  await expect(editor).toContainText(text);
}

/**
 * Selects the last occurrence of `word` in the editor.
 *
 * Done by placing a DOM Range rather than driving Shift+ArrowLeft. Keyboard
 * selection proved systematically off by one here - the first arrow after Shift
 * goes down does not extend the selection - which produced entities named "sh"
 * and "eyhaven". The behaviour under test is creating an entity *from a
 * selection*, not the browser's arrow-key handling, so a deterministic
 * selection tests the right thing. ProseMirror still syncs from the DOM
 * selection, so everything downstream is exercised for real.
 */
export async function selectWordInEditor(page: Page, word: string): Promise<void> {
  // Wait for the word to actually be in the document before reaching for it.
  //
  // Reopening a note remounts the editor — NoteEditor is keyed by note id —
  // and the document then loads from Dexie asynchronously. The evaluate below
  // is a single shot with no retry, so on a slow enough machine it runs
  // before any of that has happened and returns false, which surfaces as
  // "could not find <word> in the editor".
  //
  // Measured rather than assumed: under 20x CPU throttling, reading
  // .ProseMirror immediately after reopening a note found no element at all
  // on the first attempt and was hydrated on the seven after it. That is why
  // this bites once on a CI runner and never here. toContainText waits for
  // the element to exist as well as for its text, so it covers both.
  await expect(page.locator(".ProseMirror")).toContainText(word);

  const selected = await page.evaluate((target) => {
    const editor = document.querySelector<HTMLElement>(".ProseMirror");
    if (!editor) return false;
    editor.focus();

    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const index = (node.textContent ?? "").lastIndexOf(target);
      if (index < 0) continue;

      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + target.length);

      const selection = window.getSelection();
      if (!selection) return false;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      return true;
    }
    return false;
  }, word);

  expect(selected, `could not find "${word}" in the editor`).toBe(true);
}

/** Promotes an occurrence of `word` in the current note into an entity. */
export async function createEntityFromTrailingWord(
  page: Page,
  word: string,
  category: string,
): Promise<void> {
  await selectWordInEditor(page, word);

  await page.getByRole("button", { name: /^Create entity from/ }).click();

  const dialog = page.getByRole("dialog", { name: "Create entity" });
  await expect(dialog).toBeVisible();
  // The dialog pre-fills from the selection, so this both documents the
  // expected behaviour and catches a selection that grabbed the wrong span.
  await expect(dialog.getByLabel("Name")).toHaveValue(word);

  await dialog.getByRole("button", { name: category, exact: true }).click();
  await dialog.getByRole("button", { name: "Create entity" }).click();
  await expect(dialog).toBeHidden();

  // Wait for recognition, not for a fixed interval.
  //
  // The entity row exists the moment the dialog closes, but almost everything a
  // caller does next depends on the word having been indexed as a mention: the
  // backlinks list, the popover, the merge dialog's options. That takes a
  // debounced reindex, which is why every one of these calls used to be
  // followed by settle() — a flat 1.6 seconds whether the work took that long
  // or 40ms.
  //
  // Creating an entity navigates to its page, so there is no editor on screen
  // and no decoration to wait for; the page's own count is the observable end
  // of the chain instead. Waiting for it is both faster and stricter, since a
  // reindex that never happens now fails here rather than surfacing as a
  // confusing assertion three lines later.
  await expect(content(page).getByText(/Mentioned in [1-9]\d* notes?/)).toBeVisible();
}

/**
 * Waits until what was typed has actually reached IndexedDB.
 *
 * typeInEditor already waits for ProseMirror to hold the text, which is a
 * different claim: the document is debounced on its way to storage, so the DOM
 * can be right while nothing is saved. Tests that delete, restore, reload or
 * read the store need the save itself, which is what this waits for.
 *
 * Deliberately separate from typeInEditor rather than folded into it. Most
 * callers only care about the DOM, and making every one of them wait for a
 * write is how a helper that was supposed to save time ends up costing it.
 */
export async function saved(page: Page, text: string): Promise<void> {
  await expect
    .poll(async () => {
      const notes = (await readStore(page, "notes")) as { contentText?: string }[];
      return notes.some((note) => (note.contentText ?? "").includes(text));
    })
    .toBe(true);
}

/**
 * Waits until a new section order has actually reached IndexedDB.
 *
 * Reading the sidebar tells you what React has rendered, which is a different
 * claim: the reorder is written separately, so the DOM can show the new order
 * while storage still holds the old one. Reloading inside that window reads the
 * old order back, and the test fails on a machine that is merely fast — which
 * is what CI is.
 *
 * Takes the names the order should start with, so a caller can assert on as
 * much of the list as it cares about.
 */
export async function sectionsStored(page: Page, names: string[]): Promise<void> {
  await expect
    .poll(async () => {
      const types = (await readStore(page, "entityTypes")) as {
        name: string;
        sortOrder: number;
        hidden?: boolean;
      }[];
      return types
        .filter((type) => !type.hidden)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((type) => type.name)
        .slice(0, names.length);
    })
    .toEqual(names);
}

/** Waits for debounced persistence to land before asserting on stored state. */
export async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(SETTLE_MS);
}

export function mentions(page: Page) {
  return page.locator(".entity-mention");
}

/**
 * The content area, excluding the sidebar.
 *
 * Note titles appear in both places, so backlink assertions have to say which
 * one they mean — otherwise they can pass on a sidebar entry while the entity
 * page shows nothing.
 */
export function content(page: Page) {
  return page.getByRole("main");
}

/** A note listed in the entity page's backlinks. */
export function backlink(page: Page, title: string) {
  return content(page).getByRole("button", { name: title, exact: true });
}

/**
 * Opens a note from the sidebar's Recent list.
 *
 * Scoped to Recent because an unfiled note also appears in the folder tree, so
 * an unscoped query by title matches twice.
 */
export async function openSidebarNote(page: Page, title: string): Promise<void> {
  await page
    .getByTestId("recent-notes")
    .getByRole("button", { name: title, exact: true })
    .click();
}

/** Reads the app's persisted state straight from IndexedDB. */
export async function readStore(page: Page, storeName: string): Promise<unknown[]> {
  return page.evaluate(async (name) => {
    const request = indexedDB.open("notesapp");
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return new Promise<unknown[]>((resolve) => {
      const tx = database.transaction(name, "readonly").objectStore(name).getAll();
      tx.onsuccess = () => resolve(tx.result as unknown[]);
    });
  }, storeName);
}

/**
 * Picks one element up and carries it onto another, without letting go.
 *
 * Driven a step at a time rather than with `locator.dragTo`, which cannot be
 * used on a list that rearranges itself while it is being dragged.
 *
 * `dragTo` hovers the target as its last act, and hovering asserts that the
 * element would actually receive the pointer — which a reordering list denies
 * on purpose, because while a drag is live the list covers its own rows so
 * that nothing sliding under the pointer can steal the drop. The assertion
 * never comes good and the call times out.
 *
 * A pointer is not actionability-checked, so this does what one does: press
 * and travel.
 *
 * Leaving the drag in hand is what lets a test look at the list mid-gesture,
 * which is the whole point of the preview. Release with `page.mouse.up()`, or
 * use `dragOnto` where only the outcome matters.
 */
export async function liftOnto(
  page: Page,
  source: Locator,
  target: Locator,
): Promise<void> {
  await source.hover();
  const lift = await source.boundingBox();
  if (!lift) throw new Error("nothing to pick up: source has no box");
  const start = { x: lift.x + lift.width / 2, y: lift.y + lift.height / 2 };
  await page.mouse.down();

  /*
   * Measured after the press, not before it. Hovering the source may scroll it
   * into view, which moves the target too and leaves a box taken earlier
   * pointing at empty space. Nothing has been dragged yet at this point, so
   * the list is still arranged the way the test found it.
   */
  const landing = await target.boundingBox();
  if (!landing) throw new Error("the drag has nowhere to land: target has no box");
  /*
   * Two moves rather than one, because Chromium is free to coalesce the steps
   * of a single move into one `dragover` and a list that rearranges itself
   * needs more than one of them. A pointer in a real hand is sampled dozens of
   * times crossing a list, so this is the harness being made to behave like a
   * hand rather than an allowance the feature needs.
   */
  const to = { x: landing.x + landing.width / 2, y: landing.y + landing.height / 2 };
  await page.mouse.move((start.x + to.x) / 2, (start.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
}

/** Picks one element up, carries it onto another and lets go. */
export async function dragOnto(
  page: Page,
  source: Locator,
  target: Locator,
): Promise<void> {
  await liftOnto(page, source, target);
  await page.mouse.up();
}
