"use client";

/**
 * The writing surface.
 *
 * This component carries the product's core loop: you type, entities light up,
 * and selecting a phrase turns it into one. Everything that happens on save —
 * flattening text, rescanning for mentions, extracting tasks — is deliberately
 * invisible, because the PRD's central constraint is that organisation must
 * never interrupt writing (§3, §64).
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  EditorContent,
  useEditor,
  type Editor,
  type JSONContent,
} from "@tiptap/react";
import { Placeholder } from "@tiptap/extensions";
import { useLiveQuery } from "dexie-react-hooks";
import {
  addAlias,
  getNote,
  listSuppressionsForNote,
  suppressMention,
  syncMentionsForNote,
  syncTasksForNote,
  updateNote,
} from "@/lib/services";
import type { MentionSuppression } from "@/lib/db/types";
import { suppressionKey } from "@/lib/entities/recognizer";
import { flattenDoc } from "@/lib/editor/doc-text";
import { createContentExtensions } from "@/lib/editor/extensions";
import { extractTasks } from "@/lib/editor/tasks";
import { setActiveEditor } from "@/lib/editor/active-editor";
import {
  EntityHighlight,
  SET_VOCABULARY_META,
} from "@/lib/editor/entity-highlight";
import { useCampaign } from "./campaign-context";
import { useNavigation } from "./navigation-context";
import { AddToCollection } from "./AddToCollection";
import {
  clearDraft,
  readDraft,
  writeDraft,
} from "@/lib/storage/unsaved-draft";
import { CreateEntityDialog } from "./CreateEntityDialog";
import { SelectionMenu, type SelectionTarget } from "./SelectionMenu";

/** How long to wait after the last keystroke before persisting. */
const SAVE_DEBOUNCE_MS = 600;

interface MentionPopoverState {
  entityId: string;
  occurrence: number;
  x: number;
  y: number;
  text: string;
}

export function NoteEditor({ noteId }: { noteId: string }) {
  const { campaign, recognizer, lookup } = useCampaign();
  const { navigate } = useNavigation();

  const note = useLiveQuery(() => getNote(noteId), [noteId]);

  const suppressions = useLiveQuery(
    () => listSuppressionsForNote(noteId),
    [noteId],
    [] as MentionSuppression[],
  );

  const suppressedKeys = useMemo(
    () =>
      new Set(suppressions.map((s) => suppressionKey(s.entityId, s.occurrenceIndex))),
    [suppressions],
  );

  /**
   * Local draft for the title.
   *
   * The note arrives asynchronously, so seeding this from an effect would race
   * the user: type a title straight after creating a note and the load effect
   * lands afterwards with the stale empty value and wipes it. `null` means
   * "nothing typed yet — show what is stored". The editor is keyed on the note
   * id by its caller, so switching notes remounts and clears the draft.
   */
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /**
   * The phrase being promoted, plus the text it was selected from.
   *
   * The context is captured from the live document at the moment the dialog
   * opens, not read back from the saved note. Saving is debounced, so a phrase
   * selected seconds after typing it would otherwise be classified against
   * stale text — or, in a brand new note, against nothing at all.
   */
  const [pendingEntity, setPendingEntity] = useState<{
    name: string;
    context: string;
  } | null>(null);
  const [selection, setSelection] = useState<SelectionTarget | null>(null);
  const [popover, setPopover] = useState<MentionPopoverState | null>(null);

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Latest editor instance, readable from cleanup functions. */
  const editorRef = useRef<Editor | null>(null);
  /**
   * Tracks which note the editor currently holds, so that content is only
   * pushed into it when actually switching notes. Without this, every live
   * query update would reset the document under the cursor.
   */
  const loadedNoteId = useRef<string | null>(null);

  const extensions = useMemo(
    () => [
      ...createContentExtensions(),
      Placeholder.configure({
        placeholder: "Write your world…",
      }),
      EntityHighlight,
    ],
    // Intentionally stable: the entity vocabulary arrives by transaction, so
    // creating an entity must not tear down the editor and lose the cursor.
    [],
  );

  const persist = useCallback(
    async (editor: Editor) => {
      if (!campaign) return;
      setSaving(true);
      try {
        const flat = flattenDoc(editor.state.doc);
        const matches = recognizer.findMatches(flat.text);

        await updateNote(noteId, {
          content: JSON.stringify(editor.getJSON()),
          contentText: flat.text,
        });
        // The database now holds these words, so the holding pen is no longer
        // evidence of anything.
        clearDraft(noteId);
        await syncMentionsForNote(noteId, campaign.id, matches);
        await syncTasksForNote(noteId, campaign.id, extractTasks(editor.state.doc));
      } finally {
        setSaving(false);
      }
    },
    [campaign, noteId, recognizer],
  );

  const editor = useEditor(
    {
      extensions,
      // Editors render on the client only; this app has no server-rendered
      // note content to hydrate against.
      immediatelyRender: false,
      editorProps: {
        attributes: {
          class: "focus:outline-none",
          spellcheck: "true",
        },
      },
      onUpdate({ editor: instance }) {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => {
          // Forget the timer as it fires. Left set, it reads as a save still
          // pending, and every later flush writes a draft and saves again over
          // work that was already on disk.
          saveTimer.current = null;
          void persist(instance);
        }, SAVE_DEBOUNCE_MS);
      },
    },
    [extensions],
  );

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  /* Publish this editor so the toolbar can act on it. */
  useEffect(() => {
    setActiveEditor(editor);
    return () => setActiveEditor(null);
  }, [editor]);

  /* Load note content when the selected note changes. */
  useEffect(() => {
    if (!editor || !note) return;
    if (loadedNoteId.current === note.id) return;

    loadedNoteId.current = note.id;

    // Anything stashed after the note was last written is a page that died
    // mid-sentence. Prefer it, and put it straight back on the save path so the
    // recovery itself is not the next thing to be lost.
    const draft = readDraft(note.id);
    const recovered = draft && draft.at > note.updatedAt ? draft : null;

    const content: JSONContent | string = recovered
      ? (JSON.parse(recovered.content) as JSONContent)
      : note.content
        ? (JSON.parse(note.content) as JSONContent)
        : "";
    // `emitUpdate: false` keeps loading a note from looking like an edit, which
    // would schedule a save and bump updatedAt on every note you merely open.
    editor.commands.setContent(content, { emitUpdate: false });
    editor.commands.focus("end");

    // Deliberately silent. A GM who looks up mid-session wants their sentence
    // back, not a dialog about it; the words are simply there, and the save
    // below makes them permanent within the usual debounce.
    if (recovered) {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        const instance = editorRef.current;
        if (instance) void persist(instance);
      }, SAVE_DEBOUNCE_MS);
    }
  }, [editor, note, persist]);

  /**
   * Push the vocabulary into the editor, and repaint when it changes.
   *
   * A layout effect so the first paint of a freshly opened note already shows
   * its entities, rather than flashing undecorated text for a frame.
   */
  useLayoutEffect(() => {
    if (!editor) return;
    editor.view.dispatch(
      editor.state.tr.setMeta(SET_VOCABULARY_META, {
        recognizer,
        lookup,
        suppressed: suppressedKeys,
      }),
    );
  }, [editor, recognizer, lookup, suppressedKeys]);

  /**
   * Write whatever is sitting in the debounce window, right now.
   *
   * Clearing the timer alone would silently discard everything typed since the
   * last keystroke — the exact words a user loses by clicking away
   * mid-sentence, and the kind of loss that destroys trust in a notes app.
   */
  const flushPendingSave = useCallback(() => {
    if (!saveTimer.current) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const instance = editorRef.current;
    if (!instance) return;
    // Stash first, and synchronously. persist() below may well not finish - on
    // a teardown the page is gone before IndexedDB commits - but this setItem
    // has completed by the time this line has.
    writeDraft(noteId, {
      content: JSON.stringify(instance.getJSON()),
      text: flattenDoc(instance.state.doc).text,
      at: Date.now(),
    });
    void persist(instance);
  }, [noteId, persist]);

  /* Unmounting, or switching to another note. */
  useEffect(() => {
    return () => flushPendingSave();
  }, [noteId, flushPendingSave]);

  /**
   * Leaving the page entirely: closing the tab, reloading, navigating away, or
   * switching apps on a phone.
   *
   * React does not reliably unmount on page teardown, so the effect above does
   * not cover it. Measured before this existed: type, reload within 600ms, and
   * the text was gone — 0ms and 300ms lost it, 700ms and 1200ms survived,
   * tracking SAVE_DEBOUNCE_MS exactly.
   *
   * visibilitychange is the load-bearing one. It fires while the page is still
   * alive and able to finish an IndexedDB write, and it is the last such moment
   * a phone reliably gives you. pagehide covers a desktop navigation that never
   * hides first. beforeunload is deliberately not used: browsers increasingly
   * ignore it, and registering it forfeits the back/forward cache.
   *
   * Best effort by nature — nothing can guarantee an async write survives a
   * teardown — but it turns a 600ms hole into a race the writer usually wins.
   */
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flushPendingSave();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flushPendingSave);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flushPendingSave);
    };
  }, [flushPendingSave]);

  /**
   * Selection state, tracked explicitly.
   *
   * TipTap v3 no longer re-renders the component on every transaction, so
   * reading `editor.state.selection` during render would show a stale value and
   * the "create entity" affordance would never appear.
   */
  useEffect(() => {
    if (!editor) return;

    const update = () => {
      const { from, to, empty } = editor.state.selection;
      const text = empty ? "" : editor.state.doc.textBetween(from, to, " ").trim();

      if (!text) {
        setSelection(null);
        return;
      }

      // Positioned from the DOM range rather than ProseMirror coordinates: the
      // menu is fixed-position chrome, so it wants viewport pixels, and this is
      // the same rectangle the user can see highlighted.
      const domSelection = window.getSelection();
      if (!domSelection || domSelection.rangeCount === 0) {
        setSelection(null);
        return;
      }

      const range = domSelection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      setSelection({
        text,
        x: rect.left,
        y: rect.bottom,
        mention: mentionWithinRange(range),
      });
    };

    update();
    editor.on("selectionUpdate", update);
    editor.on("transaction", update);
    return () => {
      editor.off("selectionUpdate", update);
      editor.off("transaction", update);
    };
  }, [editor]);

  const handleTitleChange = useCallback(
    (value: string) => {
      setTitleDraft(value);
      void updateNote(noteId, { title: value });
    },
    [noteId],
  );

  /**
   * Opens the actions popover for a recognised mention.
   *
   * Decorations are not nodes, so there is no node view to attach a handler to;
   * a delegated listener on the container is both simpler and cheaper than one
   * listener per mention in a note with hundreds of them.
   */
  const handleClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const target = (event.target as HTMLElement).closest(".entity-mention");
    if (!target) return;

    const entityId = target.getAttribute("data-entity-id");
    const occurrence = Number(target.getAttribute("data-entity-occurrence"));
    if (!entityId || Number.isNaN(occurrence)) return;

    event.preventDefault();
    const rect = target.getBoundingClientRect();
    setPopover({
      entityId,
      occurrence,
      x: rect.left,
      y: rect.bottom + 6,
      text: target.textContent ?? "",
    });
  }, []);

  const dismissPopover = useCallback(() => setPopover(null), []);

  /**
   * Names the selected phrase as another name for an entity that already
   * exists.
   *
   * Only an alias is written. The recogniser is rebuilt from the campaign's
   * vocabulary whenever aliases change, and that rebuild repaints this note and
   * re-indexes the rest — so the phrase lights up here and backlinks appear
   * everywhere else without this component arranging any of it.
   */
  const handleLink = useCallback(
    async (entityId: string) => {
      if (!selection) return;
      await addAlias(entityId, selection.text);
      setSelection(null);
      const instance = editorRef.current;
      if (instance) await persist(instance);
    },
    [selection, persist],
  );

  /** Rejects the mention the selection covers, then re-saves so it disappears. */
  const handleIgnoreSelection = useCallback(async () => {
    if (!selection?.mention || !campaign) return;
    await suppressMention({
      campaignId: campaign.id,
      noteId,
      entityId: selection.mention.entityId,
      occurrenceIndex: selection.mention.occurrence,
    });
    setSelection(null);
    const instance = editorRef.current;
    if (instance) await persist(instance);
  }, [selection, campaign, noteId, persist]);

  /**
   * Records a correction, then re-saves so the note's mentions — and therefore
   * the entity's backlinks — reflect it immediately rather than at the next
   * keystroke.
   */
  const handleSuppress = useCallback(async () => {
    if (!popover || !campaign) return;
    await suppressMention({
      campaignId: campaign.id,
      noteId,
      entityId: popover.entityId,
      occurrenceIndex: popover.occurrence,
    });
    setPopover(null);
    const instance = editorRef.current;
    if (instance) await persist(instance);
  }, [popover, campaign, noteId, persist]);

  if (!note) {
    return (
      <div className="flex h-full items-center justify-center text-ink-faint">
        This note no longer exists.
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-hair px-8 py-5">
        <input
          value={titleDraft ?? note.title}
          onChange={(e) => handleTitleChange(e.target.value)}
          placeholder="Untitled note"
          aria-label="Note title"
          className="w-full bg-transparent text-2xl font-semibold text-ink placeholder:text-ink-faint focus:outline-none"
        />
        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-ink-faint">
          <span>{saving ? "Saving…" : "Saved locally"}</span>
          <AddToCollection memberType="note" memberId={noteId} />
        </div>
      </div>

      <div
        className="flex-1 overflow-y-auto px-8 py-6"
        onClick={handleClick}
        role="presentation"
      >
        <EditorContent editor={editor} />
      </div>

      {popover && (
        <MentionPopover
          state={popover}
          entityName={lookup(popover.entityId)?.name ?? popover.text}
          onOpenEntity={() => {
            setPopover(null);
            navigate({ kind: "entity", entityId: popover.entityId });
          }}
          onSuppress={() => void handleSuppress()}
          onDismiss={dismissPopover}
        />
      )}

      {/* Hidden while the create dialog is up, so the two do not stack. */}
      {selection && !pendingEntity && (
        <SelectionMenu
          target={selection}
          onCreate={() =>
            setPendingEntity({
              name: selection.text,
              context: editor ? flattenDoc(editor.state.doc).text : note.contentText,
            })
          }
          onLink={(entityId) => void handleLink(entityId)}
          onIgnore={() => void handleIgnoreSelection()}
          onDismiss={() => setSelection(null)}
        />
      )}

      {pendingEntity && campaign && (
        <CreateEntityDialog
          campaignId={campaign.id}
          initialName={pendingEntity.name}
          // What the GM has written is where the category comes from — they
          // have usually already said what the thing is.
          context={pendingEntity.context}
          onClose={() => setPendingEntity(null)}
        />
      )}
    </div>
  );
}


/**
 * The recognised mention a selection covers, if any.
 *
 * Decorations are not nodes, so this reads the rendered DOM rather than the
 * document: `intersectsNode` catches a selection that merely overlaps the
 * mention, which is what a user dragging roughly across a name produces.
 * Returns the first hit — a selection spanning several mentions is ambiguous,
 * and acting on the first is more predictable than guessing.
 */
function mentionWithinRange(
  range: Range,
): { entityId: string; occurrence: number } | null {
  const editorEl = range.commonAncestorContainer instanceof Element
    ? range.commonAncestorContainer.closest(".ProseMirror")
    : range.commonAncestorContainer.parentElement?.closest(".ProseMirror");
  if (!editorEl) return null;

  for (const el of editorEl.querySelectorAll(".entity-mention")) {
    if (!range.intersectsNode(el)) continue;
    const entityId = el.getAttribute("data-entity-id");
    const occurrence = Number(el.getAttribute("data-entity-occurrence"));
    if (entityId && !Number.isNaN(occurrence)) return { entityId, occurrence };
  }
  return null;
}

/**
 * Actions for a single recognised mention (PRD §10).
 *
 * "Not this entity" is scoped to this occurrence deliberately. The alternative —
 * turning the entity off everywhere — punishes the user for one bad match, and
 * §64 warns against making the app cost more to maintain than it gives back.
 */
function MentionPopover({
  state,
  entityName,
  onOpenEntity,
  onSuppress,
  onDismiss,
}: {
  state: MentionPopoverState;
  entityName: string;
  onOpenEntity: () => void;
  onSuppress: () => void;
  onDismiss: () => void;
}) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onDismiss();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onDismiss]);

  return (
    <>
      {/* Click-away layer; transparent so it does not dim the note. */}
      <div
        className="fixed inset-0 z-40"
        onMouseDown={onDismiss}
        role="presentation"
      />
      <div
        data-testid="mention-popover"
        role="dialog"
        aria-label={`Actions for ${entityName}`}
        style={{ left: state.x, top: state.y }}
        className="fixed z-50 w-56 overflow-hidden rounded-md border border-strong bg-raised shadow-xl"
      >
        <p className="border-b border-hair px-3 py-2 text-sm text-ink">
          {entityName}
        </p>
        <button
          type="button"
          data-testid="popover-open-entity"
          onClick={onOpenEntity}
          className="block w-full px-3 py-2 text-left text-sm text-ink-muted transition-colors hover:bg-surface hover:text-ink"
        >
          Open entity
        </button>
        <button
          type="button"
          data-testid="popover-not-this-entity"
          onClick={onSuppress}
          className="block w-full px-3 py-2 text-left text-sm text-ink-muted transition-colors hover:bg-surface hover:text-blood"
        >
          Not this entity
        </button>
      </div>
    </>
  );
}
