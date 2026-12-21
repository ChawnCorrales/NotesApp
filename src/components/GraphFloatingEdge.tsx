"use client";

import { useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  useInternalNode,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type InternalNode,
  type Node,
  type XYPosition,
} from "@xyflow/react";
import { useGraphEdgeActions } from "./graph-edge-context";

/**
 * An edge that attaches wherever the nodes happen to be, rather than to a
 * fixed dot.
 *
 * React Flow's built-in edges run handle to handle, and the default node
 * publishes one handle at top-centre and one at bottom-centre. So every link
 * left the bottom of its source and climbed into the top of its target, no
 * matter where the two sat — two entities side by side were joined by a line
 * that looped under and around. On a radial layout, where a node's neighbours
 * surround it, that is wrong for most of the map at once.
 *
 * This finds where the line between the two centres crosses each node's box
 * and draws between those points, so a link always meets the node face-on and
 * points at the thing it connects. The attachment follows the nodes as the GM
 * drags them.
 */

export type GraphEdgeData = {
  /** Absent on inferred edges, which stay unlabelled. */
  label?: string;
  kind: "stated" | "inferred";
  /** The record behind a stated edge; absent on inferred ones, which have none. */
  relationshipId?: string;
  /** This edge's place among the edges joining the same pair, and how many. */
  spreadIndex: number;
  spreadCount: number;
};

/** How far apart parallel edges are bowed, in pixels at the midpoint. */
const SPREAD = 38;

/** The visible grab dot, and the rather larger area that actually catches it. */
const GRIP_R = 5;
const GRIP_HIT_R = 14;

/**
 * How far along the line the grab dots sit, away from the node.
 *
 * Not on the endpoint itself, which is exactly where the node's border is —
 * and the border is now one big connection handle, in a layer painted above
 * the edges. A dot there is unreachable: every press on it lands on the handle
 * and starts a new connection instead.
 */
const GRIP_INSET = 26;

export type GraphFloatingEdgeType = Edge<GraphEdgeData, "floating">;

function centreOf(node: InternalNode<Node>): XYPosition {
  return {
    x: node.internals.positionAbsolute.x + sizeOf(node).w / 2,
    y: node.internals.positionAbsolute.y + sizeOf(node).h / 2,
  };
}

/**
 * Measured first, declared second. GraphView declares width and height
 * precisely because React Flow's measurement pass does not always land here,
 * and without the fallback the maths would collapse every node to a point.
 */
function sizeOf(node: InternalNode<Node>): { w: number; h: number } {
  return {
    w: node.measured.width ?? node.width ?? 0,
    h: node.measured.height ?? node.height ?? 0,
  };
}

/**
 * Where the ray from `node`'s centre toward `toward`'s centre leaves `node`'s
 * box.
 *
 * Scaling the direction vector until whichever component reaches the box's
 * half-extent first lands exactly on the perimeter, corner cases included.
 */
function perimeterPoint(
  node: InternalNode<Node>,
  toward: InternalNode<Node>,
): XYPosition {
  const { w, h } = sizeOf(node);
  const from = centreOf(node);
  const to = centreOf(toward);

  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return from;

  const half = { x: w / 2, y: h / 2 };
  const scale =
    1 / Math.max(Math.abs(dx) / (half.x || 1), Math.abs(dy) / (half.y || 1));

  return { x: from.x + dx * scale, y: from.y + dy * scale };
}

/**
 * A quadratic bow between the two points, bent sideways by `offset`.
 *
 * Quadratic rather than React Flow's bezier helper, whose control points are
 * pinned to the compass direction the edge leaves by. That is the right shape
 * for a flowchart, where edges leave a fixed side, and the wrong one here:
 * these endpoints move freely around the node, and a sideways bow is also what
 * lets parallel edges separate.
 *
 * An offset of zero is a straight line, which is what a single edge gets.
 */
function bow(
  from: XYPosition,
  to: XYPosition,
  offset: number,
): {
  path: string;
  control: XYPosition;
  length: number;
  labelX: number;
  labelY: number;
} {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;

  // The normal to the line, which is the direction to bow in.
  const nx = -dy / length;
  const ny = dx / length;

  // Doubled, because a quadratic curve only reaches halfway to its control
  // point: this puts the curve itself `offset` away at its midpoint.
  const control = {
    x: (from.x + to.x) / 2 + nx * offset * 2,
    y: (from.y + to.y) / 2 + ny * offset * 2,
  };

  return {
    path: `M${from.x},${from.y} Q${control.x},${control.y} ${to.x},${to.y}`,
    control,
    length,
    // The curve at t = 0.5.
    labelX: 0.25 * from.x + 0.5 * control.x + 0.25 * to.x,
    labelY: 0.25 * from.y + 0.5 * control.y + 0.25 * to.y,
  };
}

/** A point on the quadratic, so the dots sit on the line rather than beside it. */
function alongBow(
  from: XYPosition,
  control: XYPosition,
  to: XYPosition,
  t: number,
): XYPosition {
  const mt = 1 - t;
  return {
    x: mt * mt * from.x + 2 * mt * t * control.x + t * t * to.x,
    y: mt * mt * from.y + 2 * mt * t * control.y + t * t * to.y,
  };
}

export function GraphFloatingEdge({
  id,
  source,
  target,
  markerEnd,
  style,
  data,
  selected,
}: EdgeProps<GraphFloatingEdgeType>) {
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  const actions = useGraphEdgeActions();
  const relationshipId = data?.relationshipId;
  const { screenToFlowPosition, getNodes } = useReactFlow();

  /** Where the dragged end currently is, while it is being dragged. */
  const [held, setHeld] = useState<{
    end: "source" | "target";
    at: XYPosition;
  } | null>(null);

  // Mid-delete, or before a node is in the store, there is nothing to join.
  if (!sourceNode || !targetNode) return null;

  const from = perimeterPoint(sourceNode, targetNode);
  const to = perimeterPoint(targetNode, sourceNode);

  /*
   * Centred on zero, so a lone edge runs straight and a pair splits evenly
   * either side rather than one staying put and the rest drifting off.
   */
  const count = data?.spreadCount ?? 1;
  const place = (data?.spreadIndex ?? 0) - (count - 1) / 2;

  /*
   * Which way round the GM happened to draw this one must not decide which
   * side it bows to.
   *
   * `bow` works from the normal of target minus source, and that normal flips
   * when the two ends swap. So drawing A to B and then B to A put both edges on
   * the same side of the line — the same curve traced backwards, one exactly
   * on top of the other, labels included. All the GM saw was their first line
   * bending away for no reason.
   *
   * Sorting the pair gives every edge between the same two entities one shared
   * sense of "left", whichever end it was drawn from. It matches the ordering
   * GraphView counts them with.
   */
  const handedness = source > target ? -1 : 1;
  const offset = place * SPREAD * handedness;

  /*
   * The held end follows the pointer, so the line itself is the preview. A
   * separate ghost line would mean two things on screen claiming to be the
   * same relationship.
   */
  const drawnFrom = held?.end === "source" ? held.at : from;
  const drawnTo = held?.end === "target" ? held.at : to;

  // Straightened while dragging: a bow computed against a moving end reads as
  // the line writhing rather than following.
  const { path, labelX, labelY, control, length } = bow(
    drawnFrom,
    drawnTo,
    held ? 0 : offset,
  );

  /*
   * Clamped, so on a short line the two dots cannot cross over each other or
   * pile up in the middle.
   */
  const gripT = Math.min(0.32, Math.max(0.06, GRIP_INSET / length));

  /** The entity under a point, if the point is inside one. */
  function entityAt(at: XYPosition): string | null {
    for (const node of getNodes()) {
      const w = node.measured?.width ?? node.width ?? 0;
      const h = node.measured?.height ?? node.height ?? 0;
      if (
        at.x >= node.position.x &&
        at.x <= node.position.x + w &&
        at.y >= node.position.y &&
        at.y <= node.position.y + h
      ) {
        return node.id;
      }
    }
    return null;
  }

  function grab(end: "source" | "target") {
    return (event: ReactPointerEvent<SVGCircleElement>) => {
      if (!relationshipId || !actions) return;
      // React Flow would otherwise read this as a pan or a node drag.
      event.stopPropagation();
      event.preventDefault();

      /*
       * Listened for on the window, not on the dot.
       *
       * The dot is only rendered while the line is selected, and the drag can
       * take the selection with it — at which point a listener living on the
       * dot would vanish mid-gesture and the drop would never be seen. The
       * window outlives the thing being dragged.
       */
      const move = (e: PointerEvent) => {
        setHeld({
          end,
          at: screenToFlowPosition({ x: e.clientX, y: e.clientY }),
        });
      };

      const up = (e: PointerEvent) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        setHeld(null);

        const at = screenToFlowPosition({ x: e.clientX, y: e.clientY });
        const dropped = entityAt(at);
        const otherEnd = end === "source" ? target : source;
        // Dropped on nothing, back where it started, or onto the far end,
        // which would be a relationship from an entity to itself.
        if (!dropped || dropped === otherEnd) return;
        actions.repointRelationship(relationshipId, end, dropped);
      };

      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    };
  }

  /*
   * Offered only on a selected line. Every edge showing grab dots at all times
   * would speckle the map, and selecting is already how a GM says which line
   * they mean before pressing Delete.
   */
  const grips = (selected || held !== null) && relationshipId && actions;

  return (
    <>
      {/*
        Thickened rather than recoloured when selected. The colour already
        carries meaning here — solid candle for what the GM stated, dashed grey
        for what the notes merely imply — and a selected edge is still both of
        those things.
      */}
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={selected ? { ...style, strokeWidth: 3 } : style}
      />

      {grips
        ? (
            [
              {
                end: "source" as const,
                at: alongBow(drawnFrom, control, drawnTo, gripT),
              },
              {
                end: "target" as const,
                at: alongBow(drawnFrom, control, drawnTo, 1 - gripT),
              },
            ]
          ).map(({ end, at }) => (
            <g key={end} className="nopan nodrag">
              {/*
                Invisible, and much bigger than it looks: the dot is the
                signal, this is the target.

                `pointerEvents` is set here because React Flow gives every edge
                `pointer-events: visibleStroke`, which hit-tests the stroke and
                nothing else. A circle that is all fill and no stroke is
                untouchable under that rule.
              */}
              <circle
                cx={at.x}
                cy={at.y}
                r={GRIP_HIT_R}
                fill="transparent"
                pointerEvents="all"
                style={{ cursor: "grab" }}
                data-testid={`edge-grip-${end}`}
                onPointerDown={grab(end)}
              />
              <circle
                cx={at.x}
                cy={at.y}
                r={GRIP_R}
                fill="var(--bg-raised)"
                stroke="var(--accent-candle)"
                strokeWidth={2}
                pointerEvents="none"
              />
            </g>
          ))
        : null}

      {/*
        Rendered as HTML rather than an SVG <text>, which is what let the old
        label be styled with `fill`. Real CSS means the label reads against the
        canvas at any zoom, and picks up the theme tokens the rest of the app
        uses.
      */}
      {data?.label ? (
        <EdgeLabelRenderer>
          <div
            className="pointer-events-none absolute"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
          >
            {/*
              The words on the line are where a GM looks to correct them, so
              they are the way in rather than a menu somewhere else. Inferred
              edges have no label and nothing to edit.
            */}
            {relationshipId && actions ? (
              <button
                type="button"
                data-testid="edge-label"
                title="Rename or remove this connection"
                onClick={() => actions.editRelationship(relationshipId)}
                className="pointer-events-auto cursor-pointer rounded bg-surface px-1 text-[10px] text-ink-muted transition-colors hover:text-ink"
              >
                {data.label}
              </button>
            ) : (
              <span className="rounded bg-surface px-1 text-[10px] text-ink-muted">
                {data.label}
              </span>
            )}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
