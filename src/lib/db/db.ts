/**
 * Local-first persistence.
 *
 * Everything the app knows lives in IndexedDB, and every read the UI performs
 * goes through here. There is no server in this build — but the shape of this
 * module is the reason there can be one later: the UI never talks to storage
 * directly, so a sync engine can be inserted underneath without the components
 * noticing (PRD §33, §36).
 */

import Dexie, { type Table } from "dexie";
import { NOT_DELETED } from "./types";
import type {
  ID,
  Campaign,
  Collection,
  CollectionMember,
  Entity,
  EntityAlias,
  EntityMention,
  EntityType,
  EntityTypeHint,
  GraphNodePosition,
  Favorite,
  Folder,
  MentionSuppression,
  Note,
  NoteTag,
  Relationship,
  Tag,
  Task,
  VisitRecord,
} from "./types";

export class NotesAppDatabase extends Dexie {
  campaigns!: Table<Campaign, string>;
  notes!: Table<Note, string>;
  folders!: Table<Folder, string>;
  tags!: Table<Tag, string>;
  noteTags!: Table<NoteTag, string>;
  entityTypes!: Table<EntityType, string>;
  entities!: Table<Entity, string>;
  entityAliases!: Table<EntityAlias, string>;
  entityMentions!: Table<EntityMention, string>;
  relationships!: Table<Relationship, string>;
  tasks!: Table<Task, string>;
  favorites!: Table<Favorite, string>;
  visits!: Table<VisitRecord, string>;
  mentionSuppressions!: Table<MentionSuppression, string>;
  collections!: Table<Collection, string>;
  collectionMembers!: Table<CollectionMember, string>;
  entityTypeHints!: Table<EntityTypeHint, string>;
  graphPositions!: Table<GraphNodePosition, string>;

  /**
   * `name` is a parameter so migration tests can stand up a database under the
   * historical schema and then open it through this class, exercising the real
   * upgrade path rather than a reimplementation of it.
   */
  constructor(name = "notesapp") {
    super(name);

    this.version(1).stores({
      campaigns: "id, name, updatedAt",
      notes: "id, campaignId, folderId, updatedAt, title, [campaignId+updatedAt]",
      folders: "id, campaignId, parentFolderId",
      tags: "id, campaignId, name",
      noteTags: "id, noteId, tagId, [noteId+tagId]",
      entityTypes: "id, campaignId, sortOrder",
      entities: "id, campaignId, entityTypeId, name",
      entityAliases: "id, entityId, alias",
      // Mentions are queried three ways: by note (repaint/backlinks), by entity
      // (the mentions list), and by both (rebuilding one note's mentions).
      entityMentions: "id, entityId, noteId, campaignId, [noteId+entityId]",
      relationships: "id, campaignId, sourceEntityId, targetEntityId",
      tasks: "id, campaignId, noteId, completed",
      favorites: "id, noteId",
      visits: "id, campaignId, noteId, visitedAt",
    });

    this.version(2).stores({
      mentionSuppressions:
        "id, campaignId, noteId, entityId, [noteId+entityId+occurrenceIndex]",
      entityGroups: "id, campaignId, name",
      entityGroupMembers: "id, groupId, entityId, [groupId+entityId]",
    });

    // Adding a plain field needs no index change, but existing rows would read
    // back `undefined`. Backfilling here keeps every consumer from having to
    // treat "missing" and "false" as the same thing.
    this.version(3)
      .stores({})
      .upgrade(async (tx) => {
        await tx
          .table<EntityType>("entityTypes")
          .toCollection()
          .modify((type) => {
            type.hidden = false;
          });
      });

    this.version(4)
      .stores({})
      .upgrade(async (tx) => {
        await tx
          .table<Note>("notes")
          .toCollection()
          .modify((note) => {
            note.deletedAt = NOT_DELETED;
          });
      });

    /**
     * Indexes for the queries the UI actually runs.
     *
     * The additions all exist to remove a full table read from a path the user
     * hits constantly:
     *
     *  notes[campaignId+deletedAt+updatedAt]  Recent, and every "live notes"
     *      list. Previously each of these read every note in the campaign and
     *      filtered in memory, because `deletedAt` was null for live notes and
     *      IndexedDB will not index null.
     *  notes[folderId+deletedAt]  Listing or emptying one folder.
     *  entityMentions[campaignId+entityId+noteId] and [entityId+noteId]
     *      Mention counts and backlinks are "how many distinct notes", which
     *      these answer from index keys alone — no row loads. This is the
     *      heaviest table by far at the PRD's 100,000-mention target.
     *  entityTypes[campaignId+sortOrder]  Canon section order, previously a
     *      load-then-sort-in-JS.
     *  entities[campaignId+entityTypeId]  Entities within one Canon section.
     *  entityAliases campaignId  Building the recogniser vocabulary was a
     *      two-step: fetch every entity id, then `anyOf` that list.
     *
     * `tasks.completed` is dropped: booleans are not valid IndexedDB keys, so
     * that index silently held nothing while still costing write work.
     */
    this.version(5)
      .stores({
        notes:
          "id, campaignId, folderId, updatedAt, title, [campaignId+updatedAt], [campaignId+deletedAt+updatedAt], [folderId+deletedAt]",
        entityTypes: "id, campaignId, sortOrder, [campaignId+sortOrder]",
        entities: "id, campaignId, entityTypeId, name, [campaignId+entityTypeId]",
        entityAliases: "id, entityId, alias, campaignId",
        entityMentions:
          "id, entityId, noteId, campaignId, [noteId+entityId], [entityId+noteId], [campaignId+entityId+noteId]",
        tasks: "id, campaignId, noteId",
      })
      .upgrade(async (tx) => {
        // Backfill the campaign an alias belongs to, from its entity.
        const entities = await tx.table<Entity>("entities").toArray();
        const campaignByEntity = new Map(entities.map((e) => [e.id, e.campaignId]));

        await tx
          .table<EntityAlias>("entityAliases")
          .toCollection()
          .modify((alias) => {
            alias.campaignId = campaignByEntity.get(alias.entityId) ?? "";
          });
      });

    /**
     * Repairs notes still holding `deletedAt: null`.
     *
     * Version 4 originally wrote null, and a database that already ran it keeps
     * that value — editing a past version's upgrade does not re-run it. Once
     * version 5 started indexing `deletedAt`, those notes fell out of every
     * index that includes it, because IndexedDB skips records with a null key.
     * The notes were intact and completely invisible, which is the worst shape
     * a bug like this can take.
     *
     * Written as a normalisation rather than a null check so it also catches
     * anything left `undefined` by an interrupted upgrade.
     */
    this.version(6)
      .stores({})
      .upgrade(async (tx) => {
        await tx
          .table<Note>("notes")
          .toCollection()
          .modify((note) => {
            if (typeof note.deletedAt !== "number") {
              note.deletedAt = NOT_DELETED;
            }
          });
      });

    /**
     * Entity groups become collections, which can also hold notes.
     *
     * The copy and the removal of the old tables are deliberately two versions.
     * Dexie applies a version's store changes *before* running its upgrade
     * function, so a store dropped in version 7 could not be read by version
     * 7's own upgrade — the groups would be gone before anything copied them.
     */
    this.version(7)
      .stores({
        collections: "id, campaignId, [campaignId+name]",
        collectionMembers:
          "id, collectionId, memberId, [collectionId+memberType+memberId], [memberType+memberId]",
      })
      .upgrade(async (tx) => {
        const groups = await tx.table("entityGroups").toArray();
        const members = await tx.table("entityGroupMembers").toArray();

        await tx.table<Collection>("collections").bulkAdd(
          groups.map((group) => ({
            id: group.id,
            campaignId: group.campaignId,
            name: group.name,
            description: "",
            colorKey: group.colorKey ?? "concept",
            createdAt: group.createdAt ?? 0,
            updatedAt: group.createdAt ?? 0,
          })),
        );

        // Ids are preserved so a membership that already existed keeps its
        // identity; only the shape changes.
        await tx.table<CollectionMember>("collectionMembers").bulkAdd(
          members.map((member) => ({
            id: member.id,
            collectionId: member.groupId,
            memberType: "entity" as const,
            memberId: member.entityId,
            addedAt: 0,
          })),
        );
      });

    /** Only now, once the data is safely copied, are the old tables removed. */
    this.version(8).stores({
      entityGroups: null,
      entityGroupMembers: null,
    });

    /**
     * Nouns a campaign has taught the app to classify.
     *
     * Purely additive: a new table, no change to any existing one, so nothing
     * already stored is read, rewritten or reindexed by this upgrade. That is
     * the cheapest kind of migration to get right, and the only kind worth
     * adding for a feature that is an optimisation on a guess.
     *
     * `[campaignId+noun]` is the lookup the create dialog performs, and it is
     * also the uniqueness the writer relies on to increment rather than
     * accumulate duplicate rows for the same word.
     */
    this.version(9).stores({
      entityTypeHints: "id, campaignId, [campaignId+noun]",
    });

    /*
     * Hand-placed nodes on the mind map.
     *
     * Keyed by entity id, because an entity has one place on the map and the
     * map is per campaign. `campaignId` is indexed so the whole arrangement
     * loads in one query when the map opens.
     */
    this.version(10).stores({
      graphPositions: "id, campaignId",
    });
  }
}

/**
 * Dexie is constructed at module scope, which is safe: it does not touch the
 * IndexedDB global until the first query opens the connection, and every module
 * that queries it is inside a `"use client"` boundary.
 */
export const db = new NotesAppDatabase();

export function newId(): string {
  return crypto.randomUUID();
}

/** Entity categories every new campaign starts with (PRD §7). */
const BUILT_IN_ENTITY_TYPES: ReadonlyArray<{
  name: string;
  icon: string;
  themeKey: string;
}> = [
  // Plural, because these read as Campaign Canon section headings first and
  // as a category picker second.
  { name: "Characters", icon: "☿", themeKey: "npc" },
  { name: "Player Characters", icon: "✦", themeKey: "pc" },
  { name: "Locations", icon: "⌂", themeKey: "location" },
  { name: "Factions", icon: "⚑", themeKey: "faction" },
  { name: "Items", icon: "◈", themeKey: "item" },
  { name: "Events", icon: "✧", themeKey: "event" },
  { name: "Quests", icon: "❖", themeKey: "quest" },
  { name: "Deities", icon: "☉", themeKey: "deity" },
  { name: "Creatures", icon: "☠", themeKey: "creature" },
  { name: "Organizations", icon: "⚿", themeKey: "organization" },
  { name: "Mysteries", icon: "⁇", themeKey: "mystery" },
  { name: "Concepts", icon: "◇", themeKey: "concept" },
];

/**
 * Chooses which campaign to open when more than one exists.
 *
 * There should only ever be one, but the provisioning race below shipped, so
 * databases in the wild contain a duplicate empty campaign alongside the real
 * one. Opening the most recently updated of the two is a coin flip, and losing
 * it shows the user an empty app while every note they have written is still on
 * disk — the worst failure this app can have short of actually deleting
 * something.
 *
 * So content wins over recency: the campaign holding notes and entities is the
 * one the user means. Recency only breaks ties, which is what decides a genuinely
 * fresh install. Nothing is deleted here — the stray campaign is left alone
 * rather than cleaned up automatically, because guessing wrong about which one
 * is disposable is not a mistake worth risking silently.
 */
async function pickCampaign(campaigns: Campaign[]): Promise<Campaign> {
  if (campaigns.length === 1) return campaigns[0];

  // Ascending by updatedAt, so a later campaign wins an equal-content tie.
  const ordered = [...campaigns].sort((a, b) => a.updatedAt - b.updatedAt);

  let best = ordered[0];
  let bestCount = -1;
  for (const campaign of ordered) {
    const [notes, entities] = await Promise.all([
      db.notes.where("campaignId").equals(campaign.id).count(),
      db.entities.where("campaignId").equals(campaign.id).count(),
    ]);
    const count = notes + entities;
    if (count >= bestCount) {
      best = campaign;
      bestCount = count;
    }
  }
  return best;
}

/** The built-in categories every campaign starts with. */
async function seedEntityTypes(campaignId: ID): Promise<void> {
  await db.entityTypes.bulkAdd(
    BUILT_IN_ENTITY_TYPES.map((type, index) => ({
      id: newId(),
      campaignId,
      name: type.name,
      icon: type.icon,
      themeKey: type.themeKey,
      isBuiltIn: true,
      sortOrder: index,
      hidden: false,
    })),
  );
}

/**
 * Starts a second campaign, on purpose this time.
 *
 * Shares provisioning with first launch rather than only adding the row: a
 * campaign with no entity categories has nothing to file anything under, so
 * the canon would open empty and the create-entity dialog would have no
 * choices in it. Same transaction, for the same reason ensureCampaign uses
 * one — a half-made campaign is worse than none.
 */
export async function createCampaign(name: string): Promise<Campaign> {
  const trimmed = name.trim() || "Untitled Campaign";
  return db.transaction("rw", db.campaigns, db.entityTypes, async () => {
    const now = Date.now();
    const campaign: Campaign = {
      id: newId(),
      name: trimmed,
      description: "",
      themeId: "grimoire",
      createdAt: now,
      updatedAt: now,
    };
    await db.campaigns.add(campaign);
    await seedEntityTypes(campaign.id);
    return campaign;
  });
}

/** Every campaign, oldest first, so the list does not reshuffle as they change. */
export async function listCampaigns(): Promise<Campaign[]> {
  const all = await db.campaigns.toArray();
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Ensures there is a campaign to write into.
 *
 * The PRD is emphatic that nothing should stand between opening the app and
 * typing (§3, §24), so first launch silently provisions a campaign and its
 * entity categories rather than presenting a setup wizard.
 *
 * The whole check-and-create runs in one read-write transaction. It used to
 * read first and create afterwards, which is a check-then-act race: two callers
 * starting together both awaited the read, both saw an empty table, and both
 * provisioned a campaign two milliseconds apart. IndexedDB serialises read-write
 * transactions over the same store, so the second caller here observes the
 * first's write instead of racing it.
 */
export async function ensureCampaign(preferredId?: ID): Promise<Campaign> {
  return db.transaction(
    "rw",
    db.campaigns,
    db.entityTypes,
    db.notes,
    db.entities,
    async () => {
      const existing = await db.campaigns.toArray();
      if (existing.length > 0) {
        // An explicit choice beats the heuristic. pickCampaign answers "which
        // campaign did the GM mean?" when nobody has said; once somebody has,
        // guessing over the top of them is how you strand a GM in the campaign
        // they just left — a new one is empty, and empty always loses the
        // count.
        if (preferredId) {
          const chosen = existing.find((campaign) => campaign.id === preferredId);
          if (chosen) return chosen;
        }
        return pickCampaign(existing);
      }

      const now = Date.now();
      const campaign: Campaign = {
        id: newId(),
        name: "Untitled Campaign",
        description: "",
        themeId: "grimoire",
        createdAt: now,
        updatedAt: now,
      };

      await db.campaigns.add(campaign);
      await seedEntityTypes(campaign.id);

      return campaign;
    },
  );
}
