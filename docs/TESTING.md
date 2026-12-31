# Testing strategy

The product's value is one loop:

> write → a name is recognised → it becomes a mention → the note becomes a
> backlink → the entity page and graph fill themselves in

Everything here protects that loop. Coverage is not a goal, and there is no
coverage threshold: a suite that guards the loop and nothing else is more useful
than one that touches every line and still lets a backlink quietly disappear.

## Layers

| Layer | Runner | Environment | What it is for |
| --- | --- | --- | --- |
| `tests/unit` | Vitest | node | Pure logic: matching rules, word boundaries, suppression filtering, text↔document position mapping, performance |
| `tests/integration` | Vitest | node + `fake-indexeddb` | Repository behaviour against a real IndexedDB: mention lifecycle, backlinks, aliases, renaming, persistence, groups |
| `tests/dom` | Vitest | happy-dom + `fake-indexeddb` | Logic that needs a DOM but is not a component: Markdown parsing and import |
| `tests/component` | Vitest | happy-dom + React Testing Library | Component behaviour a user can observe: navigation history, entity page |
| `tests/e2e` | Playwright | Chromium | The whole loop in a real browser: contenteditable, selection, decorations, reload |

```bash
npm test                  # all four Vitest projects
npm run test:unit         # fastest feedback while changing matching rules
npm run test:e2e          # Playwright; starts the dev server if not already running
npm run test:e2e:static   # Playwright; builds and serves the export instead
npm run test:types        # typechecks tests (they are excluded from the app build)
```

### Two targets for the same browser tests

The app has no server side, so `next build` with `output: "export"` emits the
whole product into `out/` as files any web server can serve. That folder is the
thing a host would deploy, and the browser treats it differently from the dev
server: it hydrates prerendered HTML, resolves hashed asset URLs, and gets a
static `404.html` instead of a framework-rendered one.

For a long time the suite drove `next dev` and nothing else, so a green run said
the *development* build works. `playwright.static.config.ts` runs the identical
150 tests against the export. It inherits the default config by spreading it, so
timeouts, retries and reporters cannot drift apart; it changes the base URL, the
server command, and the project name (`chromium-static`, which is how a merged
report tells the two runs apart).

CI runs both, four shards each. The build itself is a third guard: Next fails
`next build` outright on anything an export cannot represent - a route handler
reading a `Request`, a cookie, a redirect - so an unsupported feature cannot
reach the browser tests at all.

### No retries, so green means green

CI used to run with `retries: 2`. That makes a flaky test report green, which
means every green run says "nothing broke, probably" - and that softness spreads
to every other claim the suite makes.

Measured on 2026-12-31 before switching it off: 8 consecutive full-suite runs
locally with retries off, all 150 passing, and no CI job in this repo shows a
retry or a flaky test. One 11-minute shard looked like retries burning time and
was not - 6.8 minutes of it was `apt-get` installing the system dependencies
for Chromium, and its Playwright phase was 3.2 minutes with 38 passed.

If a test now fails intermittently, that is this setting working. Fix the test,
or the race it has found. Putting the retries back only hides it again.

### Why the editor is not tested in jsdom

There are no React Testing Library tests of `NoteEditor`. ProseMirror depends on
real layout, selection, and `contenteditable`; simulated in a DOM shim, a test
mostly asserts that the shim behaves the way the test author imagined. Every
editor behaviour — recognition while typing, deleting a mention, the "not this
entity" popover — is covered by Playwright instead, where it is real.

The tradeoff is that those tests are slower and need a browser. That is the
right price for the one part of the app that cannot be faked convincingly.

### Why mention rules are tested as pure functions

`EntityRecognizer` takes text and returns matches. That makes the product's
trickiest rules — `Ash` must not match inside `Ashen`, `The Red Queen` beats the
`Queen` nested inside it, an alias resolves to its entity — cheap to state and
instant to run. These are product decisions, and they read like product
decisions in `tests/unit/entity-recognition.test.ts`.

## What is covered

**Recognition.** Creating an entity makes later text match. Aliases resolve to
the same entity. Word boundaries hold in both directions: `Ash` is found in
`Ash waits`, `Ash's brother` and `(Ash)`, and not in `Ashen`, `ashes`, `flash`
or `Ashford`. Recognition survives edits before, after, and around a mention.

**Mention lifecycle.** Typing a name creates a mention; deleting the text
removes it; editing so it no longer matches removes it; retyping recreates it.
Multiple mentions in one note are tracked and numbered independently per entity.
Repeated saves replace rather than accumulate.

**Backlinks.** A mention lists the note on the entity's page. Removing the last
mention removes the backlink; removing one of several does not. A note that
names an entity six times appears once — the count is notes, not occurrences.

**Aliases and renaming.** Adding an alias matches new text, and matches text
written earlier once the campaign reindexes. Renaming preserves the entity's
identity, its relationships, and its backlinks. Removing an alias stops
recognition through it without touching the entity or the note. Merging folds
mentions, aliases, relationships and collection memberships into the surviving
entity.

**False-positive correction.** Marking one occurrence "not this entity" removes
only that occurrence, leaves the entity matching everywhere else including
elsewhere in the same note, leaves the note text untouched, and survives
re-saving, a full reindex, and a page reload.

**Persistence.** Notes, entities, aliases, relationships, suppressions, and
backlinks all survive a reload — asserted by closing and reopening the database
so the reads come from storage. The mention index can be discarded and rebuilt
from notes alone, and rebuilding is idempotent and honours suppressions.

**Markdown import.** Headings, lists, links, blockquotes, code blocks, tables and
GFM task lists all survive the round trip. Titles resolve front matter → leading
H1 → file name, and a promoted H1 is removed so it is not repeated. Raw HTML in a
`.md` file is never passed through as markup. Imported notes are recognised and
backlinked against existing entities — including inside tables — but import never
creates entities on its own. One unreadable file does not abort a batch.

**The workspace shell.** The app opens on the Campaign Canon with a card per
section and counts drawn from entities. Sections rename, recolour, reorder, hide
and create; deleting one that still holds entities is refused rather than
cascading. Tabs keep independent histories — going Back in one tab cannot move
another — and closing a tab never leaves the window empty.

**Folders.** Creating, renaming, nesting, and filing notes by drag or by the
"Move to…" picker. Two rules are pinned hard because breaking either looks like
data loss: a folder can never be moved inside its own subtree, and deleting a
folder lifts its notes and subfolders to the parent instead of cascading. A
folder whose parent is missing surfaces as a root rather than vanishing, and the
tree walk terminates even on data that already contains a cycle.

**Trash.** Deleting a note is a soft delete: the note keeps its content, leaves
the sidebar, search, backlinks, mention counts and the task viewer, and comes
back whole on restore — including recognising entities that were flagged while
it sat in the trash. The case worth naming: a campaign-wide re-index must not
resurrect a trashed note's mentions, which is exactly what would happen without
an explicit exclusion. Permanent deletion and emptying the trash are covered
separately.

**Graph.** Entities become nodes, stated relationships become edges, clicking a
node opens that entity, and three aliases of one entity still produce one node.

**Focus mode.** The PRD’s §17 example — “show only entities within two hops of
Marrow” — is what keeps the map readable past a screenful of entities. The
traversal rules are unit-tested because they are pure; the browser tests assert
on how many nodes are *drawn*, since that is the whole promise.

One rule is easy to get backwards: the walk runs over every edge, and the
category filters apply to its result. Filtering first would let hiding
Locations silently break the path between two Characters that runs through one,
and the map would claim they are unconnected.

**Deleting and merging an entity.** Deleting is a hard delete with no trash, so
the tests pin what survives it: the note text, every other entity, and the
relationships that did not involve it. Merging is the opposite promise — nothing
is lost — so its tests check the things most easily forgotten, which is exactly
what they caught. Merge repointed mentions and relationships but left collection
memberships and mention suppressions pointing at the entity it had just deleted.
The collection symptom is silent: `getCollectionContents` filters out members it
cannot resolve, so the collection simply appears to have one fewer thing in it
than the user put there. Both were unreachable until merge got a button.

**Export and import, as one thing.** The serialiser is tested as a *round
trip* rather than by comparing output to a fixture: a document is written,
exported, imported, and compared to the original. That is what a GM relies on
when they export a campaign they care about, and comparing against a fixture
would only prove the exporter still agrees with itself.

The headline case transplants a whole campaign into a fresh one — notes,
folder tree, entities, categories, aliases — and checks the *connections* come
back. Those are the thing most easily lost, because they were never stored:
they have to be re-derived on the other side rather than carried across.

Two things were sharpened after the fact. The first escaping tests used
"5 * 3" and "[draft]", both of which survive unescaped — a lone asterisk is
not emphasis and a bracket with no paren is not a link — so they passed
against a build with escaping deleted. And the round trip only became
meaningful once the test helper started writing a real document; it had only
ever written flattened text, which nothing noticed until export read the
document instead.

One ordering rule is worth naming: mentions are indexed once at the end of an
import, not per file. An import can create entities *and* the notes that
mention them, in whatever order the file picker hands them over, so indexing
as each note arrived would link only the notes that happened to sort after the
roster.

**Learned vocabulary.** The built-in word list cannot contain an invented
world’s nouns, so the app records what the GM actually chose for a noun and
reuses it. Three properties are pinned hard. A campaign’s own lesson beats the
shipped word list. An *override* teaches as strongly as an acceptance, and takes
effect immediately rather than after out-voting what came before — a correction
is the clearest signal there is. And a lesson never leaves its campaign: one
table’s sanctum is a Location, another’s is a Faction, and there is no global
truth to discover.

Writing that feature exposed a bug in the existing one. The create dialog was
reading the note’s *persisted* text, and saving is debounced — so a phrase
selected moments after typing it was classified against stale text, or in a new
note against nothing at all. The browser tests had been passing on timing luck.
The dialog now takes the live document, and those tests run three times faster
because they are no longer waiting for a save they never should have needed.

**Type inference.** Guessing a category from "Ash is a god" is a pure function
over text, so it is tested as one — no editor, no database. The suggestions are
the easy half; most of that file asserts what it *refuses* to guess. A wrong
category that pre-selects itself and gets confirmed by someone not really reading
is a mis-filed entity nobody notices, so abstaining is the behaviour under test:
no classification in the sentence, a noun merely nearby, a classification
belonging to a different sentence, an epithet that is not a kind of thing.

Those tests earned their place immediately — four real bugs in the first
implementation, including reading "Ash is a god of the deep roads" as a *road*
and "a merchant before the war" as an *event*, both because the scan ran past the
noun phrase into the following clause.

The browser tests cover only what a browser can prove: that the note's text
reaches the dialog, that the guess resolves to a category the campaign actually
has, and that overriding it sticks.

**The selection menu.** Selecting a phrase offers Create, Link to existing, and
— only when the selection covers a recognised mention — Ignore. The tests assert
what each produces rather than how the menu looks: linking writes an alias, so
the phrase must light up in the note being written, in the note already written,
and in one written afterwards. Ignoring must remove exactly one occurrence,
leave the others, and survive a reload.

One caution recorded here because it cost time. A test that navigates away and
back cannot prove anything about in-editor state: the editor is keyed on the note
id, so returning remounts it and resets everything the test meant to check. The
first version of the dismissal test did exactly that and passed against a
deliberately broken build. If a test involves leaving the note, it is testing
persistence, not the editor.

**Collections.** A collection holds notes *and* entities, and never owns them:
deleting one leaves every note and entity where it was, and removing a member
removes the membership only. Membership survives what a folder move would break,
because filing is storage and a collection is meaning. A trashed note leaves the
collection but keeps its membership, so restoring puts it back.

The counts shown on the browse-all cards and in the sidebar come from
`listCollectionSummaries`, which is a different code path from the contents the
collection actually displays — so a test asserts the two agree. It also has to
survive a membership pointing at something that no longer exists, which is what
an interrupted delete leaves behind; deleting an entity alone never exercises
that, because it cascades its memberships away first.

At the component level, the tests drive what a GM does: tick a box, type a name.
Creating a collection from inside the note being written is the interaction
worth protecting — being sent to a management screen mid-sentence is exactly the
interruption §3 forbids.

## Performance

`tests/unit/recognition-performance.test.ts` runs 1,000 entities against a
~40,000 character note. The thresholds are deliberately loose — a timing
assertion tight enough to be meaningful is also tight enough to fail on a busy
machine. What it actually guards is the *algorithm*: one test compares scan time
with 10 entities against 1,000, and fails if the ratio explodes. Replace
Aho-Corasick with a per-entity loop and that ratio goes from ~1 to ~100.

A companion test asserts the matcher still finds mentions, so the timings can
never look good because recognition silently stopped working.

## Notes for future contributors

- **Timing.** Saving is debounced (600ms) and reindexing after that (400ms). In
  Playwright, prefer a web-first assertion over a sleep; `settle()` exists for
  the cases where the thing being waited on is a database write with no visible
  signal.
- **Titles appear twice.** Note titles show in both the sidebar and the entity
  page's backlinks. Backlink assertions use the `backlink()` helper, which scopes
  to the content area — an unscoped query can pass on a sidebar entry while the
  entity page is empty.
- **Selection in Playwright** is made by placing a DOM Range, not by driving
  Shift+ArrowLeft. Keyboard selection was systematically off by one and produced
  entities named `sh` and `eyhaven`. ProseMirror still syncs from the DOM
  selection, so the code path under test is unchanged.
- **Two workers, not more.** All Playwright workers share one server - the dev
  server, or the static one serving `out/`; higher parallelism slows renders
  enough that debounced recognition starts racing the assertions.

## Access patterns and indexes

`tests/integration/access-patterns.test.ts` pins the contract of each indexed
read — what it includes, excludes, and in what order. Indexes fail invisibly:
a query that reverts to reading the whole table returns identical answers, just
slower, so only a shape comparison catches it. That comparison lives in
`access-patterns-performance.test.ts`, which asserts Recent costs materially
less than reading the campaign.

**Do not time the mention-count path against `fake-indexeddb`.** Its
compound-index cursor is pathologically slow — 12,000 keys did not finish in
three minutes — while the same cursor takes 152ms in Chromium against 277ms to
load the equivalent rows. Timing against the fake backend would have pushed the
code toward the option that is *slower* in production. That path is covered for
correctness only, and was measured in a real browser.

## Migrations

`tests/integration/migrations.test.ts` builds a database under each older
released schema, seeds it with data shaped the way that version actually wrote
it, then opens it with the current `NotesAppDatabase` and lets Dexie run the
upgrades — the same sequence that happens on a real machine.

Every released version is covered, and each is checked for notes and their
content, entities, categories, aliases, mentions, relationships, folder
hierarchy, filing, tasks, tags, favourites, visit history, entity groups, and
false-positive corrections. Repeat upgrades and an empty database are covered
too.

Two rules make these worth having:

**Assert through the app's queries, not raw table reads.** When `deletedAt`
became part of an index, every note was still in its table *and* invisible to
every list in the UI. A test reading `db.notes.toArray()` would have passed
while the user saw nothing. So the assertions go through `listLiveNotes`,
`getBacklinks`, `listAliases` and friends.

**`tests/helpers/legacy-db.ts` is frozen history.** Those schema snapshots
describe what is on real users' machines. Editing one to make a test pass stops
it describing reality, and the next migration bug ships unnoticed.

These tests were verified to fail: disabling the version 6 repair fails exactly
the five assertions about note visibility on the versions that wrote `null`.

## Known gaps

- No test asserts the *visual* treatment of a mention beyond its category
  attribute. Entity styling is deliberately subtle and would make for brittle
  assertions.
- Task extraction and the global task viewer have no coverage yet.
- Sync and conflict resolution are untested because they do not exist.
- Suppressions are keyed on an occurrence ordinal, so inserting an *earlier*
  occurrence of the same entity shifts which one is suppressed. This is a
  deliberate tradeoff over character offsets, which drift on every edit; there
  is no test pinning the shifted-ordinal behaviour because it is not yet decided
  what the right answer is.
