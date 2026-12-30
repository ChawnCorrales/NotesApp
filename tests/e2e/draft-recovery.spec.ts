/**
 * Words typed in the moment before the page died.
 *
 * The editor debounces its writes by 600ms. Before the draft stash existed,
 * reloading inside that window lost the text outright — measured at the time:
 * 0ms and 300ms after typing lost it, 700ms and 1200ms kept it, tracking the
 * debounce exactly. Flushing on pagehide does not fix it on its own, because
 * IndexedDB is asynchronous and the page is gone before the write commits.
 *
 * These tests use the delays that actually failed. A reload is the honest way
 * to test it: it destroys the page, which is the thing that was losing the work.
 */
import { expect, test } from "@playwright/test";
import {
  createNote,
  openApp,
  openSidebarNote,
  readStore,
  typeInEditor,
} from "./helpers";

/** Inside the debounce window, where the words were previously lost. */
for (const delay of [0, 300]) {
  test(`words typed ${delay}ms before a reload come back`, async ({ page }) => {
    await openApp(page);
    const title = `Reload after ${delay}ms`;
    await createNote(page, title);

    const text = `the sentence that must survive ${delay}`;
    await typeInEditor(page, text);
    if (delay > 0) await page.waitForTimeout(delay);

    await page.reload();
    await expect(
      page.getByRole("navigation", { name: "Campaign navigation" }),
    ).toBeVisible();

    // A reload opens the canon rather than the note that was being edited, so
    // the recovery is only visible once the note itself is open again.
    await openSidebarNote(page, title);
    await expect(page.locator(".ProseMirror")).toContainText(text);

    // Recovered onto the save path, not merely onto the screen: a recovery that
    // is itself unsaved would be lost by the very next reload.
    await expect
      .poll(async () => {
        const notes = (await readStore(page, "notes")) as {
          contentText?: string;
        }[];
        return notes.some((note) => (note.contentText ?? "").includes(text));
      })
      .toBe(true);
  });
}

test("a recovered draft is cleared once its save lands", async ({ page }) => {
  await openApp(page);
  const title = "Saved properly";
  await createNote(page, title);
  const text = "written moments before the page died";
  await typeInEditor(page, text);

  const draftKeys = () =>
    page.evaluate(() =>
      Object.keys(window.localStorage).filter((key) =>
        key.startsWith("notesapp.unsaved-draft."),
      ),
    );

  // Stash it the way the app really does, by killing the page mid-debounce.
  // Backgrounding the tab would do it too, but the flush starts a save straight
  // away and that save clears the draft, so there is no reliable moment to
  // observe one - an earlier version of this test raced exactly there.
  await page.reload();
  await expect(
    page.getByRole("navigation", { name: "Campaign navigation" }),
  ).toBeVisible();

  // Deterministic: a reload opens the canon, so no save has run yet and nothing
  // has had the chance to clear this.
  expect(await draftKeys()).toHaveLength(1);

  await openSidebarNote(page, title);
  await expect(page.locator(".ProseMirror")).toContainText(text);

  await expect
    .poll(async () => {
      const notes = (await readStore(page, "notes")) as {
        contentText?: string;
      }[];
      return notes.some((note) => (note.contentText ?? "").includes(text));
    })
    .toBe(true);

  // A holding pen, not a second copy: once the database holds the words, the
  // draft is no longer evidence of anything and should be gone.
  await expect.poll(async () => await draftKeys()).toEqual([]);
});

test("a stale draft does not overwrite a newer note", async ({ page }) => {
  await openApp(page);
  const title = "Newer on disk";
  await createNote(page, title);
  await typeInEditor(page, "the real content");

  await expect
    .poll(async () => {
      const notes = (await readStore(page, "notes")) as {
        contentText?: string;
      }[];
      return notes.some((note) =>
        (note.contentText ?? "").includes("the real content"),
      );
    })
    .toBe(true);

  const notes = (await readStore(page, "notes")) as { id: string }[];
  const noteId = notes[0].id;
  const key = "notesapp.unsaved-draft." + noteId;

  // Settle first. While a save is still pending, the teardown flush writes a
  // genuinely newer draft over the planted one, and the test then proves
  // nothing - which is exactly how an earlier version of it passed against a
  // build with the staleness check removed.
  await expect
    .poll(async () =>
      page.evaluate(
        (k) => window.localStorage.getItem(k) === null,
        key,
      ),
    )
    .toBe(true);

  // A draft left over from an older version of this note, as a crash on a
  // previous session would leave.
  await page.evaluate(
    (k) => {
      window.localStorage.setItem(
        k,
        JSON.stringify({
          content: JSON.stringify({
            type: "doc",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "STALE" }] },
            ],
          }),
          text: "STALE",
          at: 1,
        }),
      );
    },
    key,
  );

  await page.reload();
  await expect(
    page.getByRole("navigation", { name: "Campaign navigation" }),
  ).toBeVisible();

  // Still the planted draft, not one the app wrote on the way out.
  const plantedSurvived = await page.evaluate((k) => {
    const raw = window.localStorage.getItem(k);
    return raw ? (JSON.parse(raw) as { at: number }).at : null;
  }, key);
  expect(plantedSurvived).toBe(1);

  await openSidebarNote(page, title);
  await expect(page.locator(".ProseMirror")).toContainText("the real content");
  await expect(page.locator(".ProseMirror")).not.toContainText("STALE");
});
