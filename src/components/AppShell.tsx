"use client";

/**
 * The application frame: menu bar, tab strip, sidebar, and the active view.
 *
 * Chrome is arranged so the writing surface stays the largest thing on screen —
 * §47 asks for atmosphere, §48 for calm, and the compromise is a dense but
 * shallow shell wrapped around a roomy editor.
 */

import { useCallback, useState } from "react";
import { createNote } from "@/lib/services";
import { triggerMarkdownImport } from "@/lib/import/import-trigger";
import { useCampaign } from "./campaign-context";
import { useNavigation, type View } from "./navigation-context";
import { CampaignCanon } from "./CampaignCanon";
import { CollectionView } from "./CollectionView";
import { CollectionsView } from "./CollectionsView";
import { CommandPalette } from "./CommandPalette";
import { EntityPage } from "./EntityPage";
import { GlobalCreate } from "./GlobalCreate";
import { GraphView } from "./GraphView";
import { NoteEditor } from "./NoteEditor";
import { SearchView } from "./SearchView";
import { SectionView } from "./SectionView";
import { Sidebar } from "./Sidebar";
import { TabBar } from "./TabBar";
import { TasksView } from "./TasksView";
import { TrashView } from "./TrashView";
import { VocabularyView } from "./VocabularyView";
import { Toolbar } from "./Toolbar";
import { PaneBoundary } from "./PaneBoundary";
import { StorageGuard } from "./StorageGuard";

export function AppShell() {
  const { campaign, ready } = useCampaign();
  const {
    current,
    canGoBack,
    canGoForward,
    back,
    forward,
    navigate,
    tabs,
    openInNewTab,
    selectTab,
  } = useNavigation();

  const [sidebarVisible, setSidebarVisible] = useState(true);
  const [focusMode, setFocusMode] = useState(false);

  /**
   * Goes to the mind map without losing what is already open.
   *
   * The map is the one view the GM comes back to between everything else, and
   * reaching it meant the sidebar, a menu or the palette — all of which hand
   * the current tab over to it, so whatever was being read has to be found
   * again afterwards. This takes them to the map's own tab, and opens one if
   * there is none, so the two sit side by side instead of taking turns.
   */
  const openMindMap = useCallback(() => {
    const open = tabs.find((tab) => tab.view.kind === "graph");
    if (open) selectTab(open.id);
    else openInNewTab({ kind: "graph" });
  }, [tabs, selectTab, openInNewTab]);

  const handleQuickNote = useCallback(async () => {
    if (!campaign) return;
    const note = await createNote({ campaignId: campaign.id });
    navigate({ kind: "note", noteId: note.id });
  }, [campaign, navigate]);

  if (!ready) {
    return (
      <main className="flex h-screen items-center justify-center text-ink-faint">
        Opening the archive…
      </main>
    );
  }

  // Focus mode strips the shell back to the document itself. Everything is one
  // keystroke away through the command palette, so nothing becomes unreachable.
  const showChrome = !focusMode;

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      {showChrome && <StorageGuard />}

      {showChrome && (
        <Toolbar
          sidebarVisible={sidebarVisible}
          onToggleSidebar={() => setSidebarVisible((v) => !v)}
          focusMode={focusMode}
          onToggleFocus={() => setFocusMode((v) => !v)}
          onImportMarkdown={triggerMarkdownImport}
        />
      )}

      {showChrome && <TabBar />}

      <div className="flex min-h-0 flex-1">
        {showChrome && sidebarVisible && <Sidebar />}

        <main className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center gap-2 border-b border-hair px-4 py-1.5">
            <button
              type="button"
              onClick={back}
              disabled={!canGoBack}
              aria-label="Back"
              title="Back (Alt+←)"
              className="rounded px-2 py-1 text-ink-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent"
            >
              ←
            </button>
            <button
              type="button"
              onClick={forward}
              disabled={!canGoForward}
              aria-label="Forward"
              title="Forward (Alt+→)"
              className="rounded px-2 py-1 text-ink-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent"
            >
              →
            </button>

            {/* Hidden in focus mode along with the rest of the chrome: that
                mode is the document and nothing else, and the palette still
                reaches the map in a keystroke. */}
            {showChrome && (
              <button
                type="button"
                onClick={openMindMap}
                data-testid="open-mind-map"
                title="Mind map"
                aria-current={current.kind === "graph" ? "page" : undefined}
                className={`ml-1 flex items-center gap-1.5 rounded px-2 py-1 text-sm transition-colors ${
                  current.kind === "graph"
                    ? "bg-raised text-candle"
                    : "text-ink-muted hover:bg-raised hover:text-ink"
                }`}
              >
                <span aria-hidden="true">✦</span>
                Mind map
              </button>
            )}

            {focusMode && (
              <button
                type="button"
                onClick={() => setFocusMode(false)}
                className="rounded border border-hair px-2 py-0.5 text-xs text-ink-muted hover:border-strong hover:text-ink"
              >
                Leave focus mode
              </button>
            )}

            <span className="ml-auto text-xs text-ink-faint">
              Ctrl/Cmd + K for commands
            </span>
          </header>

          <div className="min-h-0 flex-1">
            {/*
              Keyed per view so a crash in one pane does not follow the GM to
              the next one. Next clears a caught error on client navigation,
              and this app never navigates — every tab switch is state.
            */}
            <PaneBoundary key={viewKey(current)} label={paneLabel(current)}>
              <ActiveView view={current} onQuickNote={handleQuickNote} />
            </PaneBoundary>
          </div>
        </main>
      </div>

      <CommandPalette />
      <GlobalCreate />
    </div>
  );
}

/**
 * Identity of a view, for resetting the pane error boundary.
 *
 * Mirrors the keys ActiveView already gives its children, with one deliberate
 * exception: the graph is keyed on its kind alone. GraphView is unkeyed on
 * purpose so that changing focus keeps the viewport, and a boundary key that
 * moved with the focus would remount it and throw exactly that away.
 */
function viewKey(view: View): string {
  switch (view.kind) {
    case "note":
      return `note:${view.noteId}`;
    case "entity":
      return `entity:${view.entityId}`;
    case "section":
      return `section:${view.entityTypeId}`;
    case "collection":
      return `collection:${view.collectionId}`;
    case "search":
      return `search:${view.query}`;
    default:
      return view.kind;
  }
}

/** What to call the broken pane, so the message names a thing the GM opened. */
function paneLabel(view: View): string {
  switch (view.kind) {
    case "note":
      return "This note";
    case "entity":
      return "This entity";
    case "section":
      return "This section";
    case "collection":
      return "This collection";
    case "collections":
      return "Collections";
    case "vocabulary":
      return "The vocabulary";
    case "graph":
      return "The mind map";
    case "tasks":
      return "Tasks";
    case "trash":
      return "The trash";
    case "search":
      return "These results";
    default:
      return "The campaign canon";
  }
}

function ActiveView({
  view,
  onQuickNote,
}: {
  view: ReturnType<typeof useNavigation>["current"];
  onQuickNote: () => void;
}) {
  switch (view.kind) {
    case "note":
      // Keyed so switching notes remounts the editor rather than reusing an
      // instance still holding the previous document.
      return <NoteEditor key={view.noteId} noteId={view.noteId} />;
    case "entity":
      return <EntityPage key={view.entityId} entityId={view.entityId} />;
    case "section":
      return <SectionView key={view.entityTypeId} entityTypeId={view.entityTypeId} />;
    case "collections":
      return <CollectionsView />;
    case "vocabulary":
      return <VocabularyView />;
    case "collection":
      // Keyed for the same reason as the editor: the local name and description
      // drafts must not follow the user to a different collection.
      return <CollectionView key={view.collectionId} collectionId={view.collectionId} />;
    case "graph":
      // Deliberately unkeyed: a key here would remount React Flow and throw away
      // the viewport, which is the thing GraphView works to preserve. It adopts
      // a changed focus through a prop instead.
      return <GraphView focusEntityId={view.focusEntityId} />;
    case "tasks":
      return <TasksView />;
    case "trash":
      return <TrashView />;
    case "search":
      return <SearchView key={view.query} query={view.query} />;
    case "canon":
    default:
      return <CampaignCanon onQuickNote={onQuickNote} />;
  }
}
