"use client";

/**
 * Primary navigation (PRD §23).
 *
 * Ordered by what the PRD says people actually reach for: capture first, then
 * recent work, then the entity categories that make up the Campaign Canon
 * (§30). Everything is a flat, always-visible list rather than nested
 * disclosure, because §48 warns against hidden navigation.
 */

import { useCallback, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  createNote,
  listCollectionSummaries,
  addToCollection,
  listRecentNotes,
  reorderEntityTypes,
  updateEntity,
  type CollectionSummary,
} from "@/lib/services";
import type { Note } from "@/lib/db/types";
import {
  carriedType,
  carries,
  DRAG_ENTITY,
  DRAG_NOTE,
  DRAG_SECTION,
} from "@/lib/dnd";
import { accentVar } from "@/lib/theme/palette";
import { useReorderAnimation } from "./reorder-animation";
import { useCampaign } from "./campaign-context";
import { useNavigation } from "./navigation-context";
import { ImportMarkdown } from "./ImportMarkdown";
import { FolderTree } from "./FolderTree";

/** How many recent notes to show before it stops being a shortcut. */
const RECENT_LIMIT = 12;

export function Sidebar() {
  const { campaign, entities, entityTypes } = useCampaign();
  const { current, navigate, openInNewTab } = useNavigation();

  const [query, setQuery] = useState("");
  /** Section currently under a dragged entity, for the drop highlight. */
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  /**
   * The section being dragged to a new place in the order, if any.
   *
   * Separate from `dropTarget`, which marks a section an *entity* is about to
   * be filed into. The same row answers both gestures, and they mean opposite
   * things — one moves the row, the other moves something into it — so they
   * are shown differently and tracked apart.
   */
  const [movingSection, setMovingSection] = useState<string | null>(null);
  const [sectionTarget, setSectionTarget] = useState<string | null>(null);

  /*
   * The sections slide to their new places rather than jumping.
   *
   * Reordering is now a drag, and a drag that ends in a redrawn list makes the
   * GM check what they just did. Watching the row travel answers that without
   * being read.
   */
  const sectionOrder = entityTypes.map((type) => type.id).join();
  const placeSection = useReorderAnimation(sectionOrder);

  const clearSectionDrag = useCallback(() => {
    setMovingSection(null);
    setSectionTarget(null);
  }, []);

  /**
   * Moves a section to where another one sits, and shifts the rest along.
   *
   * Dropping on a row means taking that row's place, which is the same rule
   * the Canon grid follows — the two have to agree, because they are the same
   * list and the GM will use whichever is in front of them.
   *
   * The whole order is written rather than the one row that moved, so what is
   * stored cannot drift from what is on screen.
   */
  const moveSection = useCallback(
    async (movedId: string, targetId: string) => {
      if (movedId === targetId) return;

      const ordered = [...entityTypes].sort((a, b) => a.sortOrder - b.sortOrder);
      const from = ordered.findIndex((t) => t.id === movedId);
      const to = ordered.findIndex((t) => t.id === targetId);
      if (from === -1 || to === -1) return;

      const [moved] = ordered.splice(from, 1);
      ordered.splice(to, 0, moved);
      await reorderEntityTypes(ordered.map((t) => t.id));
    },
    [entityTypes],
  );
  /** Collection currently under a drag. Separate, so only one lights up. */
  const [collectionTarget, setCollectionTarget] = useState<string | null>(null);

  /** A collection takes both kinds; a Canon section takes only entities. */
  const COLLECTION_ACCEPTS = [DRAG_ENTITY, DRAG_NOTE] as const;

  const campaignId = campaign?.id;

  // Reads twelve rows off the index rather than the whole campaign.
  const recentNotes = useLiveQuery(
    () =>
      campaignId
        ? listRecentNotes(campaignId, RECENT_LIMIT)
        : Promise.resolve<Note[]>([]),
    [campaignId],
    [] as Note[],
  );

  const collections = useLiveQuery(
    () =>
      campaignId
        ? listCollectionSummaries(campaignId)
        : Promise.resolve<CollectionSummary[]>([]),
    [campaignId],
    [] as CollectionSummary[],
  );

  const entitiesByType = useMemo(() => {
    const grouped = new Map<string, typeof entities>();
    for (const entity of entities) {
      const list = grouped.get(entity.entityTypeId) ?? [];
      list.push(entity);
      grouped.set(entity.entityTypeId, list);
    }
    for (const list of grouped.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name));
    }
    return grouped;
  }, [entities]);

  const handleQuickNote = useCallback(async () => {
    if (!campaignId) return;
    const note = await createNote({ campaignId: campaignId });
    navigate({ kind: "note", noteId: note.id });
  }, [campaignId, navigate]);

  const isActive = useCallback(
    (kind: string, id?: string) => {
      if (current.kind !== kind) return false;
      if (kind === "note" && current.kind === "note") return current.noteId === id;
      if (kind === "entity" && current.kind === "entity") return current.entityId === id;
      return true;
    },
    [current],
  );

  return (
    <nav
      aria-label="Campaign navigation"
      className="flex h-full w-64 shrink-0 flex-col border-r border-hair bg-surface"
    >
      <div className="border-b border-hair px-4 py-4">
        <p className="truncate text-sm font-semibold tracking-wide text-ink">
          {campaign?.name ?? "…"}
        </p>
      </div>

      <div className="px-3 py-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && query.trim()) {
              navigate({ kind: "search", query: query.trim() });
            }
          }}
          placeholder="Search…"
          aria-label="Search"
          className="w-full rounded border border-hair bg-abyss px-2.5 py-1.5 text-sm text-ink placeholder:text-ink-faint focus:border-strong focus:outline-none"
        />

        <button
          type="button"
          onClick={() => void handleQuickNote()}
          className="mt-2 w-full rounded bg-candle/15 px-2.5 py-1.5 text-sm text-candle transition-colors hover:bg-candle/25"
        >
          + Quick note
        </button>

        <ImportMarkdown />
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-4">
        {/* Recent is a shortcut list, the folder tree below is the browser.
            A note can appear in both, the same way an editor lists open files
            alongside the file tree. */}
        <Section title="Recent">
          <div data-testid="recent-notes">
            {recentNotes.map((note) => (
              <Item
                key={note.id}
                active={isActive("note", note.id)}
                onClick={() => navigate({ kind: "note", noteId: note.id })}
                dragType={DRAG_NOTE}
                dragId={note.id}
              >
                {note.title || "Untitled note"}
              </Item>
            ))}
          </div>
          {recentNotes.length === 0 && <Empty>No notes yet.</Empty>}
        </Section>

        {/* Categories link straight to their section. The Canon and section
            views now do the browsing that inline expansion used to. */}
        <Section title="Campaign canon">
          <Item
            active={current.kind === "canon"}
            onClick={() => navigate({ kind: "canon" })}
          >
            ❦ All sections
          </Item>
          {entityTypes
            .filter((type) => !type.hidden)
            .map((type) => {
              const members = entitiesByType.get(type.id) ?? [];
              const active =
                current.kind === "section" && current.entityTypeId === type.id;

              const isDropTarget = dropTarget === type.id;
              const isMoving = movingSection === type.id;
              const isSectionTarget = sectionTarget === type.id;

              return (
                <button
                  key={type.id}
                  ref={placeSection(type.id)}
                  type="button"
                  data-testid="sidebar-section"
                  data-section-name={type.name}
                  onClick={() => navigate({ kind: "section", entityTypeId: type.id })}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      openInNewTab({ kind: "section", entityTypeId: type.id });
                    }
                  }}
                  /*
                    A section can be picked up and dropped on another to put it
                    there. Reordering was buttons-only in the Canon grid and
                    nothing at all here, which made the sidebar — the list the
                    GM actually looks at — the one place its order could not be
                    changed.
                  */
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRAG_SECTION, type.id);
                    e.dataTransfer.effectAllowed = "move";
                    setMovingSection(type.id);
                  }}
                  onDragEnd={clearSectionDrag}
                  /*
                    Two kinds of drag land here and mean opposite things: a
                    section lands *as* this row, an entity lands *in* it. A note
                    from the folder tree is neither, so it is simply not a valid
                    drop and the browser says so rather than this handler having
                    to.
                  */
                  onDragOver={(e) => {
                    if (carries(e, DRAG_SECTION)) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      setSectionTarget(type.id);
                      return;
                    }
                    if (!carries(e, DRAG_ENTITY)) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setDropTarget(type.id);
                  }}
                  onDragLeave={() => {
                    setDropTarget(null);
                    setSectionTarget((current) =>
                      current === type.id ? null : current,
                    );
                  }}
                  onDrop={(e) => {
                    if (carries(e, DRAG_SECTION)) {
                      e.preventDefault();
                      const movedId = e.dataTransfer.getData(DRAG_SECTION);
                      clearSectionDrag();
                      if (movedId) void moveSection(movedId, type.id);
                      return;
                    }
                    if (!carries(e, DRAG_ENTITY)) return;
                    e.preventDefault();
                    setDropTarget(null);
                    const entityId = e.dataTransfer.getData(DRAG_ENTITY);
                    if (entityId) void updateEntity(entityId, { entityTypeId: type.id });
                  }}
                  /*
                    The two drops are shown differently because they do
                    different things. An entity landing *in* a section fills
                    the row, the way a folder lights up to receive a note; a
                    section landing *as* this row marks its edge, which is
                    where the dragged one is about to sit. The row being
                    carried fades, so it is clear what is in hand.
                  */
                  className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm transition-colors ${
                    isMoving ? "opacity-40" : ""
                  } ${
                    isSectionTarget
                      ? "ring-1 ring-candle bg-raised text-ink"
                      : isDropTarget
                        ? "bg-candle/20 text-candle ring-1 ring-candle/60"
                        : active
                          ? "bg-raised text-candle"
                          : "text-ink-muted hover:bg-raised hover:text-ink"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    style={{ color: `var(--entity-${type.themeKey})` }}
                  >
                    {type.icon}
                  </span>
                  <span className="flex-1 truncate">{type.name}</span>
                  <span className="text-xs text-ink-faint">{members.length}</span>
                </button>
              );
            })}
        </Section>

        <div className="mt-3">
          <FolderTree />
        </div>

        {/* Collections sit between the Canon and the folder tree because they
            are a third way to reach the same material: by type, by bundle, by
            file. Every collection is listed rather than hidden behind the
            browse-all view — §48 warns against hidden navigation. */}
        <Section title="Collections">
          <Item
            active={current.kind === "collections"}
            onClick={() => navigate({ kind: "collections" })}
          >
            ◫ All collections
          </Item>
          {collections.map((collection) => (
            <button
              key={collection.collectionId}
              type="button"
              data-testid="sidebar-collection"
              data-collection-name={collection.name}
              onClick={() =>
                navigate({ kind: "collection", collectionId: collection.collectionId })
              }
              onDragOver={(e) => {
                if (!carriedType(e, COLLECTION_ACCEPTS)) return;
                e.preventDefault();
                // Copy, not move: joining a collection does not take a note
                // out of its folder or an entity out of its section.
                e.dataTransfer.dropEffect = "copy";
                setCollectionTarget(collection.collectionId);
              }}
              onDragLeave={() => setCollectionTarget(null)}
              onDrop={(e) => {
                const type = carriedType(e, COLLECTION_ACCEPTS);
                if (!type) return;
                e.preventDefault();
                setCollectionTarget(null);

                const memberId = e.dataTransfer.getData(type);
                if (!memberId) return;
                void addToCollection({
                  collectionId: collection.collectionId,
                  memberType: type === DRAG_ENTITY ? "entity" : "note",
                  memberId,
                });
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  openInNewTab({
                    kind: "collection",
                    collectionId: collection.collectionId,
                  });
                }
              }}
              className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm transition-colors ${
                collectionTarget === collection.collectionId
                  ? "bg-candle/20 text-candle ring-1 ring-candle/60"
                  : current.kind === "collection" &&
                      current.collectionId === collection.collectionId
                    ? "bg-raised text-candle"
                    : "text-ink-muted hover:bg-raised hover:text-ink"
              }`}
            >
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: accentVar(collection.colorKey) }}
              />
              <span className="flex-1 truncate">{collection.name}</span>
              <span className="text-xs text-ink-faint">
                {collection.noteCount + collection.entityCount}
              </span>
            </button>
          ))}
          {collections.length === 0 && <Empty>No collections yet.</Empty>}
        </Section>

        <Section title="Campaign">
          <Item active={isActive("tasks")} onClick={() => navigate({ kind: "tasks" })}>
            Tasks
          </Item>
          <Item active={isActive("graph")} onClick={() => navigate({ kind: "graph" })}>
            Mind map
          </Item>
          <Item active={isActive("trash")} onClick={() => navigate({ kind: "trash" })}>
            Trash
          </Item>
        </Section>
      </div>
    </nav>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-3">
      <p className="px-2 pb-1 text-[0.68rem] uppercase tracking-wider text-ink-faint">
        {title}
      </p>
      {children}
    </div>
  );
}

function Item({
  children,
  onClick,
  active,
  indented,
  dragType,
  dragId,
}: {
  children: React.ReactNode;
  onClick: () => void;
  active?: boolean;
  indented?: boolean;
  /** Supplying both makes the row a drag source carrying that payload. */
  dragType?: string;
  dragId?: string;
}) {
  const draggable = Boolean(dragType && dragId);

  return (
    <button
      type="button"
      onClick={onClick}
      draggable={draggable}
      onDragStart={
        draggable
          ? (e) => {
              e.dataTransfer.setData(dragType!, dragId!);
              e.dataTransfer.effectAllowed = "copyMove";
            }
          : undefined
      }
      className={`block w-full truncate rounded px-2 py-1 text-left text-sm transition-colors ${
        indented ? "pl-7" : ""
      } ${
        active
          ? "bg-raised text-candle"
          : "text-ink-muted hover:bg-raised hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-2 py-1 text-sm text-ink-faint">{children}</p>;
}
