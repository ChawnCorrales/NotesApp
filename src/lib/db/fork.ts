/**
 * Starting a campaign from one that already exists.
 *
 * A campaign ends but the group stays together: same table, same world, new
 * story. Without this the GM either starts from nothing and retypes a world
 * they already built, or keeps playing in a campaign whose notes are a finished
 * story — neither of which is what happened at the table.
 *
 * A fork copies rather than shares. The alternative — entities belonging to a
 * "world" that several campaigns read — makes every correction in the sequel
 * rewrite the campaign that produced it, and leaves recognition ambiguous about
 * which vocabulary a note is being matched against. A finished campaign should
 * read as the archive it is, so the sequel diverges: the keep burns down, the
 * duke dies, the faction renames itself, and last year's notes still say what
 * they said.
 *
 * What gets carried is the GM's choice, because the useful answer differs by
 * table. A sequel in the same city wants the whole cast; a new arc after a
 * time skip wants the world without three hundred session notes burying the
 * eight entities that still matter.
 */

import { NOT_DELETED } from "./types";
import type {
  Campaign,
  Collection,
  CollectionMember,
  Entity,
  EntityAlias,
  EntityMention,
  EntityType,
  EntityTypeHint,
  Folder,
  GraphNodePosition,
  ID,
  MentionSuppression,
  Note,
  NoteTag,
  Relationship,
  Tag,
  Task,
} from "./types";
import { db, newId } from "./db";

/**
 * What to carry into the new campaign.
 *
 * The categories — the canon's sections — always come, and are not offered as a
 * choice. A campaign without them has nothing to file anything under, so its
 * canon opens empty and the create-entity dialog has no choices in it. Carrying
 * the source's own categories rather than seeding the defaults is also the
 * point of a fork: a GM who renamed "Factions" to "Houses" and hid "Items" is
 * describing their world, not configuring an app.
 */
export interface ForkSelection {
  /** The people, places and things, with their aliases, links and map positions. */
  entities: boolean;
  /** Session notes, with their folders and tags. */
  notes: boolean;
  /** Curated lists, keeping only the members that came with them. */
  collections: boolean;
  /** What the app has learned about classifying names. */
  learned: boolean;
}

export const FORK_EVERYTHING: ForkSelection = {
  entities: true,
  notes: true,
  collections: true,
  learned: true,
};

/** The world without the finished story — the common case for a sequel. */
export const FORK_THE_WORLD: ForkSelection = {
  entities: true,
  notes: false,
  collections: true,
  learned: true,
};

/** Old id to new id, for rewriting references as rows are copied. */
type IdMap = Map<ID, ID>;

function remap(map: IdMap, id: ID): ID {
  return map.get(id) ?? id;
}

/**
 * Copies a campaign into a new one, carrying what the selection asks for.
 *
 * Everything happens in one transaction. A half-copied campaign is worse than
 * no copy: entities whose categories never arrived, notes whose mentions point
 * at nothing, a campaign the switcher offers that cannot be opened.
 */
export async function forkCampaign(
  sourceId: ID,
  name: string,
  selection: ForkSelection,
): Promise<Campaign> {
  const trimmed = name.trim() || "Untitled Campaign";

  return db.transaction(
    "rw",
    [
      db.campaigns,
      db.entityTypes,
      db.entities,
      db.entityAliases,
      db.relationships,
      db.graphPositions,
      db.notes,
      db.folders,
      db.tags,
      db.noteTags,
      db.tasks,
      db.entityMentions,
      db.mentionSuppressions,
      db.collections,
      db.collectionMembers,
      db.entityTypeHints,
    ],
    async () => {
      const source = await db.campaigns.get(sourceId);
      if (!source) {
        throw new Error(`No campaign ${sourceId} to fork`);
      }

      const now = Date.now();
      const campaign: Campaign = {
        id: newId(),
        name: trimmed,
        // The description belongs to the campaign that was played, not to this
        // one, which has not happened yet.
        description: "",
        themeId: source.themeId,
        createdAt: now,
        updatedAt: now,
      };
      await db.campaigns.add(campaign);

      // ---------------------------------------------------- categories
      const sourceTypes = await db.entityTypes
        .where("campaignId")
        .equals(sourceId)
        .toArray();
      const typeIds: IdMap = new Map(sourceTypes.map((type) => [type.id, newId()]));
      const types: EntityType[] = sourceTypes.map((type) => ({
        ...type,
        id: remap(typeIds, type.id),
        campaignId: campaign.id,
      }));
      if (types.length > 0) await db.entityTypes.bulkAdd(types);

      // ------------------------------------------------------- entities
      const entityIds: IdMap = new Map();
      if (selection.entities) {
        const sourceEntities = await db.entities
          .where("campaignId")
          .equals(sourceId)
          .toArray();
        for (const entity of sourceEntities) entityIds.set(entity.id, newId());

        const entities: Entity[] = sourceEntities.map((entity) => ({
          ...entity,
          id: remap(entityIds, entity.id),
          campaignId: campaign.id,
          entityTypeId: remap(typeIds, entity.entityTypeId),
          createdAt: now,
          updatedAt: now,
        }));
        if (entities.length > 0) await db.entities.bulkAdd(entities);

        const sourceAliases = await db.entityAliases
          .where("campaignId")
          .equals(sourceId)
          .toArray();
        const aliases: EntityAlias[] = sourceAliases
          .filter((alias) => entityIds.has(alias.entityId))
          .map((alias) => ({
            ...alias,
            id: newId(),
            entityId: remap(entityIds, alias.entityId),
            campaignId: campaign.id,
          }));
        if (aliases.length > 0) await db.entityAliases.bulkAdd(aliases);

        const sourceLinks = await db.relationships
          .where("campaignId")
          .equals(sourceId)
          .toArray();
        const links: Relationship[] = sourceLinks
          // Both ends have to have come, or the map grows an edge to nothing.
          .filter(
            (link) =>
              entityIds.has(link.sourceEntityId) && entityIds.has(link.targetEntityId),
          )
          .map((link) => ({
            ...link,
            id: newId(),
            campaignId: campaign.id,
            sourceEntityId: remap(entityIds, link.sourceEntityId),
            targetEntityId: remap(entityIds, link.targetEntityId),
          }));
        if (links.length > 0) await db.relationships.bulkAdd(links);

        // A position's id is the entity it positions, so these are keyed by the
        // new entity rather than given ids of their own.
        const sourcePositions = await db.graphPositions
          .where("campaignId")
          .equals(sourceId)
          .toArray();
        const positions: GraphNodePosition[] = sourcePositions
          .filter((position) => entityIds.has(position.id))
          .map((position) => ({
            ...position,
            id: remap(entityIds, position.id),
            campaignId: campaign.id,
          }));
        if (positions.length > 0) await db.graphPositions.bulkAdd(positions);
      }

      // ---------------------------------------------------------- notes
      const noteIds: IdMap = new Map();
      if (selection.notes) {
        // Folder ids are mapped before anything is written, because a folder's
        // parent may be copied after it.
        const sourceFolders = await db.folders
          .where("campaignId")
          .equals(sourceId)
          .toArray();
        const folderIds: IdMap = new Map(
          sourceFolders.map((folder) => [folder.id, newId()]),
        );
        const folders: Folder[] = sourceFolders.map((folder) => ({
          ...folder,
          id: remap(folderIds, folder.id),
          campaignId: campaign.id,
          parentFolderId:
            folder.parentFolderId === null
              ? null
              : remap(folderIds, folder.parentFolderId),
        }));
        if (folders.length > 0) await db.folders.bulkAdd(folders);

        // The trash does not come. A fork is for carrying a world forward, and
        // what the GM already threw away is not part of it.
        const sourceNotes = (
          await db.notes.where("campaignId").equals(sourceId).toArray()
        ).filter((note) => note.deletedAt === NOT_DELETED);
        for (const note of sourceNotes) noteIds.set(note.id, newId());

        const notes: Note[] = sourceNotes.map((note) => ({
          ...note,
          id: remap(noteIds, note.id),
          campaignId: campaign.id,
          folderId: note.folderId === null ? null : remap(folderIds, note.folderId),
        }));
        if (notes.length > 0) await db.notes.bulkAdd(notes);

        const sourceTags = await db.tags.where("campaignId").equals(sourceId).toArray();
        const tagIds: IdMap = new Map(sourceTags.map((tag) => [tag.id, newId()]));
        const tags: Tag[] = sourceTags.map((tag) => ({
          ...tag,
          id: remap(tagIds, tag.id),
          campaignId: campaign.id,
        }));
        if (tags.length > 0) await db.tags.bulkAdd(tags);

        const sourceNoteTags = await db.noteTags.toArray();
        const noteTags: NoteTag[] = sourceNoteTags
          .filter((link) => noteIds.has(link.noteId) && tagIds.has(link.tagId))
          .map((link) => ({
            ...link,
            id: newId(),
            noteId: remap(noteIds, link.noteId),
            tagId: remap(tagIds, link.tagId),
          }));
        if (noteTags.length > 0) await db.noteTags.bulkAdd(noteTags);

        const sourceTasks = await db.tasks
          .where("campaignId")
          .equals(sourceId)
          .toArray();
        const tasks: Task[] = sourceTasks
          // A task against a note that did not come would point at nothing;
          // one with no note at all is the campaign's own and still applies.
          .filter((task) => task.noteId === null || noteIds.has(task.noteId))
          .map((task) => ({
            ...task,
            id: newId(),
            campaignId: campaign.id,
            noteId: task.noteId === null ? null : remap(noteIds, task.noteId),
          }));
        if (tasks.length > 0) await db.tasks.bulkAdd(tasks);
      }

      // ------------------------------------------- mentions and silences
      // Both sides have to have come: a mention joins a note to an entity, and
      // is meaningless without either.
      if (selection.entities && selection.notes) {
        const sourceMentions = await db.entityMentions
          .where("campaignId")
          .equals(sourceId)
          .toArray();
        const mentions: EntityMention[] = sourceMentions
          .filter(
            (mention) => entityIds.has(mention.entityId) && noteIds.has(mention.noteId),
          )
          .map((mention) => ({
            ...mention,
            id: newId(),
            campaignId: campaign.id,
            entityId: remap(entityIds, mention.entityId),
            noteId: remap(noteIds, mention.noteId),
          }));
        if (mentions.length > 0) await db.entityMentions.bulkAdd(mentions);

        // Carried deliberately: a name the GM told the app to stop linking in
        // one paragraph should stay unlinked in the copy, or the fork undoes
        // every correction they made.
        const sourceSilences = await db.mentionSuppressions
          .where("campaignId")
          .equals(sourceId)
          .toArray();
        const silences: MentionSuppression[] = sourceSilences
          .filter(
            (silence) => entityIds.has(silence.entityId) && noteIds.has(silence.noteId),
          )
          .map((silence) => ({
            ...silence,
            id: newId(),
            campaignId: campaign.id,
            entityId: remap(entityIds, silence.entityId),
            noteId: remap(noteIds, silence.noteId),
          }));
        if (silences.length > 0) await db.mentionSuppressions.bulkAdd(silences);
      }

      // ---------------------------------------------------- collections
      if (selection.collections) {
        const sourceCollections = await db.collections
          .where("campaignId")
          .equals(sourceId)
          .toArray();
        const collectionIds: IdMap = new Map(
          sourceCollections.map((collection) => [collection.id, newId()]),
        );
        const collections: Collection[] = sourceCollections.map((collection) => ({
          ...collection,
          id: remap(collectionIds, collection.id),
          campaignId: campaign.id,
        }));
        if (collections.length > 0) await db.collections.bulkAdd(collections);

        // A collection can hold entities or notes, and the GM may have carried
        // one and not the other. The list comes either way; what did not come
        // is simply not in it, which is honest — an empty collection says the
        // GM curated something, and keeping it is cheaper than explaining why
        // it vanished.
        const sourceMembers = await db.collectionMembers.toArray();
        const members: CollectionMember[] = sourceMembers
          .filter((member) => {
            if (!collectionIds.has(member.collectionId)) return false;
            if (member.memberType === "entity") return entityIds.has(member.memberId);
            if (member.memberType === "note") return noteIds.has(member.memberId);
            return false;
          })
          .map((member) => ({
            ...member,
            id: newId(),
            collectionId: remap(collectionIds, member.collectionId),
            memberId:
              member.memberType === "entity"
                ? remap(entityIds, member.memberId)
                : remap(noteIds, member.memberId),
          }));
        if (members.length > 0) await db.collectionMembers.bulkAdd(members);
      }

      // -------------------------------------------- what it has learned
      if (selection.learned) {
        const sourceHints = await db.entityTypeHints
          .where("campaignId")
          .equals(sourceId)
          .toArray();
        const hints: EntityTypeHint[] = sourceHints
          .filter((hint) => typeIds.has(hint.entityTypeId))
          .map((hint) => ({
            ...hint,
            id: newId(),
            campaignId: campaign.id,
            entityTypeId: remap(typeIds, hint.entityTypeId),
          }));
        if (hints.length > 0) await db.entityTypeHints.bulkAdd(hints);
      }

      return campaign;
    },
  );
}
