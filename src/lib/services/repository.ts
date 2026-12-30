/**
 * The Dexie-backed implementation of the service layer.
 *
 * This is the only module that knows the app stores data in IndexedDB.
 * Components never import it directly — they import `lib/services`, which is
 * the surface a server API would eventually mirror. Keeping the boundary here
 * is what makes a second implementation possible without touching the UI.
 *
 * It is also the seam where a sync engine lives: every mutation below is the
 * natural place to enqueue a pending sync operation (PRD §36).
 */

import { db, newId } from "../db/db";
import { NOT_DELETED } from "../db/types";
import type {
  Collection,
  CollectionMemberType,
  Entity,
  EntityAlias,
  EntityMention,
  EntityType,
  EntityTypeHint,
  Folder,
  GraphNodePosition,
  ID,
  Note,
  Relationship,
  Task,
} from "../db/types";
import { wouldCreateCycle } from "../folders/tree";
import {
  EntityRecognizer,
  filterSuppressed,
  suppressionKey,
  type EntityMatch,
} from "../entities/recognizer";
import {
  fail,
  ok,
  type CollectionContents,
  type CollectionMemberRequest,
  type CollectionSummary,
  type CreateEntityRequest,
  type CreateEntityTypeRequest,
  type CreateNoteRequest,
  type CreateRelationshipRequest,
  type EntityMentionCount,
  type EntityTypeCount,
  type EntityTypeSuggestion,
  type ImportMarkdownRequest,
  type ImportOutcome,
  type RecordTypeHintRequest,
  type Result,
  type SuppressMentionRequest,
  type UnsuppressMentionRequest,
} from "./contracts";
import { extractClassifier } from "../entities/type-inference";
import {
  ENTITY_DIRECTORY,
  entityToMarkdown,
  noteToMarkdown,
  safeFileName,
  uniquePath,
  type ExportedFile,
} from "../export/files";
import { parseMarkdownFile, type ParsedEntity } from "../import/markdown";
import { deriveTasksFromContent } from "../notes/derive";

const EMPTY_SUPPRESSIONS: ReadonlySet<string> = new Set();

/**
 * Builds the campaign's recogniser from stored data.
 *
 * Operations that need recognition build it here rather than accepting one.
 * An automaton is behaviour, not data — it cannot be sent in a request body,
 * so an operation that required the caller to supply one could never be served
 * over HTTP. Building it internally costs a scan of the entity vocabulary,
 * which is small next to the note pass these operations already perform.
 */
async function buildCampaignRecognizer(campaignId: ID): Promise<EntityRecognizer> {
  const [entities, aliases] = await Promise.all([
    db.entities.where("campaignId").equals(campaignId).toArray(),
    db.entityAliases.where("campaignId").equals(campaignId).toArray(),
  ]);
  return EntityRecognizer.fromCampaign(entities, aliases);
}

/* ------------------------------------------------------- indexed queries */

/**
 * Range bounds for compound-index scans.
 *
 * Written out rather than using `Dexie.minKey`/`Dexie.maxKey`, whose concrete
 * values depend on what the host environment supports — a string sentinel under
 * plain Node, an array sentinel once IndexedDB is present. Load-bearing query
 * bounds should not change shape between the browser and the test runner.
 *
 * Ids are strings, so `""` sorts below and `"￿"` above any of them.
 * Timestamps are numbers, so the infinities bound them exactly.
 */
const ID_LOW = "";
const ID_HIGH = "￿";
const TIME_LOW = -Infinity;
const TIME_HIGH = Infinity;

/**
 * Every live note in a campaign, read through
 * `[campaignId+deletedAt+updatedAt]`.
 *
 * Shared so the several places that need this — search, the folder tree, the
 * command palette, re-indexing — all get the index rather than each
 * rediscovering it, and none of them can drift back into reading trashed rows.
 */
export function liveNotesQuery(campaignId: ID) {
  return db.notes
    .where("[campaignId+deletedAt+updatedAt]")
    .between(
      [campaignId, NOT_DELETED, TIME_LOW],
      [campaignId, NOT_DELETED, TIME_HIGH],
    );
}

export async function listLiveNotes(campaignId: ID): Promise<Note[]> {
  return liveNotesQuery(campaignId).toArray();
}

/** The `limit` most recently edited live notes, newest first. */
export async function listRecentNotes(campaignId: ID, limit: number): Promise<Note[]> {
  // Ordered by the index, so this reads `limit` rows rather than the campaign.
  return liveNotesQuery(campaignId).reverse().limit(limit).toArray();
}

/* ------------------------------------------------------------------ notes */

/**
 * A new, empty note.
 *
 * Takes one request object like every other create, so the whole argument list
 * is a JSON body: the server-side shape of this is `POST /notes`. Fields the
 * store owns — id, timestamps, `syncVersion`, `deletedAt` — are assigned here
 * and are deliberately not accepted from the caller.
 */
export async function createNote(request: CreateNoteRequest): Promise<Note> {
  const now = Date.now();
  const note: Note = {
    id: newId(),
    campaignId: request.campaignId,
    title: request.title ?? "",
    content: request.content ?? "",
    contentText: request.contentText ?? "",
    folderId: request.folderId ?? null,
    visibility: "gm",
    isLocked: false,
    localOnly: false,
    createdAt: now,
    updatedAt: now,
    syncVersion: 0,
    deletedAt: NOT_DELETED,
  };

  await db.notes.add(note);
  return note;
}

export async function updateNote(
  noteId: ID,
  changes: Partial<Omit<Note, "id" | "campaignId" | "createdAt">>,
): Promise<void> {
  await db.notes.update(noteId, { ...changes, updatedAt: Date.now() });
}

/**
 * Moves a note to the trash.
 *
 * Its mentions and tasks go with it. That is what keeps every other query
 * honest without each one having to remember to filter: a trashed note stops
 * appearing in backlinks, mention counts and the task viewer because the rows
 * those views read are gone, not because each caller checked a flag.
 *
 * The note's own content is untouched, so restoring is exact.
 */
export async function trashNote(noteId: ID): Promise<void> {
  await db.transaction("rw", [db.notes, db.entityMentions, db.tasks], async () => {
    await db.notes.update(noteId, { deletedAt: Date.now() });
    await db.entityMentions.where("noteId").equals(noteId).delete();
    await db.tasks.where("noteId").equals(noteId).delete();
  });
}

/**
 * Restores a note from the trash and rebuilds what trashing removed.
 *
 * Recognition is rebuilt from the campaign's *current* vocabulary, so a name
 * flagged while the note sat in the trash is recognised the moment it comes
 * back.
 */
export async function restoreNote(noteId: ID): Promise<void> {
  const note = await db.notes.get(noteId);
  if (!note) return;

  const recognizer = await buildCampaignRecognizer(note.campaignId);
  await db.notes.update(noteId, { deletedAt: NOT_DELETED });
  await syncMentionsForNote(noteId, note.campaignId, recognizer.findMatches(note.contentText));
  await syncTasksForNote(noteId, note.campaignId, deriveTasksFromContent(note.content));
}

/**
 * Notes currently in the trash, most recently deleted first.
 *
 * Read through the same index as live notes, from just above the sentinel, so
 * the campaign's live notes are never touched.
 */
export async function listTrashedNotes(campaignId: ID): Promise<Note[]> {
  const notes = await db.notes
    .where("[campaignId+deletedAt+updatedAt]")
    .between(
      [campaignId, NOT_DELETED + 1, TIME_LOW],
      [campaignId, TIME_HIGH, TIME_HIGH],
    )
    .toArray();

  return notes.sort((a, b) => b.deletedAt - a.deletedAt);
}

/** Permanently removes every note in the trash. */
export async function emptyTrash(campaignId: ID): Promise<number> {
  const trashed = await listTrashedNotes(campaignId);
  for (const note of trashed) {
    await deleteNote(note.id);
  }
  return trashed.length;
}

/**
 * Permanently deletes a note and everything derived from it.
 *
 * Mentions and tasks are regenerated from note content, so they have no meaning
 * once the note is gone and would otherwise leave phantom backlinks pointing at
 * a note that no longer exists.
 */
export async function deleteNote(noteId: ID): Promise<void> {
  // Passed as an array: Dexie's positional overloads stop at five tables.
  await db.transaction(
    "rw",
    [
      db.notes,
      db.entityMentions,
      db.tasks,
      db.favorites,
      db.noteTags,
      db.visits,
      db.mentionSuppressions,
      db.collectionMembers,
    ],
    async () => {
      await db.notes.delete(noteId);
      await db.collectionMembers
        .where("[memberType+memberId]")
        .equals(["note", noteId])
        .delete();
      await db.entityMentions.where("noteId").equals(noteId).delete();
      await db.tasks.where("noteId").equals(noteId).delete();
      await db.favorites.where("noteId").equals(noteId).delete();
      await db.noteTags.where("noteId").equals(noteId).delete();
      await db.visits.where("noteId").equals(noteId).delete();
      await db.mentionSuppressions.where("noteId").equals(noteId).delete();
    },
  );
}

/* ----------------------------------------------------------------- import */

// MarkdownFile and ImportOutcome now live in contracts.ts, with the rest of
// the shapes that cross the boundary.

/**
 * Imports Markdown files as notes (PRD §19).
 *
 * Each file is parsed and indexed independently, so one malformed document
 * cannot abort the batch and leave the user with a half-finished import and no
 * idea which file broke it.
 *
 * Recognition runs against the campaign's existing vocabulary as each note
 * lands, which means an import of twenty session logs immediately backlinks
 * every entity the GM has already flagged.
 */
export async function importMarkdownNotes({
  campaignId,
  files,
}: ImportMarkdownRequest): Promise<ImportOutcome> {
  const imported: Note[] = [];
  const entities: Entity[] = [];
  const sectionsCreated: string[] = [];
  const failed: ImportOutcome["failed"] = [];

  /**
   * Canon sections by lowercased name, so a file saying `category: characters`
   * finds the section called `Characters`.
   */
  const sections = new Map(
    (await db.entityTypes.where("campaignId").equals(campaignId).toArray()).map(
      (t) => [t.name.toLowerCase(), t],
    ),
  );

  /**
   * Finds the section a file asks for, creating it if this campaign has none.
   *
   * Rejecting the file instead would be the tidier rule and the less useful
   * one: importing a bestiary that says `category: Monsters` should work, and
   * the Canon is the user's to edit afterwards either way. Created sections are
   * reported so the appearance is never silent.
   */
  async function sectionFor(name: string | undefined): Promise<EntityType> {
    const wanted = name?.trim();
    if (wanted) {
      const existing = sections.get(wanted.toLowerCase());
      if (existing) return existing;

      const created = await createEntityType({
        campaignId,
        name: wanted,
        icon: "◇",
        themeKey: "concept",
      });
      sections.set(wanted.toLowerCase(), created);
      sectionsCreated.push(created.name);
      return created;
    }

    // No category given: anything already there beats inventing a section.
    const first = [...sections.values()].sort((a, b) => a.sortOrder - b.sortOrder)[0];
    if (first) return first;
    return sectionFor("Concepts");
  }

  /** Folders by lowercased path, created on demand for a `folder:` key. */
  const foldersByPath = new Map<string, Folder>();
  for (const folder of await db.folders.where("campaignId").equals(campaignId).toArray()) {
    foldersByPath.set(folder.name.toLowerCase(), folder);
  }

  async function folderFor(path: string | undefined): Promise<ID | null> {
    const trimmed = path?.trim();
    if (!trimmed) return null;

    let parent: ID | null = null;
    let walked = "";

    for (const segment of trimmed.split("/").map((s) => s.trim()).filter(Boolean)) {
      walked = walked ? `${walked}/${segment}` : segment;
      const key = walked.toLowerCase();

      const existing = foldersByPath.get(key);
      if (existing) {
        parent = existing.id;
        continue;
      }

      const created = await createFolder(campaignId, segment, parent);
      foldersByPath.set(key, created);
      parent = created.id;
    }

    return parent;
  }

  async function addEntity(parsed: ParsedEntity): Promise<void> {
    const section = await sectionFor(parsed.category);
    const entity = await createEntity({
      campaignId,
      name: parsed.name,
      entityTypeId: section.id,
      description: parsed.description,
    });

    for (const alias of parsed.aliases) {
      await addAlias(entity.id, alias);
    }

    entities.push(entity);
  }

  for (const file of files) {
    try {
      const parsed = parseMarkdownFile(file.content, file.name);

      if (parsed.kind === "entity") {
        await addEntity(parsed.entity);
        continue;
      }

      const note = await createNote({
        campaignId,
        title: parsed.note.title,
        content: JSON.stringify(parsed.note.doc),
        contentText: parsed.note.text,
        folderId: await folderFor(parsed.note.folderPath),
      });

      await syncTasksForNote(note.id, campaignId, parsed.note.tasks);
      imported.push(note);
    } catch (error) {
      failed.push({
        name: file.name,
        reason: error instanceof Error ? error.message : "Could not read file",
      });
    }
  }

  /**
   * Mentions are indexed once at the end rather than per file.
   *
   * An import can create entities *and* the notes that mention them, in any
   * order. Indexing as each note arrived would miss every entity defined in a
   * later file — so a roster and a session log imported together would only
   * link if the roster happened to sort first.
   */
  if (imported.length > 0 || entities.length > 0) {
    await reindexCampaign(campaignId);
  }

  return { imported, entities, sectionsCreated, failed };
}
/* ---------------------------------------------------------------- folders */

export async function createFolder(
  campaignId: ID,
  name: string,
  parentFolderId: ID | null = null,
): Promise<Folder> {
  const folder: Folder = {
    id: newId(),
    campaignId,
    parentFolderId,
    name: name.trim() || "New folder",
    createdAt: Date.now(),
  };

  await db.folders.add(folder);
  return folder;
}

export async function renameFolder(folderId: ID, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) return;
  await db.folders.update(folderId, { name: trimmed });
}


/**
 * Reparents a folder, refusing moves that would detach a subtree.
 *
 * The check happens here rather than only in the UI because a drop target is
 * not the only way in — and a folder moved inside itself disappears from the
 * tree entirely, taking every note under it out of reach.
 */
export async function moveFolder(
  folderId: ID,
  newParentId: ID | null,
): Promise<Result> {
  const folder = await db.folders.get(folderId);
  if (!folder) return fail("not_found", "That folder no longer exists.");
  if (folder.parentFolderId === newParentId) return ok(undefined);

  const siblings = await db.folders
    .where("campaignId")
    .equals(folder.campaignId)
    .toArray();

  if (wouldCreateCycle(siblings, folderId, newParentId)) {
    return fail("conflict", "A folder cannot be moved inside itself.");
  }

  await db.folders.update(folderId, { parentFolderId: newParentId });
  return ok(undefined);
}

/**
 * Deletes a folder and lifts its contents to the parent.
 *
 * Never cascades. A folder is a filing decision, not a container the user
 * intends to own the notes inside it — deleting "Session logs" should not
 * delete the sessions.
 */
export async function deleteFolder(
  folderId: ID,
): Promise<{ notesMoved: number; foldersMoved: number }> {
  const folder = await db.folders.get(folderId);
  if (!folder) return { notesMoved: 0, foldersMoved: 0 };

  const parentId = folder.parentFolderId;

  return db.transaction("rw", [db.folders, db.notes], async () => {
    const childFolders = await db.folders
      .where("parentFolderId")
      .equals(folderId)
      .toArray();
    await Promise.all(
      childFolders.map((child) =>
        db.folders.update(child.id, { parentFolderId: parentId }),
      ),
    );

    const notes = await db.notes.where("folderId").equals(folderId).toArray();
    await Promise.all(
      notes.map((note) => db.notes.update(note.id, { folderId: parentId })),
    );

    await db.folders.delete(folderId);
    return { notesMoved: notes.length, foldersMoved: childFolders.length };
  });
}

/** Files a note into a folder, or to the top level when `folderId` is null. */
export async function moveNoteToFolder(
  noteId: ID,
  folderId: ID | null,
): Promise<void> {
  await db.notes.update(noteId, { folderId, updatedAt: Date.now() });
}

/* --------------------------------------------------------------- entities */

export async function createEntity({
  campaignId,
  name,
  entityTypeId,
  description = "",
}: CreateEntityRequest): Promise<Entity> {
  const now = Date.now();
  const entity: Entity = {
    id: newId(),
    campaignId,
    name: name.trim(),
    entityTypeId,
    description,
    autoLink: true,
    createdAt: now,
    updatedAt: now,
  };

  await db.entities.add(entity);
  return entity;
}

/**
 * Renames an entity.
 *
 * Nothing else has to change: mentions are derived from the current name on the
 * next scan, and relationships reference the id, so both survive untouched.
 * This is the §62 requirement that renaming preserves existing relationships.
 */
/**
 * Renames the campaign.
 *
 * Refuses a blank name, the way renameFolder does. A note may sit untitled
 * while it is being written — the editor shows a placeholder and nothing is
 * lost — but the campaign's name is the sidebar header and the canon heading,
 * so an empty one leaves the GM looking at a blank chrome with no way back to
 * what it used to say. The caller keeps a draft, so typing still feels normal;
 * it is only the write that is refused.
 */
export async function renameCampaign(campaignId: ID, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) return;
  await db.campaigns.update(campaignId, { name: trimmed, updatedAt: Date.now() });
}

export async function renameEntity(entityId: ID, name: string): Promise<void> {
  await db.entities.update(entityId, { name: name.trim(), updatedAt: Date.now() });
}

export async function updateEntity(
  entityId: ID,
  changes: Partial<Omit<Entity, "id" | "campaignId" | "createdAt">>,
): Promise<void> {
  await db.entities.update(entityId, { ...changes, updatedAt: Date.now() });
}

export async function deleteEntity(entityId: ID): Promise<void> {
  await db.transaction(
    "rw",
    [
      db.entities,
      db.entityAliases,
      db.entityMentions,
      db.relationships,
      db.mentionSuppressions,
      db.collectionMembers,
    ],
    async () => {
      await db.entities.delete(entityId);
      await db.entityAliases.where("entityId").equals(entityId).delete();
      await db.entityMentions.where("entityId").equals(entityId).delete();
      await db.relationships.where("sourceEntityId").equals(entityId).delete();
      await db.relationships.where("targetEntityId").equals(entityId).delete();
      await db.mentionSuppressions.where("entityId").equals(entityId).delete();
      // Collection memberships referring to a deleted entity would otherwise
      // leave the collection listing something that no longer exists.
      await db.collectionMembers
        .where("[memberType+memberId]")
        .equals(["entity", entityId])
        .delete();
    },
  );
}

export async function addAlias(entityId: ID, alias: string): Promise<EntityAlias | null> {
  const trimmed = alias.trim();
  if (!trimmed) return null;

  const existing = await db.entityAliases
    .where("entityId")
    .equals(entityId)
    .filter((a) => a.alias.toLowerCase() === trimmed.toLowerCase())
    .first();
  if (existing) return existing;

  const entity = await db.entities.get(entityId);
  const record: EntityAlias = {
    id: newId(),
    entityId,
    alias: trimmed,
    campaignId: entity?.campaignId ?? "",
  };
  await db.entityAliases.add(record);
  return record;
}

export async function removeAlias(aliasId: ID): Promise<void> {
  await db.entityAliases.delete(aliasId);
}

/**
 * Folds `sourceId` into `targetId` (PRD §12).
 *
 * The source's name becomes an alias of the target rather than being discarded,
 * so text that only ever used the old name still resolves. Relationships are
 * repointed and self-references dropped, which is what would otherwise appear
 * after merging two entities that were already related to each other.
 *
 * Everything that pointed at the source has to be dealt with, or the merge
 * quietly loses something. Collection memberships are repointed — a collection
 * that held "Old Marrow" means to hold Marrow — rather than left behind, where
 * they would reference a deleted entity and the collection would simply appear
 * to shrink. The source's mention suppressions are dropped instead: they name an
 * occurrence of an entity that no longer exists, and the target's occurrences
 * are renumbered by the merge, so carrying them over would reject the wrong
 * words.
 */
export async function mergeEntities(sourceId: ID, targetId: ID): Promise<void> {
  if (sourceId === targetId) return;

  // The array form: Dexie's variadic overload stops at five tables, and this
  // needs seven.
  await db.transaction(
    "rw",
    [
      db.entities,
      db.entityAliases,
      db.entityMentions,
      db.relationships,
      db.mentionSuppressions,
      db.collectionMembers,
    ],
    async () => {
      const source = await db.entities.get(sourceId);
      if (!source) return;

      await db.entityAliases.add({
        id: newId(),
        entityId: targetId,
        alias: source.name,
        campaignId: source.campaignId,
      });

      const inheritedAliases = await db.entityAliases
        .where("entityId")
        .equals(sourceId)
        .toArray();
      await db.entityAliases.bulkPut(
        inheritedAliases.map((a) => ({ ...a, entityId: targetId })),
      );

      await db.entityMentions.where("entityId").equals(sourceId).modify({
        entityId: targetId,
      });

      await db.relationships.where("sourceEntityId").equals(sourceId).modify({
        sourceEntityId: targetId,
      });
      await db.relationships.where("targetEntityId").equals(sourceId).modify({
        targetEntityId: targetId,
      });

      const selfLoops = await db.relationships
        .where("sourceEntityId")
        .equals(targetId)
        .filter((r) => r.targetEntityId === targetId)
        .primaryKeys();
      await db.relationships.bulkDelete(selfLoops);

      // Repointed one at a time so a collection holding both entities ends up
      // with one membership rather than a duplicate row for the same thing.
      const memberships = await db.collectionMembers
        .where("[memberType+memberId]")
        .equals(["entity", sourceId])
        .toArray();
      for (const membership of memberships) {
        const alreadyThere = await db.collectionMembers
          .where("[collectionId+memberType+memberId]")
          .equals([membership.collectionId, "entity", targetId])
          .first();
        if (alreadyThere) await db.collectionMembers.delete(membership.id);
        else await db.collectionMembers.update(membership.id, { memberId: targetId });
      }

      await db.mentionSuppressions.where("entityId").equals(sourceId).delete();

      await db.entities.delete(sourceId);
    },
  );
}

/* --------------------------------------------------------------- mentions */

/**
 * Replaces every mention recorded for a note.
 *
 * Delete-then-insert rather than a diff. The recogniser already produces the
 * complete, authoritative set for the note, and at the scale of one note's
 * mentions the write is trivial — whereas a diff would have to reason about
 * positions shifting, which is exactly the bookkeeping this design avoids.
 */
export async function syncMentionsForNote(
  noteId: ID,
  campaignId: ID,
  matches: EntityMatch[],
): Promise<void> {
  // Suppressed occurrences are excluded here rather than at the UI layer, so a
  // correction removes the backlink too. A mention the user has explicitly
  // rejected must not keep the note listed on the entity's page.
  const suppressed = await getSuppressionKeysForNote(noteId);
  const kept = filterSuppressed(matches, suppressed);

  const rows: EntityMention[] = kept.map((match) => ({
    id: newId(),
    entityId: match.entityId,
    noteId,
    campaignId,
    from: match.start,
    to: match.end,
    detectedText: match.detectedText,
    occurrence: match.occurrence,
  }));

  await db.transaction("rw", db.entityMentions, async () => {
    await db.entityMentions.where("noteId").equals(noteId).delete();
    if (rows.length > 0) await db.entityMentions.bulkAdd(rows);
  });
}

/**
 * Rebuilds the mention index for every note in a campaign.
 *
 * Without this, mentions would only ever be computed for the note being edited,
 * and the central promise of the product would quietly half-work: flag "Marrow"
 * today and the six sessions you already wrote about him would never appear as
 * backlinks, because those notes are not going to be saved again.
 *
 * Runs whenever the entity vocabulary changes — a new entity, a rename, an
 * added alias, an auto-link toggle — which is rare compared to typing. Cost is
 * one linear scan per note, and the automaton is shared across all of them.
 */
export async function reindexCampaign(campaignId: ID): Promise<number> {
  /*
   * The read and the write are one transaction, and `notes` is in its scope
   * even though nothing here writes to it.
   *
   * Every mention below is derived from `contentText` as stored. Read that
   * before a concurrent save and commit the write after it, and this rebuild
   * deletes the mentions that save had just indexed, replacing them with ones
   * built from text that is already gone. Nothing repairs it afterwards: a
   * reindex runs when the vocabulary changes, the vocabulary has not changed
   * again, and so the backlink stays missing until the note is next edited.
   *
   * This is hardening, not a repair: that interleaving could not be reached.
   * Creating an entity navigates away from the note, which unmounts the
   * editor and flushes its save about 400ms before this rebuild's debounce
   * fires, so the read sees fresh text. A probe on the unguarded version,
   * with an extra await widening the window, found no stale read and no lost
   * mention in 150 concurrent rounds - against fake-indexeddb, whose
   * scheduler is not a browser's, so that rules it out for the test harness
   * rather than in general.
   *
   * Guarded anyway, because the ordering that saves it is incidental: two
   * debounce constants that happen not to collide, neither of them written
   * down as a constraint on the other. The cost is holding `notes` for the
   * length of a rebuild.
   */
  // Passed as an array: Dexie's positional overloads stop at five tables.
  return db.transaction(
    "rw",
    [
      db.notes,
      db.entities,
      db.entityAliases,
      db.mentionSuppressions,
      db.entityMentions,
    ],
    async () => {
      const recognizer = await buildCampaignRecognizer(campaignId);

      // Trashed notes are excluded by the index range, or the next vocabulary
      // change would rebuild mentions for them and quietly restore their
      // backlinks.
      const [notes, suppressions] = await Promise.all([
        listLiveNotes(campaignId),
        db.mentionSuppressions.where("campaignId").equals(campaignId).toArray(),
      ]);

      // Grouped once rather than queried per note: a full reindex over a large
      // campaign would otherwise issue one lookup per note.
      const suppressedByNote = new Map<ID, Set<string>>();
      for (const s of suppressions) {
        let set = suppressedByNote.get(s.noteId);
        if (!set) {
          set = new Set();
          suppressedByNote.set(s.noteId, set);
        }
        set.add(suppressionKey(s.entityId, s.occurrenceIndex));
      }

      const rows: EntityMention[] = [];
      for (const note of notes) {
        const matches = filterSuppressed(
          recognizer.findMatches(note.contentText),
          suppressedByNote.get(note.id) ?? EMPTY_SUPPRESSIONS,
        );

        for (const match of matches) {
          rows.push({
            id: newId(),
            entityId: match.entityId,
            noteId: note.id,
            campaignId,
            from: match.start,
            to: match.end,
            detectedText: match.detectedText,
            occurrence: match.occurrence,
          });
        }
      }

      await db.entityMentions.where("campaignId").equals(campaignId).delete();
      if (rows.length > 0) await db.entityMentions.bulkAdd(rows);

      return rows.length;
    },
  );
}

/**
 * Notes that mention `entityId`, most recently edited first (PRD §11, §13).
 *
 * The distinct note ids come from index keys via `[entityId+noteId]`, so an
 * entity named in a hundred places still costs one key read per distinct note
 * rather than loading a hundred mention rows to throw most of them away.
 */
export async function getBacklinks(entityId: ID): Promise<Note[]> {
  const keys = (await db.entityMentions
    .where("[entityId+noteId]")
    .between([entityId, ID_LOW], [entityId, ID_HIGH])
    .uniqueKeys()) as unknown as [ID, ID][];

  const notes = await db.notes.bulkGet(keys.map(([, noteId]) => noteId));

  return notes
    .filter((n): n is Note => Boolean(n))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * How many notes mention each entity, for popovers and graph node weighting.
 *
 * "How many distinct notes" is answered from `[campaignId+entityId+noteId]`
 * index keys without loading a single row. This is the query most exposed to
 * the PRD's 100,000-mention target (§63) — it runs on the Canon, the section
 * views and the graph.
 */
export async function getMentionCounts(
  campaignId: ID,
): Promise<EntityMentionCount[]> {
  const keys = (await db.entityMentions
    .where("[campaignId+entityId+noteId]")
    .between(
      [campaignId, ID_LOW, ID_LOW],
      [campaignId, ID_HIGH, ID_HIGH],
    )
    .uniqueKeys()) as unknown as [ID, ID, ID][];

  const counts = new Map<ID, number>();
  for (const [, entityId] of keys) {
    counts.set(entityId, (counts.get(entityId) ?? 0) + 1);
  }
  // An array, not the Map: a Map serialises to `{}`, so returning one would
  // give a future HTTP client an empty result with no error.
  return [...counts].map(([entityId, noteCount]) => ({ entityId, noteCount }));
}

/**
 * Distinct (noteId, entityId) pairs for a campaign, for co-occurrence.
 *
 * The graph only needs to know which entities share a note, never the mention
 * text or offsets, so this reads index keys instead of rows.
 */
export async function getMentionPairs(
  campaignId: ID,
): Promise<{ noteId: ID; entityId: ID }[]> {
  const keys = (await db.entityMentions
    .where("[campaignId+entityId+noteId]")
    .between(
      [campaignId, ID_LOW, ID_LOW],
      [campaignId, ID_HIGH, ID_HIGH],
    )
    .uniqueKeys()) as unknown as [ID, ID, ID][];

  return keys.map(([, entityId, noteId]) => ({ entityId, noteId }));
}

/** A campaign's aliases, read directly rather than via its entity ids. */
export async function listAliases(campaignId: ID): Promise<EntityAlias[]> {
  return db.entityAliases.where("campaignId").equals(campaignId).toArray();
}

/** A campaign's entity categories, in display order, straight from the index. */
export async function listEntityTypes(campaignId: ID): Promise<EntityType[]> {
  return db.entityTypes
    .where("[campaignId+sortOrder]")
    .between([campaignId, TIME_LOW], [campaignId, TIME_HIGH])
    .toArray();
}

/* ------------------------------------------------------------ suppressions */

/**
 * Marks one occurrence as "not this entity" (PRD §32).
 *
 * Scoped to a single occurrence in a single note. The entity keeps matching
 * everywhere else, including elsewhere in the same note — a correction is a
 * statement about one piece of text, not about the entity.
 */
export async function suppressMention({
  campaignId,
  noteId,
  entityId,
  occurrenceIndex,
}: SuppressMentionRequest): Promise<void> {
  const existing = await db.mentionSuppressions
    .where("[noteId+entityId+occurrenceIndex]")
    .equals([noteId, entityId, occurrenceIndex])
    .first();
  if (existing) return;

  await db.mentionSuppressions.add({
    id: newId(),
    campaignId,
    noteId,
    entityId,
    occurrenceIndex,
  });

  await db.entityMentions
    .where("[noteId+entityId]")
    .equals([noteId, entityId])
    .filter((m) => m.occurrence === occurrenceIndex)
    .delete();
}

export async function unsuppressMention({
  noteId,
  entityId,
  occurrenceIndex,
}: UnsuppressMentionRequest): Promise<void> {
  await db.mentionSuppressions
    .where("[noteId+entityId+occurrenceIndex]")
    .equals([noteId, entityId, occurrenceIndex])
    .delete();
}

/** Suppression keys for one note, ready to hand to `filterSuppressed`. */
export async function getSuppressionKeysForNote(
  noteId: ID,
): Promise<ReadonlySet<string>> {
  const rows = await db.mentionSuppressions.where("noteId").equals(noteId).toArray();
  return new Set(rows.map((r) => suppressionKey(r.entityId, r.occurrenceIndex)));
}

/* --------------------------------------------------------------- export */

/**
 * The folder path each folder id sits at, e.g. `Session Logs/Act One`.
 *
 * Built once per export rather than walked per note: a campaign with deep
 * folders would otherwise re-walk the same ancestors for every note in them.
 */
async function folderPaths(campaignId: ID): Promise<Map<ID, string>> {
  const folders = await db.folders.where("campaignId").equals(campaignId).toArray();
  const byId = new Map(folders.map((f) => [f.id, f]));
  const paths = new Map<ID, string>();

  for (const folder of folders) {
    const segments: string[] = [];
    let current: Folder | undefined = folder;
    const seen = new Set<ID>();

    // The guard is not paranoia: the folder tree tests exist because data
    // containing a cycle has to stay walkable rather than hang the app.
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      segments.unshift(safeFileName(current.name));
      current = current.parentFolderId ? byId.get(current.parentFolderId) : undefined;
    }

    paths.set(folder.id, segments.join("/"));
  }

  return paths;
}

/** One note as a Markdown file, wikilinked against the campaign's entities. */
export async function exportNote(noteId: ID): Promise<ExportedFile | null> {
  const note = await db.notes.get(noteId);
  if (!note) return null;

  const [recognizer, suppressed, paths] = await Promise.all([
    buildCampaignRecognizer(note.campaignId),
    getSuppressionKeysForNote(noteId),
    folderPaths(note.campaignId),
  ]);

  const folderPath = note.folderId ? paths.get(note.folderId) : undefined;
  const name = safeFileName(note.title || "Untitled note");

  return {
    path: `${name}.md`,
    content: noteToMarkdown(note, { recognizer, suppressed, folderPath }),
  };
}

/**
 * Every live note and entity in a campaign, as files.
 *
 * Notes keep their folder structure so the archive looks like the sidebar;
 * entities go in one directory, since they have no folder of their own. The
 * `folder` key is written into each note's front matter as well as being
 * implied by the path, so a re-import restores the tree even if someone has
 * moved the files around in between.
 *
 * Trashed notes are left out. An export is what the user believes their
 * campaign to be, and they have already said these are not part of it.
 */
export async function exportCampaign(campaignId: ID): Promise<ExportedFile[]> {
  const [notes, entities, types, aliases, recognizer, paths] = await Promise.all([
    listLiveNotes(campaignId),
    db.entities.where("campaignId").equals(campaignId).toArray(),
    db.entityTypes.where("campaignId").equals(campaignId).toArray(),
    db.entityAliases.where("campaignId").equals(campaignId).toArray(),
    buildCampaignRecognizer(campaignId),
    folderPaths(campaignId),
  ]);

  const typeName = new Map(types.map((t) => [t.id, t.name]));
  const aliasesByEntity = new Map<ID, typeof aliases>();
  for (const alias of aliases) {
    const list = aliasesByEntity.get(alias.entityId) ?? [];
    list.push(alias);
    aliasesByEntity.set(alias.entityId, list);
  }

  const taken = new Set<string>();
  const files: ExportedFile[] = [];

  for (const note of notes) {
    const folderPath = note.folderId ? paths.get(note.folderId) : undefined;
    const name = safeFileName(note.title || "Untitled note");
    const directory = folderPath ? `${folderPath}/` : "";
    const suppressed = await getSuppressionKeysForNote(note.id);

    files.push({
      path: uniquePath(taken, `${directory}${name}.md`),
      content: noteToMarkdown(note, { recognizer, suppressed, folderPath }),
    });
  }

  for (const entity of entities) {
    files.push({
      path: uniquePath(
        taken,
        `${ENTITY_DIRECTORY}/${safeFileName(entity.name)}.md`,
      ),
      content: entityToMarkdown(
        entity,
        typeName.get(entity.entityTypeId) ?? "Concepts",
        aliasesByEntity.get(entity.id) ?? [],
      ),
    });
  }

  return files;
}

/* ----------------------------------------------------------- type hints */

/**
 * Teaches this campaign that a noun means a category.
 *
 * Called after an entity is created from a sentence that classified it, with
 * whatever category the user actually chose — so overriding a wrong guess
 * teaches exactly as strongly as accepting a right one. That is the whole
 * learning rule; there is no model and nothing statistical about it.
 *
 * Re-teaching the same pairing increments a count rather than adding a row.
 * Teaching a *different* category for a noun already known resets the count to
 * one: the user has changed their mind, and the new answer should win
 * immediately rather than after out-voting the old one.
 */
export async function recordTypeHint({
  campaignId,
  noun,
  entityTypeId,
}: RecordTypeHintRequest): Promise<void> {
  const key = noun.trim().toLowerCase();
  if (!key) return;

  await db.transaction("rw", db.entityTypeHints, async () => {
    const existing = await db.entityTypeHints
      .where("[campaignId+noun]")
      .equals([campaignId, key])
      .first();

    if (!existing) {
      await db.entityTypeHints.add({
        id: newId(),
        campaignId,
        noun: key,
        entityTypeId,
        count: 1,
        updatedAt: Date.now(),
      });
      return;
    }

    await db.entityTypeHints.update(existing.id, {
      entityTypeId,
      count: existing.entityTypeId === entityTypeId ? existing.count + 1 : 1,
      updatedAt: Date.now(),
    });
  });
}

/** Everything this campaign has been taught, for inspection and tests. */
export async function listTypeHints(campaignId: ID): Promise<EntityTypeHint[]> {
  const hints = await db.entityTypeHints
    .where("campaignId")
    .equals(campaignId)
    .toArray();
  return hints.sort((a, b) => a.noun.localeCompare(b.noun));
}

/** Forgets one noun, so a bad lesson can be undone. */
export async function forgetTypeHint(hintId: ID): Promise<void> {
  await db.entityTypeHints.delete(hintId);
}

/**
 * What category to propose for `name`, given the sentence around it.
 *
 * Two sources, and the campaign's own vocabulary wins. A GM who has filed three
 * sanctums as Locations means something more specific by "sanctum" than a word
 * list shipped with the app ever could, and an invented world's nouns are
 * exactly what the built-in list cannot contain.
 *
 * The resolved category is re-checked against the campaign's live sections on
 * every read rather than cleaned up when a section is deleted. A hint pointing
 * at a section that no longer exists is then inert instead of proposing
 * something that cannot be selected.
 */
export async function suggestEntityType(
  campaignId: ID,
  name: string,
  context: string,
): Promise<EntityTypeSuggestion | null> {
  const found = extractClassifier(name, context);
  if (!found) return null;

  const types = await db.entityTypes
    .where("campaignId")
    .equals(campaignId)
    .toArray();
  const usable = new Map(types.filter((t) => !t.hidden).map((t) => [t.id, t]));

  const learned = await db.entityTypeHints
    .where("[campaignId+noun]")
    .equals([campaignId, found.noun])
    .first();

  const base = { noun: found.noun, learnable: found.learnable };

  if (learned && usable.has(learned.entityTypeId)) {
    return { ...base, entityTypeId: learned.entityTypeId, source: "learned" };
  }

  const builtin = found.themeKey
    ? types.find((t) => t.themeKey === found.themeKey && !t.hidden)
    : undefined;

  if (builtin) {
    return { ...base, entityTypeId: builtin.id, source: "builtin" };
  }

  /**
   * A noun with no category behind it.
   *
   * Returned rather than swallowed, because this is exactly the sentence the
   * caller must learn from — "Ashgate is a sanctum" resolves to nothing the
   * first time and to a Location every time after.
   */
  return { ...base, entityTypeId: null, source: "unknown" };
}

/* ------------------------------------------------------------ collections */

export async function createCollection(
  campaignId: ID,
  name: string,
  colorKey = "concept",
): Promise<Collection> {
  const now = Date.now();
  const collection: Collection = {
    id: newId(),
    campaignId,
    name: name.trim() || "New collection",
    description: "",
    colorKey,
    createdAt: now,
    updatedAt: now,
  };
  await db.collections.add(collection);
  return collection;
}

/**
 * Updates a collection's own fields.
 *
 * Membership is keyed on the collection's id, so nothing here — including a
 * recolour — can change what is in it.
 */
export async function updateCollection(
  collectionId: ID,
  changes: Partial<Pick<Collection, "name" | "description" | "colorKey">>,
): Promise<void> {
  const next = { ...changes, updatedAt: Date.now() };
  if (typeof next.name === "string") next.name = next.name.trim();
  await db.collections.update(collectionId, next);
}

/**
 * Deletes a collection and its memberships, never its contents.
 *
 * A collection is a statement about notes and entities, not a container that
 * owns them. Deleting "Red Queen Investigation" must not delete Marrow.
 */
export async function deleteCollection(collectionId: ID): Promise<void> {
  await db.transaction("rw", [db.collections, db.collectionMembers], async () => {
    await db.collectionMembers.where("collectionId").equals(collectionId).delete();
    await db.collections.delete(collectionId);
  });
}

export async function listCollections(campaignId: ID): Promise<Collection[]> {
  const collections = await db.collections
    .where("campaignId")
    .equals(campaignId)
    .toArray();
  return collections.sort((a, b) => a.name.localeCompare(b.name));
}

export async function getCollection(collectionId: ID): Promise<Collection | undefined> {
  return db.collections.get(collectionId);
}

/** Adds a note or entity. Membership is idempotent and unordered. */
export async function addToCollection({
  collectionId,
  memberType,
  memberId,
}: CollectionMemberRequest): Promise<void> {
  const existing = await db.collectionMembers
    .where("[collectionId+memberType+memberId]")
    .equals([collectionId, memberType, memberId])
    .first();
  if (existing) return;

  await db.collectionMembers.add({
    id: newId(),
    collectionId,
    memberType,
    memberId,
    addedAt: Date.now(),
  });
}

export async function removeFromCollection({
  collectionId,
  memberType,
  memberId,
}: CollectionMemberRequest): Promise<void> {
  await db.collectionMembers
    .where("[collectionId+memberType+memberId]")
    .equals([collectionId, memberType, memberId])
    .delete();
}

/**
 * What is in a collection.
 *
 * Trashed notes are filtered out: a deleted note should not keep appearing in
 * a collection, but its membership is left in place so restoring it puts the
 * note back where it was.
 */
export async function getCollectionContents(
  collectionId: ID,
): Promise<CollectionContents> {
  const members = await db.collectionMembers
    .where("collectionId")
    .equals(collectionId)
    .toArray();

  const noteIds = members.filter((m) => m.memberType === "note").map((m) => m.memberId);
  const entityIds = members
    .filter((m) => m.memberType === "entity")
    .map((m) => m.memberId);

  const [notes, entities] = await Promise.all([
    db.notes.bulkGet(noteIds),
    db.entities.bulkGet(entityIds),
  ]);

  return {
    notes: notes
      .filter((n): n is Note => Boolean(n) && n!.deletedAt === NOT_DELETED)
      .sort((a, b) => b.updatedAt - a.updatedAt),
    entities: entities
      .filter((e): e is Entity => Boolean(e))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/**
 * Every collection in a campaign with a count of what it holds.
 *
 * Counts agree with `getCollectionContents`, which means trashed notes and
 * members whose target has been deleted are both excluded — a collection
 * claiming four notes and then showing three reads as a bug.
 *
 * One pass over the campaign's memberships rather than one query per
 * collection, and it never loads a note body to display a number.
 */
export async function listCollectionSummaries(
  campaignId: ID,
): Promise<CollectionSummary[]> {
  const collections = await listCollections(campaignId);
  if (collections.length === 0) return [];

  const ids = new Set(collections.map((c) => c.id));
  const members = await db.collectionMembers
    .where("collectionId")
    .anyOf([...ids])
    .toArray();

  const noteIds = [
    ...new Set(members.filter((m) => m.memberType === "note").map((m) => m.memberId)),
  ];
  const entityIds = [
    ...new Set(members.filter((m) => m.memberType === "entity").map((m) => m.memberId)),
  ];

  const [notes, entities] = await Promise.all([
    db.notes.bulkGet(noteIds),
    db.entities.bulkGet(entityIds),
  ]);

  const liveNotes = new Set(
    notes.filter((n) => n && n.deletedAt === NOT_DELETED).map((n) => n!.id),
  );
  const liveEntities = new Set(entities.filter(Boolean).map((e) => e!.id));

  const counts = new Map<ID, { notes: number; entities: number }>();
  for (const collection of collections) {
    counts.set(collection.id, { notes: 0, entities: 0 });
  }
  for (const member of members) {
    const bucket = counts.get(member.collectionId);
    if (!bucket) continue;
    if (member.memberType === "note") {
      if (liveNotes.has(member.memberId)) bucket.notes++;
    } else if (liveEntities.has(member.memberId)) {
      bucket.entities++;
    }
  }

  return collections.map((c) => ({
    collectionId: c.id,
    name: c.name,
    description: c.description,
    colorKey: c.colorKey,
    noteCount: counts.get(c.id)!.notes,
    entityCount: counts.get(c.id)!.entities,
  }));
}

/** The collections a note or entity belongs to. */
export async function getCollectionsForMember(
  memberType: CollectionMemberType,
  memberId: ID,
): Promise<Collection[]> {
  const members = await db.collectionMembers
    .where("[memberType+memberId]")
    .equals([memberType, memberId])
    .toArray();

  const collections = await db.collections.bulkGet(
    members.map((m) => m.collectionId),
  );
  return collections
    .filter((c): c is Collection => Boolean(c))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/* ---------------------------------------------------------- relationships */

export async function createRelationship({
  campaignId,
  sourceEntityId,
  targetEntityId,
  relationshipType,
  description = "",
}: CreateRelationshipRequest): Promise<Relationship | null> {
  if (sourceEntityId === targetEntityId) return null;

  const relationship: Relationship = {
    id: newId(),
    campaignId,
    sourceEntityId,
    targetEntityId,
    relationshipType: relationshipType.trim() || "related to",
    description,
    createdAt: Date.now(),
  };

  await db.relationships.add(relationship);
  return relationship;
}

/**
 * Removes a relationship, handing back what was removed.
 *
 * The record comes back so the caller can offer to put it right again. The map
 * deletes on a single keypress, and without a way back that is a sharp edge on
 * canon the GM wrote by hand.
 */
/**
 * Remembers where the GM put one node.
 *
 * Written on drag stop rather than on every frame of the drag: the position
 * that matters is where they let go, and a write per frame would be hundreds
 * of them for one gesture.
 */
export async function saveGraphPosition({
  campaignId,
  entityId,
  x,
  y,
}: {
  campaignId: ID;
  entityId: ID;
  x: number;
  y: number;
}): Promise<void> {
  await db.graphPositions.put({
    id: entityId,
    campaignId,
    x,
    y,
    updatedAt: Date.now(),
  });
}

/**
 * Forgets every hand-placed position on one campaign's map.
 *
 * The way back from an arrangement the GM no longer wants. Without it, saving
 * positions would be a one-way door: once a node has been dragged it would sit
 * where it was left for good, even as the campaign grows around it.
 */
export async function clearGraphPositions(
  campaignId: ID,
): Promise<GraphNodePosition[]> {
  const held = await db.graphPositions
    .where("campaignId")
    .equals(campaignId)
    .toArray();
  await db.graphPositions.bulkDelete(held.map((p) => p.id));
  return held;
}

/** Puts a cleared arrangement back, exactly as it was. */
export async function restoreGraphPositions(
  positions: GraphNodePosition[],
): Promise<void> {
  await db.graphPositions.bulkPut(positions);
}

export async function deleteRelationship(id: ID): Promise<Relationship | null> {
  const existing = (await db.relationships.get(id)) ?? null;
  await db.relationships.delete(id);
  return existing;
}

/**
 * Puts a deleted relationship back exactly as it was, id included.
 *
 * Re-creating it would mint a new id, which is the wrong answer for undo:
 * anything still holding the old one — a selection, a pending edit — would be
 * pointing at a record that no longer exists.
 */
export async function restoreRelationship(
  relationship: Relationship,
): Promise<void> {
  await db.relationships.put(relationship);
}

/** Changes a relationship's label, or which entities it joins. */
export async function updateRelationship(
  id: ID,
  patch: Partial<
    Pick<
      Relationship,
      "relationshipType" | "description" | "sourceEntityId" | "targetEntityId"
    >
  >,
): Promise<void> {
  const next = { ...patch };
  if (typeof next.relationshipType === "string") {
    // Same fallback createRelationship applies, so an emptied label does not
    // leave a nameless edge behind.
    next.relationshipType = next.relationshipType.trim() || "related to";
  }
  /*
   * Checked against the merged record, not the patch. Re-pointing one end of a
   * line sends only that end, so comparing the patch to itself would miss the
   * case that matters: dragging an end onto the entity already at the other
   * end, which is the one relationship createRelationship refuses outright.
   */
  if (next.sourceEntityId || next.targetEntityId) {
    const current = await db.relationships.get(id);
    if (!current) return;
    const sourceEntityId = next.sourceEntityId ?? current.sourceEntityId;
    const targetEntityId = next.targetEntityId ?? current.targetEntityId;
    if (sourceEntityId === targetEntityId) return;
  }

  await db.relationships.update(id, next);
}

/* ------------------------------------------------------------------ tasks */

/**
 * Rewrites the tasks extracted from one note.
 *
 * Completion state is keyed on the task text so that ticking a box, then
 * editing an unrelated line, does not silently un-tick it. Tasks whose text is
 * edited are treated as new, which is the honest reading — the note no longer
 * contains the thing that was completed.
 */
export async function syncTasksForNote(
  noteId: ID,
  campaignId: ID,
  taskTexts: { text: string; completed: boolean }[],
): Promise<void> {
  await db.transaction("rw", db.tasks, async () => {
    const existing = await db.tasks.where("noteId").equals(noteId).toArray();
    const previousDates = new Map(existing.map((t) => [t.text, t.dueDate]));

    await db.tasks.where("noteId").equals(noteId).delete();

    const rows: Task[] = taskTexts.map((task) => ({
      id: newId(),
      campaignId,
      noteId,
      text: task.text,
      completed: task.completed,
      dueDate: previousDates.get(task.text) ?? null,
      createdAt: Date.now(),
    }));

    if (rows.length > 0) await db.tasks.bulkAdd(rows);
  });
}

/* ---------------------------------------------------------- entity types */

export async function createEntityType({
  campaignId,
  name,
  icon,
  themeKey,
}: CreateEntityTypeRequest): Promise<EntityType> {
  const count = await db.entityTypes.where("campaignId").equals(campaignId).count();
  const type: EntityType = {
    id: newId(),
    campaignId,
    name: name.trim(),
    icon,
    themeKey,
    isBuiltIn: false,
    sortOrder: count,
    hidden: false,
  };

  await db.entityTypes.add(type);
  return type;
}

export async function updateEntityType(
  entityTypeId: ID,
  changes: Partial<Pick<EntityType, "name" | "icon" | "themeKey" | "hidden">>,
): Promise<void> {
  const next = { ...changes };
  if (typeof next.name === "string") next.name = next.name.trim();
  await db.entityTypes.update(entityTypeId, next);
}

/**
 * Rewrites the display order of a campaign's sections.
 *
 * Takes the full ordered list rather than a move instruction, because that is
 * what a drag-and-drop reorder actually produces and it leaves no room for the
 * stored order to drift from what the user sees.
 */
export async function reorderEntityTypes(orderedIds: ID[]): Promise<void> {
  await db.transaction("rw", db.entityTypes, async () => {
    await Promise.all(
      orderedIds.map((id, index) => db.entityTypes.update(id, { sortOrder: index })),
    );
  });
}

/**
 * Deletes a section, but only when nothing depends on it.
 *
 * Every entity carries a type, so removing a category that is still in use
 * would leave entities pointing at nothing. Refusing and telling the user how
 * many entities are in the way is more useful than either cascading the delete
 * or silently reassigning them — hiding is right there as the reversible
 * alternative.
 *
 * Returns a `Result` because refusal is an ordinary outcome the UI explains,
 * not a bug. A server maps `conflict` to 409.
 */
export async function deleteEntityType(entityTypeId: ID): Promise<Result> {
  const entityCount = await db.entities
    .where("entityTypeId")
    .equals(entityTypeId)
    .count();

  if (entityCount > 0) {
    return fail(
      "conflict",
      `${entityCount} ${entityCount === 1 ? "entity is" : "entities are"} still in this section. Move them, or hide the section instead.`,
      { entityCount },
    );
  }

  await db.entityTypes.delete(entityTypeId);
  return ok(undefined);
}

/** How many entities sit in each section, for the Canon's cards. */
export async function getEntityCountsByType(
  campaignId: ID,
): Promise<EntityTypeCount[]> {
  const entities = await db.entities.where("campaignId").equals(campaignId).toArray();
  const counts = new Map<ID, number>();
  for (const entity of entities) {
    counts.set(entity.entityTypeId, (counts.get(entity.entityTypeId) ?? 0) + 1);
  }
  return [...counts].map(([entityTypeId, entityCount]) => ({
    entityTypeId,
    entityCount,
  }));
}
