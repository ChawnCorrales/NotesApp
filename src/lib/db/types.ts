/**
 * Domain types.
 *
 * These mirror the PRD's data model (§54) closely enough that the eventual
 * Postgres schema is a direct translation. Fields that only matter once there
 * is a server — `syncVersion`, `localOnly`, `visibility` — are carried from the
 * start so that adding sync later is an additive change rather than a migration
 * of every row.
 */

export type ID = string;

/** Who may see a piece of content. Only `gm` is reachable in the current build. */
export type Visibility = "gm" | "players" | "selected" | "revealed";

export interface Campaign {
  id: ID;
  name: string;
  description: string;
  themeId: string;
  createdAt: number;
  updatedAt: number;
}

export interface Note {
  id: ID;
  campaignId: ID;
  title: string;
  /** TipTap/ProseMirror document, JSON-serialised. */
  content: string;
  /**
   * Flattened plain text of `content`, maintained on every save.
   *
   * Denormalised on purpose: search and entity recognition both need the plain
   * text far more often than the document changes, and re-flattening the
   * ProseMirror tree on each query would dominate search cost.
   */
  contentText: string;
  folderId: ID | null;
  visibility: Visibility;
  isLocked: boolean;
  localOnly: boolean;
  createdAt: number;
  updatedAt: number;
  syncVersion: number;
  /**
   * When the note was moved to the trash, or `NOT_DELETED` while it is live.
   *
   * Deleting a note destroys writing, unlike deleting a folder, which only
   * un-files it. A soft delete keeps the gesture cheap and the mistake
   * recoverable (PRD §23 lists Trash as a first-class place).
   *
   * Zero rather than null for a storage reason: IndexedDB will not index null,
   * so a nullable field forces every "live notes" query to read the whole table
   * and filter in memory. A sentinel keeps `[campaignId+deletedAt+updatedAt]`
   * usable, which is what turns opening the app from a full scan into a range
   * read of the twelve most recent notes.
   */
  deletedAt: number;
}

/** `Note.deletedAt` value meaning "not in the trash". */
export const NOT_DELETED = 0;

export interface Folder {
  id: ID;
  campaignId: ID;
  parentFolderId: ID | null;
  name: string;
  createdAt: number;
}

export interface Tag {
  id: ID;
  campaignId: ID;
  name: string;
}

export interface NoteTag {
  id: ID;
  noteId: ID;
  tagId: ID;
}

/**
 * A category of entity — and, in the UI, a Campaign Canon section.
 *
 * These are the same thing on purpose. The Canon's sections are exactly the
 * campaign's entity categories, so renaming "NPC" to "Characters" renames it
 * everywhere. Modelling sections separately would give an entity both a type
 * and a section, with nothing stopping the two from disagreeing.
 */
export interface EntityType {
  id: ID;
  campaignId: ID;
  name: string;
  /** Emoji or short glyph, rendered in popovers, the sidebar and graph nodes. */
  icon: string;
  /** Key into the active theme's entity palette; see `globals.css`. */
  themeKey: string;
  /** Built-in types are seeded per campaign; user-created ones are not. */
  isBuiltIn: boolean;
  sortOrder: number;
  /**
   * Hidden sections stay out of the Canon and the sidebar without being
   * deleted. A category a campaign never uses is clutter, but deleting one that
   * still has entities would orphan them — hiding is the reversible option.
   */
  hidden: boolean;
}

export interface Entity {
  id: ID;
  campaignId: ID;
  name: string;
  entityTypeId: ID;
  description: string;
  /**
   * When false the entity still exists and keeps its relationships, but its
   * name and aliases are excluded from automatic recognition (PRD §10,
   * "Stop Auto-Linking"). Existing mentions are dropped on the next rescan.
   */
  autoLink: boolean;
  createdAt: number;
  updatedAt: number;
}

/**
 * A noun this campaign has been taught to classify.
 *
 * Written when the GM creates an entity from a sentence that called it
 * something — "Ashgate is a sanctum" teaches that a sanctum is whatever
 * category they picked. The built-in word list can never cover an invented
 * world's vocabulary; this is how a campaign supplies its own.
 *
 * Scoped per campaign on purpose. One table's sanctum is a Location; another's
 * is a Faction. There is no global truth to learn here, and pretending there
 * is would make the feature wrong for everyone at once.
 */
export interface EntityTypeHint {
  id: ID;
  campaignId: ID;
  /** Lowercased, e.g. "sanctum". */
  noun: string;
  entityTypeId: ID;
  /**
   * How many times this pairing has been confirmed.
   *
   * Kept so a noun the GM has classified twenty times is not overturned by a
   * single stray choice, and so the count can break a tie later.
   */
  count: number;
  updatedAt: number;
}

export interface EntityAlias {
  id: ID;
  entityId: ID;
  alias: string;
  /**
   * Denormalised from the owning entity.
   *
   * Aliases are always fetched a whole campaign at a time, to build the
   * recogniser. Without this the query is two steps — every entity id, then an
   * `anyOf` over that list — which grows with the campaign for no reason.
   */
  campaignId: ID;
}

/**
 * One appearance of an entity inside a note.
 *
 * Derived data, never authored. The recogniser rebuilds every mention for a
 * note each time that note is saved, so these rows are a queryable index of
 * "what did the text say at last save", not a durable annotation. That is what
 * makes §62 fall out for free: delete the text and the mention simply is not
 * regenerated. Nothing has to be migrated when an entity is renamed either.
 *
 * `from`/`to` are offsets into the note's flattened `contentText`, matching the
 * PRD's `text_offset_start`/`text_offset_end`. They are not ProseMirror
 * positions: the editor recomputes those live when painting, so persisting them
 * would only create a second representation that could disagree with the first.
 */
export interface EntityMention {
  id: ID;
  entityId: ID;
  noteId: ID;
  campaignId: ID;
  from: number;
  to: number;
  /** The literal text matched, which may be an alias rather than the name. */
  detectedText: string;
  /** Ordinal among this entity's mentions in this note; see MentionSuppression. */
  occurrence: number;
}

/**
 * A single occurrence the user marked as "not this entity".
 *
 * Recognition is text matching, so it will sometimes be wrong — a tavern called
 * The Ash, a player whose surname is a place name. §32 says the system must not
 * silently overrule the user, so the correction is recorded rather than the
 * entity being globally disabled.
 *
 * Occurrences are identified by their ordinal within the note rather than by
 * character offset, because offsets shift on every edit and would detach the
 * suppression from the word it was attached to. The tradeoff is that inserting
 * an *earlier* occurrence of the same entity shifts which one is suppressed;
 * that is rarer, and far less damaging, than a suppression that silently drifts
 * every time the paragraph above it is edited.
 */
export interface MentionSuppression {
  id: ID;
  campaignId: ID;
  noteId: ID;
  entityId: ID;
  /** Zero-based index among that entity's matches in the note, in order. */
  occurrenceIndex: number;
}

/** What a collection can hold. */
export type CollectionMemberType = "note" | "entity";

/**
 * A conceptual bundle of notes and entities (PRD "Collections").
 *
 * Folders and collections answer different questions and both are needed.
 * A folder is *storage*: a note lives in exactly one, and moving it changes
 * where it is. A collection is *meaning*: "Red Queen Investigation" gathers
 * Session 12, Marrow, Greyhaven and the Ashen Crown without any of them
 * leaving where they live, and each may belong to several collections at once.
 *
 * Replaces the earlier entity-only groups, which could not hold a note.
 */
export interface Collection {
  id: ID;
  campaignId: ID;
  name: string;
  description: string;
  /**
   * Presentation only. Colour is a display concern and deliberately not an
   * identifier — membership is keyed on `collectionId`, so recolouring a
   * collection can never change what is in it.
   */
  colorKey: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * One thing's membership of one collection.
 *
 * `memberType` plus `memberId` rather than separate note and entity tables:
 * a collection is browsed as a single mixed list, and splitting it would mean
 * every read merging two queries and every write choosing a table.
 */
export interface CollectionMember {
  id: ID;
  collectionId: ID;
  memberType: CollectionMemberType;
  memberId: ID;
  addedAt: number;
}

export interface Relationship {
  id: ID;
  campaignId: ID;
  sourceEntityId: ID;
  targetEntityId: ID;
  /** Free-form and user-extensible, e.g. "works in", "knows", "controls". */
  relationshipType: string;
  description: string;
  createdAt: number;
}

/**
 * Where the GM has put one entity on the mind map.
 *
 * Only entities that have actually been dragged get a row. Everything else is
 * placed by the layout, so improving the layout still improves the map, and a
 * campaign nobody has rearranged stores nothing at all.
 */
export interface GraphNodePosition {
  /** The entity this is the position of; one position per entity. */
  id: ID;
  campaignId: ID;
  x: number;
  y: number;
  updatedAt: number;
}

export interface Task {
  id: ID;
  campaignId: ID;
  /** The note the task was written in, so the viewer can link back (§29). */
  noteId: ID | null;
  text: string;
  completed: boolean;
  dueDate: number | null;
  createdAt: number;
}

export interface Favorite {
  id: ID;
  noteId: ID;
  createdAt: number;
}

/** A note the user opened, for the Recent list and Back/Forward history (§49). */
export interface VisitRecord {
  id: ID;
  campaignId: ID;
  noteId: ID;
  visitedAt: number;
}
