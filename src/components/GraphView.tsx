"use client";

/**
 * The campaign mind map (PRD §16–§18).
 *
 * The GM never builds this. Nodes are entities, solid edges are relationships
 * they stated explicitly, and dashed edges are co-occurrence — pairs that keep
 * turning up in the same notes. The dashed edges are the "emerged naturally
 * from writing" part of §61, and they are visually distinct because they are
 * inference, not canon (§32).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  ConnectionMode,
  useEdgesState,
  useNodesState,
  useNodesInitialized,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useLiveQuery } from "dexie-react-hooks";
import {
  clearGraphPositions,
  createRelationship,
  deleteRelationship,
  getCampaignGraph,
  listGraphPositions,
  restoreGraphPositions,
  restoreRelationship,
  saveGraphPosition,
  traverse,
  updateRelationship,
  type CampaignGraph,
} from "@/lib/services";
import type { Entity, Relationship } from "@/lib/db/types";
import { ConnectEntitiesDialog } from "./ConnectEntitiesDialog";
import { UndoToast } from "./UndoToast";
import { GraphEdgeActionsProvider } from "./graph-edge-context";
import { GraphEntityNode, NODE_RING } from "./GraphEntityNode";
import { GraphFloatingEdge, type GraphEdgeData } from "./GraphFloatingEdge";
import { useCampaign } from "./campaign-context";
import { useNavigation } from "./navigation-context";

/* Node sizing, estimated from the label at the graph's fixed 12px font. */
const NODE_PADDING_X = 28 + NODE_RING * 2;
const NODE_CHAR_WIDTH = 7.1;
const NODE_HEIGHT = 32 + NODE_RING * 2;

/*
 * Hoisted out of the component. React Flow warns about these being new objects
 * on every render, and re-registering node types remounts every node — which
 * is the same viewport-destroying remount GraphView already works to avoid.
 */
const NODE_TYPES = { entity: GraphEntityNode };
const EDGE_TYPES = { floating: GraphFloatingEdge };

/*
 * What counts as shaking a node.
 *
 * A shake is a drag that keeps changing its mind: several reversals in
 * direction, close together, each one a real movement rather than a tremor.
 * Set loosely enough to be easy on purpose and tight enough not to happen by
 * accident while arranging the map — which matters, because the map is now
 * something a GM rearranges by hand.
 */
const SHAKE_WINDOW_MS = 700;
const SHAKE_MIN_STEP = 4;
const SHAKE_REVERSALS = 4;

/** The offer to put removed relationships back, however they were removed. */
function undoRemoval(removed: Relationship[]) {
  return {
    message:
      removed.length === 1
        ? `Removed “${removed[0].relationshipType}”.`
        : `Removed ${removed.length} connections.`,
    restore: async () => {
      await Promise.all(removed.map((r) => restoreRelationship(r)));
    },
  };
}

/** Breathing room between the graph's bounding box and the canvas edge. */
const GRAPH_MARGIN = 60;

/**
 * Turns each ring relative to the last, so entities on neighbouring rings do
 * not line up spoke on spoke.
 *
 * A sixth of a turn, and deliberately a small one. The rotation used to be
 * each ring's share of however many rings were being drawn, which is what made
 * adding a category re-angle the whole map. A bigger stagger spreads a sparse
 * campaign around the full circle and makes the map far taller than the canvas
 * before it has much on it; this keeps the early rings gathered in one
 * quadrant, which is where they used to sit.
 */
const RING_STAGGER = Math.PI / 3;

/**
 * Lay entities out on concentric rings, grouped by category.
 *
 * Deterministic on purpose: a force simulation would rearrange the whole map
 * every time it is opened, and spatial memory is most of what makes a graph
 * navigable. Same campaign, same picture.
 *
 * `ringIndex` is the category's place in the campaign's own list of
 * categories, not its place among the categories that happen to be on screen.
 * The rotation used to be divided by the number of rings being drawn, which
 * meant every ring turned whenever a category appeared or vanished: adding one
 * entity moved every node on the map, and so did ticking a filter.
 */
function ringRadius(ringIndex: number): number {
  return 220 + ringIndex * 190;
}

function layout(
  ids: string[],
  ringIndex: number,
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  const radius = ringRadius(ringIndex);
  const offset = ringIndex * RING_STAGGER;

  ids.forEach((id, i) => {
    const angle = offset + (i / Math.max(1, ids.length)) * Math.PI * 2;
    positions.set(id, {
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
    });
  });

  return positions;
}

interface GraphViewProps {
  /**
   * Opens the map focused on this entity, as the entity page's "Show in mind
   * map" button does. Changing it refocuses an already-open map.
   */
  focusEntityId?: string;
}

function GraphViewInner({ focusEntityId }: GraphViewProps) {
  const { campaign, entities, entityTypes, typeById } = useCampaign();
  const { navigate } = useNavigation();

  const [hiddenTypes, setHiddenTypes] = useState<Set<string>>(new Set());
  const [showCoOccurrence, setShowCoOccurrence] = useState(true);
  /**
   * The entity the map is focused on, and how far out to follow it.
   *
   * The PRD's own example (§17) is "show only entities within two relationship
   * hops of Marrow", and two is the default for the reason it is the example:
   * one hop is usually too little to be interesting and three is usually most
   * of the campaign again.
   */
  const [hops, setHops] = useState(2);

  /**
   * A connection the GM has drawn but not yet named.
   *
   * Dragging between two handles used to do nothing at all: React Flow renders
   * the handles on its default nodes, and without an onConnect the gesture was
   * simply discarded. It now opens the dialog that asks what the connection
   * means, because a relationship without a type is not canon, it is a guess.
   */
  const [pending, setPending] = useState<{
    source: string;
    target: string;
  } | null>(null);

  /** The relationship whose label the GM has opened for editing. */
  const [editing, setEditing] = useState<string | null>(null);

  /**
   * What was just undone-able, and how to put it back.
   *
   * The rows travel inside the closure rather than in state of their own,
   * because they no longer exist in the database — the closure is the only
   * copy left, whether it holds relationships or an arrangement of nodes.
   */
  const [undoable, setUndoable] = useState<{
    message: string;
    restore: () => Promise<void>;
  } | null>(null);

  const handleConnect = useCallback((connection: Connection) => {
    const { source, target } = connection;
    // A self-connection is the one thing createRelationship refuses outright,
    // so there is nothing to ask about.
    if (!source || !target || source === target) return;
    setPending({ source, target });
  }, []);

  /**
   * Removes the relationships behind the deleted edges, keeping the records.
   *
   * React Flow has already taken the edges off the canvas by the time this
   * runs; the live query then agrees a moment later. Inferred edges have no
   * record to remove, and are filtered out rather than silently ignored.
   */
  const handleEdgesDelete = useCallback(async (deleted: Edge[]) => {
    const ids = deleted
      .map((edge) => (edge.data as GraphEdgeData | undefined)?.relationshipId)
      .filter((id): id is string => typeof id === "string");
    if (ids.length === 0) return;

    const gone = await Promise.all(ids.map((id) => deleteRelationship(id)));
    const kept = gone.filter((r): r is Relationship => r !== null);
    if (kept.length > 0) setUndoable(undoRemoval(kept));
  }, []);

  const editRelationship = useCallback(
    (relationshipId: string) => setEditing(relationshipId),
    [],
  );

  /**
   * Re-points one end of a relationship at a different entity.
   *
   * Which end is which matters to the record but not to the GM: they pull the
   * wrong end off the wrong node and drop it on the right one, and whether
   * that end is stored as the source or the target is an accident of the
   * direction they first drew it in.
   */
  const repointRelationship = useCallback(
    (relationshipId: string, end: "source" | "target", entityId: string) => {
      void updateRelationship(
        relationshipId,
        end === "source"
          ? { sourceEntityId: entityId }
          : { targetEntityId: entityId },
      );
    },
    [],
  );

  /** Stable, so edges are not told their actions changed on every render. */
  const edgeActions = useMemo(
    () => ({ editRelationship, repointRelationship }),
    [editRelationship, repointRelationship],
  );

  /**
   * Two things can set the focus: navigation, via the entity page's "Show in
   * mind map", and the picker below. Derived rather than synced in an effect,
   * which would be a render-then-correct round trip and is what
   * `react-hooks/set-state-in-effect` is warning about.
   *
   * `override.from` records *which* navigated focus the GM's own choice was
   * made against. So their choice wins while they stay on this map, and
   * arriving from a different entity wins over a stale choice — without either
   * one having to clear the other.
   */
  const [override, setOverride] = useState<{
    from: string | undefined;
    value: string | null;
  } | null>(null);

  const focusId =
    override && override.from === focusEntityId
      ? override.value
      : (focusEntityId ?? null);

  const setFocusId = useCallback(
    (value: string | null) => setOverride({ from: focusEntityId, value }),
    [focusEntityId],
  );

  const campaignId = campaign?.id;

  /**
   * The campaign graph as a domain object.
   *
   * Which entities are connected, and why, is decided by the graph service —
   * this component only decides how an edge looks. That split is what would let
   * a server answer the same question later without the view changing.
   */
  const graph = useLiveQuery(
    () =>
      campaignId
        ? getCampaignGraph(campaignId)
        : Promise.resolve<CampaignGraph>({ edges: [] }),
    [campaignId],
    { edges: [] } as CampaignGraph,
  );

  /**
   * Where the GM has already put things, loaded once per campaign and kept
   * current by the same live query everything else on this screen uses.
   */
  const placed = useLiveQuery(
    () => (campaignId ? listGraphPositions(campaignId) : Promise.resolve([])),
    [campaignId],
    [],
  );

  const placedById = useMemo(
    () => new Map(placed.map((p) => [p.id, { x: p.x, y: p.y }])),
    [placed],
  );
  /**
   * Forgets every hand-placed position, and offers to remember them again.
   *
   * Saving positions would otherwise be a one-way door: once dragged, a node
   * would sit where it was left for good, even as the campaign grew around it
   * and the layout had something better to say.
   */
  const resetLayout = useCallback(async () => {
    if (!campaignId) return;
    // The session's own copy, which overlays the stored one and would
    // otherwise keep putting the nodes back.
    pinned.current.clear();
    const held = await clearGraphPositions(campaignId);
    if (held.length === 0) return;
    setUndoable({
      message: `Reset ${held.length === 1 ? "one node" : `${held.length} nodes`}.`,
      restore: () => restoreGraphPositions(held),
    });
  }, [campaignId]);


  /**
   * Entities within `hops` of the focused one, or null when unfocused.
   *
   * Computed with `traverse` over the graph already in hand rather than
   * `getNeighbourhood`, which would ask the database the same question again.
   * The two are the same walk; the service version exists so a future HTTP
   * client can ask for a neighbourhood without downloading the whole graph.
   *
   * The walk runs over *all* edges, not the visible ones: hiding Locations
   * should not silently break the path between two Characters that runs
   * through one. Category filters apply to the result, not to the search.
   */
  const focusedIds = useMemo(() => {
    if (!focusId) return null;
    return new Set(traverse(graph.edges, focusId, hops));
  }, [graph.edges, focusId, hops]);

  const focusedEntity = useMemo(
    () => (focusId ? entities.find((e) => e.id === focusId) : undefined),
    [entities, focusId],
  );

  /**
   * Focusing on something that has since been deleted would show an empty map
   * with no way to tell why, so the focus is dropped instead.
   */
  const activeFocus = focusedEntity ? focusedIds : null;

  const visibleEntities = useMemo(
    () =>
      entities
        // The thing you focused on is always shown, even if its category is
        // hidden. Asking for Marrow and being shown everything around him
        // except Marrow reads as a bug, and the focus was the later and more
        // specific instruction.
        .filter((e) => e.id === focusId || !hiddenTypes.has(e.entityTypeId))
        .filter((e) => !activeFocus || activeFocus.has(e.id)),
    [entities, hiddenTypes, activeFocus, focusId],
  );
  /**
   * Each category's ring, numbered by the order the GM put their sections in.
   *
   * Categories the campaign has nothing in are skipped, so a campaign of
   * Characters and Locations draws two rings close in rather than ring one and
   * ring six with empty space between. Rings used to be numbered by the order
   * entities happened to come back from the database, which is what made the
   * map rearrange itself; numbering by the GM's own section order is both
   * stable and meaningful.
   *
   * Built from every entity in the campaign, not the visible ones, so ticking
   * a filter leaves a gap where that ring was instead of pulling every outer
   * ring inwards.
   */
  const ringIndexOf = useMemo(() => {
    const occupied = new Set(entities.map((e) => e.entityTypeId));
    const ordered = [...entityTypes]
      .filter((type) => occupied.has(type.id))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
    return new Map(ordered.map((type, index) => [type.id, index]));
  }, [entityTypes, entities]);

  const nodes = useMemo<Node[]>(() => {
    /*
     * Every entity is laid out, not only the visible ones, and the visible
     * ones are then drawn where the full layout put them.
     *
     * Laying out just what is on screen meant an entity's place depended on
     * which filters were ticked, so the map rearranged itself as the GM looked
     * around it. Spatial memory is most of what makes a graph navigable, and
     * that threw it away every time.
     */
    const byType = new Map<string, Entity[]>();
    for (const entity of entities) {
      const list = byType.get(entity.entityTypeId) ?? [];
      list.push(entity);
      byType.set(entity.entityTypeId, list);
    }

    const positions = new Map<string, { x: number; y: number }>();
    for (const [typeId, list] of byType) {
      // Oldest first, so a new entity joins the end of its ring rather than
      // landing in the middle and pushing its neighbours around.
      const ordered = [...list].sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
      );
      const ring = layout(
        ordered.map((e) => e.id),
        ringIndexOf.get(typeId) ?? 0,
      );
      for (const [id, pos] of ring) positions.set(id, pos);
    }

    /**
     * Shift the whole layout into positive coordinates.
     *
     * Rings are generated around an origin, so roughly half of every graph
     * would otherwise sit off the top-left edge.
     *
     * The shift is a fixed distance for the campaign — the width of the ring
     * its last category would occupy — rather than the bounding box of the
     * nodes actually drawn. Measuring the nodes made the origin move whenever
     * any of them did: one more entity on the map put every stored position
     * against a different origin, so a node the GM had placed drifted away
     * from the neighbours they placed it next to. Nothing but adding a
     * category moves it now, and the view is framed by `fitView` rather than
     * by where this puts things, so the slack costs nothing on screen.
     */
    const origin = ringRadius(Math.max(0, entityTypes.length - 1)) + GRAPH_MARGIN;
    for (const [id, pos] of positions) {
      positions.set(id, { x: pos.x + origin, y: pos.y + origin });
    }

    return visibleEntities.map((entity) => {
      const type = typeById.get(entity.entityTypeId);
      const color = `var(--entity-${type?.themeKey ?? "concept"})`;
      const label = `${type?.icon ?? "◇"}  ${entity.name}`;

      return {
        id: entity.id,
        /*
         * A hand-placed node wins over the layout. It is kept as an absolute
         * position rather than an offset from where the layout would have put
         * it, because the GM placed it against the rest of the map as drawn,
         * not against a ring they never saw.
         */
        position:
          placedById.get(entity.id) ??
          positions.get(entity.id) ?? { x: 0, y: 0 },
        type: "entity",
        /*
         * The map draws entities; it does not own them. Letting Delete remove
         * a node here would quietly destroy an entity and everything written
         * about it, which is a decision that belongs on its own page.
         */
        deletable: false,
        data: { label, color },
        // Declared rather than measured. React Flow keeps a node
        // `visibility: hidden` until its ResizeObserver reports a size, and
        // that pass does not complete here — so the graph would render an empty
        // canvas. The layout is deterministic and the font is fixed, so
        // estimating from label length is both sufficient and stable.
        width: Math.round(NODE_PADDING_X + label.length * NODE_CHAR_WIDTH),
        height: NODE_HEIGHT,
      } satisfies Node;
    });
  }, [entities, entityTypes, visibleEntities, typeById, ringIndexOf, placedById]);

  /**
   * Styling for the edges the service produced.
   *
   * Inferred connections are dashed and unlabelled so they never read as
   * something the GM stated — §32 keeps suggestion visibly separate from canon.
   */
  const edges = useMemo<Edge[]>(() => {
    const visible = new Set(visibleEntities.map((e) => e.id));

    const drawn = graph.edges
      .filter(
        (edge) =>
          visible.has(edge.sourceEntityId) && visible.has(edge.targetEntityId),
      )
      .filter((edge) => showCoOccurrence || edge.kind === "stated");

    /*
     * How many edges join each pair, and which one this is.
     *
     * Giving them distinct ids stopped React Flow collapsing them into one
     * edge, but did nothing about the drawing: two edges between the same two
     * nodes take the same route, so they land exactly on top of each other and
     * their labels stack. The GM sees one line and has no way to tell that the
     * second relationship was recorded at all. GraphFloatingEdge bows each one
     * aside by its place in the group.
     *
     * Keyed on the unordered pair, so a stated edge and the co-occurrence edge
     * shadowing it separate too.
     */
    const pairOf = (edge: CampaignGraph["edges"][number]) =>
      [edge.sourceEntityId, edge.targetEntityId].sort().join("\u0000");

    const total = new Map<string, number>();
    for (const edge of drawn) {
      total.set(pairOf(edge), (total.get(pairOf(edge)) ?? 0) + 1);
    }
    const seen = new Map<string, number>();

    return drawn.map((edge, index) => {
      const pair = pairOf(edge);
      const spreadIndex = seen.get(pair) ?? 0;
      seen.set(pair, spreadIndex + 1);

      return {
        /*
         * A stated edge is named after the relationship it draws, so the id
         * survives the list being reordered and says which record to act on
         * when the GM removes, relabels or re-points it.
         *
         * Inferred edges have no record behind them, so they keep a positional
         * id. Indexed, because the pair alone is not unique: a GM may state
         * that Marrow works in Greyhaven *and* owns it, and keying on the pair
         * collapsed both onto one id, which React Flow treats as one edge.
         */
        id: edge.relationshipId
          ? `stated-${edge.relationshipId}`
          : `${edge.kind}-${edge.sourceEntityId}-${edge.targetEntityId}-${index}`,
        source: edge.sourceEntityId,
        target: edge.targetEntityId,
        type: "floating",
        ...(edge.kind === "stated"
          ? {
              data: {
                label: edge.label,
                kind: "stated" as const,
                relationshipId: edge.relationshipId,
                spreadIndex,
                spreadCount: total.get(pair) ?? 1,
              },
              style: { stroke: "var(--accent-candle)" },
            }
          : {
              /*
               * Nothing to remove: an inferred edge is an observation about
               * which notes mention what, not something the GM wrote. It
               * disappears when the writing stops implying it.
               */
              deletable: false,
              data: {
                kind: "inferred" as const,
                spreadIndex,
                spreadCount: total.get(pair) ?? 1,
              },
              style: {
                stroke: "var(--border-strong)",
                strokeDasharray: "4 4",
              },
            }),
      };
    });
  }, [graph, visibleEntities, showCoOccurrence]);

  /**
   * Looked up rather than copied into state when the dialog opens, so an edit
   * made elsewhere while it is open is not quietly overwritten by a stale copy.
   */
  const editingEdge = useMemo(() => {
    if (!editing) return null;
    const edge = graph.edges.find((e) => e.relationshipId === editing);
    if (!edge) return null;
    const nameOf = (id: string) =>
      entities.find((e) => e.id === id)?.name ?? "this entity";
    return {
      label: edge.label ?? "",
      sourceName: nameOf(edge.sourceEntityId),
      targetName: nameOf(edge.targetEntityId),
    };
  }, [editing, graph, entities]);

  /**
   * The nodes React Flow actually renders.
   *
   * Held as state rather than passed straight through, because React Flow
   * writes back to it: node drags and its own measurement pass both arrive as
   * changes. `nodes` above is the graph as the data says it should look; this
   * is that, plus whatever the GM has since done to it by hand.
   */
  const [renderedNodes, setRenderedNodes, onNodesChange] = useNodesState(nodes);
  const [renderedEdges, setRenderedEdges, onEdgesChange] = useEdgesState(edges);

  /**
   * Positions the GM chose by dragging, which survive a recomputed layout.
   *
   * The ring layout is a function of which entities are visible, so hiding a
   * category or focusing moves every node. A node the GM moved deliberately is
   * a later and more specific instruction than the layout's opinion, so it
   * stays where they put it while it remains on the map; everything else
   * re-rings around it.
   */
  const pinned = useRef(new Map<string, { x: number; y: number }>());

  /**
   * Pinned continuously, not only when the drag ends.
   *
   * The effect below rewrites every node's position whenever `nodes`
   * recomputes, and `nodes` recomputes on any live-query update — a mention
   * reindexing after a note is saved, and later any other writer. Pinning only
   * at drag stop leaves a window where such an update lands mid-drag and yanks
   * the node back to its ring position under the cursor. onNodeDrag fires
   * throughout, so the pin is never behind the pointer.
   */
  /**
   * Set while a gesture is in flight, so the click the browser fires on mouseup
   * can be told apart from a real click on the node.
   *
   * Both of the map's drag gestures end over the node they started on, and
   * both therefore produce a click: nudging a node, and starting a connection
   * on the border and thinking better of it. Navigating to the entity page is
   * the wrong answer to either, and it was especially wrong for the second,
   * where it left the map mid-relationship.
   */
  const gesturing = useRef(false);

  const beginGesture = useCallback(() => {
    gesturing.current = true;
  }, []);

  /**
   * Cleared after the click rather than before it. The browser fires click
   * synchronously off the same mouseup that ends the gesture, so a timeout of
   * zero is already late enough, and nothing is left armed for the next one.
   */
  const endGesture = useCallback(() => {
    setTimeout(() => {
      gesturing.current = false;
    }, 0);
  }, []);

  /** Recent horizontal movement of the node being dragged. */
  const wobble = useRef<{ id: string; at: Array<{ t: number; x: number }> }>({
    id: "",
    at: [],
  });

  /**
   * Selects everything attached to a node when the GM shakes it.
   *
   * Selects rather than deletes. Shaking is a gesture nobody can perform
   * precisely, dragging nodes is now a normal thing to do on this map, and the
   * app has no undo beyond the toast — so a shake that went off by accident
   * would otherwise take a handful of stated relationships with it. Selected,
   * the GM sees what they are about to lose, and Delete is one more key.
   */
  const noticeShake = useCallback((node: Node) => {
    const now = performance.now();
    const track = wobble.current;
    if (track.id !== node.id) {
      wobble.current = { id: node.id, at: [] };
    }
    const at = wobble.current.at;
    at.push({ t: now, x: node.position.x });
    while (at.length > 0 && now - at[0].t > SHAKE_WINDOW_MS) at.shift();

    let reversals = 0;
    let heading = 0;
    for (let i = 1; i < at.length; i++) {
      const step = at[i].x - at[i - 1].x;
      if (Math.abs(step) < SHAKE_MIN_STEP) continue;
      const way = Math.sign(step);
      if (heading !== 0 && way !== heading) reversals++;
      heading = way;
    }
    if (reversals < SHAKE_REVERSALS) return;

    // Consumed, so one long shake is one selection rather than a stream.
    wobble.current = { id: node.id, at: [] };
    setRenderedEdges((current) =>
      current.map((edge) => ({
        ...edge,
        selected: edge.source === node.id || edge.target === node.id,
      })),
    );
  }, [setRenderedEdges]);

  const handleNodeDrag = useCallback(
    (_event: MouseEvent | TouchEvent, node: Node) => {
      gesturing.current = true;
      pinned.current.set(node.id, node.position);
      noticeShake(node);
    },
    [noticeShake],
  );

  const handleNodeDragStop = useCallback(
    (event: MouseEvent | TouchEvent, node: Node) => {
      handleNodeDrag(event, node);
      endGesture();
      /*
       * Written where they let go, not on every frame of the drag, which
       * would be hundreds of writes for one gesture.
       */
      if (campaignId) {
        void saveGraphPosition({
          campaignId,
          entityId: node.id,
          x: node.position.x,
          y: node.position.y,
        });
      }
    },
    [handleNodeDrag, endGesture, campaignId],
  );

  useEffect(() => {
    setRenderedNodes(
      nodes.map((node) => {
        const held = pinned.current.get(node.id);
        return held ? { ...node, position: held } : node;
      }),
    );
  }, [nodes, setRenderedNodes]);

  useEffect(() => {
    setRenderedEdges(edges);
  }, [edges, setRenderedEdges]);

  /**
   * Reframe only when the map changes what it is *of*.
   *
   * Focus and hop count replace the subject, and the recomputed layout starts
   * near the origin — so a GM who had panned elsewhere would be left staring at
   * blank canvas. Category filters only subtract from the same map and renames
   * change nothing spatial, so neither disturbs the viewport.
   */
  const { fitView } = useReactFlow();
  /*
   * Which focus the viewport was last framed for, or null before the first.
   *
   * A boolean "have we framed yet" is not enough: React runs effects twice in
   * development, and the second run would take the branch below and refit a
   * view that had just been placed. Recording what was framed makes a repeat
   * run a no-op, which is what it should be.
   */
  const framedFor = useRef<string | null>(null);

  /*
   * React Flow measures nodes after it has mounted them, and framing before
   * that silently does nothing — there is nothing yet whose size it could
   * frame. This hook is how it says the measuring is done.
   */
  const measured = useNodesInitialized();

  useEffect(() => {
    const signature = `${focusId ?? ""}|${hops}`;

    if (framedFor.current === null) {
      /*
       * The opening frame waits for React Flow to have measured the nodes.
       *
       * It frames the map on the way in, which it always did — but by
       * accident: the layout was shifted to the canvas corner and claimed to
       * need no framing, and what actually sized the view was React's
       * development double-invoke of this effect falling through to the fit
       * below. Framing is now asked for, once, when there is something
       * measured to frame.
       */
      if (!measured) return;
      framedFor.current = signature;
      void fitView({ padding: 0.2, duration: 0 });
      return;
    }

    if (framedFor.current === signature) return;
    framedFor.current = signature;
    void fitView({ padding: 0.2, duration: 220 });
  }, [focusId, hops, measured, fitView]);

  const toggleType = useCallback((typeId: string) => {
    setHiddenTypes((prev) => {
      const next = new Set(prev);
      if (next.has(typeId)) next.delete(typeId);
      else next.add(typeId);
      return next;
    });
  }, []);

  if (entities.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-ink-faint">
        <p>The map is empty.</p>
        <p className="max-w-sm text-sm">
          Highlight a name while writing and create an entity from it. The graph
          builds itself from there.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-hair px-6 py-3">
        {entityTypes.map((type) => (
          <button
            key={type.id}
            type="button"
            onClick={() => toggleType(type.id)}
            aria-pressed={!hiddenTypes.has(type.id)}
            className={`rounded border px-2 py-0.5 text-xs transition-opacity ${
              hiddenTypes.has(type.id)
                ? "border-hair text-ink-faint opacity-50"
                : "border-strong text-ink-muted"
            }`}
          >
            {type.icon} {type.name}
          </button>
        ))}
        <label className="ml-auto flex items-center gap-2 text-xs text-ink-muted">
          <input
            type="checkbox"
            checked={showCoOccurrence}
            onChange={(e) => setShowCoOccurrence(e.target.checked)}
          />
          Suggested connections
        </label>
      </div>

      {/*
        Focus is its own row rather than another chip among the category
        filters. Hiding a category subtracts from the map; focusing replaces
        what the map is *of*, and reading as the same kind of control would
        make that hard to notice.
      */}
      <div className="flex flex-wrap items-center gap-2 border-b border-hair px-6 py-2 text-xs">
        <label className="flex items-center gap-2 text-ink-muted">
          Focus on
          <select
            value={focusId ?? ""}
            aria-label="Focus on an entity"
            onChange={(e) => setFocusId(e.target.value || null)}
            className="rounded border border-hair bg-surface px-2 py-1 text-xs text-ink-muted"
          >
            <option value="">the whole campaign</option>
            {entities
              .slice()
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
          </select>
        </label>

        {focusedEntity && (
          <>
            <span className="text-ink-faint">within</span>
            <div className="flex items-center gap-1">
              {[1, 2, 3].map((n) => (
                <button
                  key={n}
                  type="button"
                  data-testid={`hops-${n}`}
                  aria-pressed={hops === n}
                  onClick={() => setHops(n)}
                  className={`rounded border px-2 py-0.5 transition-colors ${
                    hops === n
                      ? "border-candle text-candle"
                      : "border-hair text-ink-faint hover:text-ink"
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
            <span className="text-ink-faint">
              {hops === 1 ? "hop" : "hops"}
            </span>

            {/* The count is the useful part: it says whether focusing
                actually narrowed anything. */}
            <span data-testid="focus-summary" className="text-ink-faint">
              · showing {visibleEntities.length} of {entities.length}
            </span>

            <button
              type="button"
              data-testid="clear-focus"
              onClick={() => setFocusId(null)}
              className="ml-auto rounded border border-hair px-2 py-0.5 text-ink-muted transition-colors hover:border-strong hover:text-ink"
            >
              Show the whole map
            </button>
          </>
        )}

        {/*
          Only offered once there is something to reset. A map nobody has
          rearranged has nothing stored, so the button would do nothing and
          would only raise the question of what it did.
        */}
        {placed.length > 0 && (
          <button
            type="button"
            data-testid="reset-layout"
            title="Put every node back where the layout would place it"
            onClick={() => void resetLayout()}
            className="ml-auto rounded border border-hair px-2 py-0.5 text-ink-faint transition-colors hover:border-strong hover:text-ink"
          >
            Reset layout
          </button>
        )}
      </div>

      <div className="relative flex-1">
        <GraphEdgeActionsProvider value={edgeActions}>
          <ReactFlow
            /**
             * Controlled, with React Flow's own change handlers wired up.
             *
             * React Flow measures each node and writes the result back through
             * `onNodesChange`; driving `nodes` as a controlled prop without that
             * handler means the measurement is discarded and every node stays
             * `visibility: hidden` forever. Passing the handler is what makes the
             * controlled form safe, and the nodes above also declare their own
             * width and height, so nothing depends on the measurement landing.
             *
             * This replaced a `key` that remounted the whole canvas whenever the
             * graph's contents changed — which threw away the GM's pan, zoom and
             * dragged nodes every time they renamed an entity or toggled a filter.
             */
            nodes={renderedNodes}
            edges={renderedEdges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDrag={handleNodeDrag}
            onNodeDragStop={handleNodeDragStop}
            onEdgesDelete={(deleted) => void handleEdgesDelete(deleted)}
            deleteKeyCode={["Delete", "Backspace"]}
            onConnectStart={beginGesture}
            onConnectEnd={endGesture}
            onConnect={handleConnect}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            /*
             * Loose, so a drag joins two entities whichever end the GM started
             * from. Strict would require them to leave a source and arrive at a
             * target, which is a distinction the map does not make: a
             * relationship here is between two entities, not from one to one.
             */
            connectionMode={ConnectionMode.Loose}
            /*
             * Raised from the default 20. This is how close the pointer has to
             * get before a connection snaps to a node, and the whole point of
             * the exercise is to stop asking for precision.
             */
            connectionRadius={60}
            minZoom={0.1}
            proOptions={{ hideAttribution: false }}
            /*
             * Only an actual click. A connection the GM started on the border
             * and abandoned, or a node they nudged, both end as a click on the
             * node — and navigating away from the map in the middle of drawing a
             * relationship is the worst possible answer to a near miss.
             */
            onNodeClick={(_event, node) => {
              if (gesturing.current) return;
              navigate({ kind: "entity", entityId: node.id });
            }}
          >
            <Background color="var(--border-hair)" gap={28} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </GraphEdgeActionsProvider>

        {undoable && (
          <UndoToast
            message={undoable.message}
            onUndo={() => {
              void undoable.restore();
              setUndoable(null);
            }}
            onDismiss={() => setUndoable(null)}
          />
        )}
      </div>

      {pending && (
        <ConnectEntitiesDialog
          sourceName={
            entities.find((e) => e.id === pending.source)?.name ?? "this entity"
          }
          targetName={
            entities.find((e) => e.id === pending.target)?.name ?? "that entity"
          }
          onClose={() => setPending(null)}
          onConfirm={(relationshipType) => {
            if (campaignId) {
              void createRelationship({
                campaignId,
                sourceEntityId: pending.source,
                targetEntityId: pending.target,
                relationshipType,
              });
            }
            setPending(null);
          }}
        />
      )}

      {editing && editingEdge && (
        <ConnectEntitiesDialog
          sourceName={editingEdge.sourceName}
          targetName={editingEdge.targetName}
          initialValue={editingEdge.label}
          onClose={() => setEditing(null)}
          onConfirm={(relationshipType) => {
            void updateRelationship(editing, { relationshipType });
            setEditing(null);
          }}
          onRemove={() => {
            void (async () => {
              const gone = await deleteRelationship(editing);
              if (gone) setUndoable(undoRemoval([gone]));
            })();
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * React Flow's imperative API is only reachable from inside a provider, and the
 * provider has to sit above the component that calls it — so the view proper is
 * `GraphViewInner`, and this is the seam that gives it `fitView`.
 */
export function GraphView({ focusEntityId }: GraphViewProps) {
  return (
    <ReactFlowProvider>
      <GraphViewInner focusEntityId={focusEntityId} />
    </ReactFlowProvider>
  );
}
