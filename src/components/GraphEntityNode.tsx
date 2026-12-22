"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";

/**
 * How wide the connectable border is, in pixels.
 *
 * The node is one big handle with the label laid on top of it, so this is
 * simply how far the label is inset — whatever the label does not cover is
 * exposed handle. Wide enough to hit without aiming; narrow enough that the
 * middle of the node is still comfortably the label.
 */
export const NODE_RING = 9;

export type GraphEntityNodeData = {
  label: string;
  /** The entity type's colour, which the border carries. */
  color: string;
};

export type GraphEntityNodeType = Node<GraphEntityNodeData, "entity">;

/**
 * An entity on the map, connectable from anywhere along its border.
 *
 * React Flow's default node publishes a 6px dot at top-centre and another at
 * bottom-centre, and `pointer-events` is off everywhere else. At the map's
 * minimum zoom of 0.1 that dot is sub-pixel. The gesture worked — the e2e test
 * drives it from the handle's measured centre — but no hand can land on it,
 * which is why dragging between nodes read as doing nothing at all.
 *
 * So the handle is the whole node, and the label sits over its middle. The
 * border is left exposed, which makes the geometry do the explaining: grab the
 * middle and you move the node, grab the edge and you draw a relationship.
 * Both gestures keep the whole mousedown they had before, which the
 * alternatives — a modifier key, a mode toggle — would each have taken from
 * one of them.
 */
export function GraphEntityNode({ data }: NodeProps<GraphEntityNodeType>) {
  return (
    <>
      <Handle
        type="source"
        /*
         * `position` still has to be given, but it is overridden below. React
         * Flow uses it to pick the `.react-flow__handle-top` rule, whose
         * `left: 50%` and `translate(-50%, -50%)` would otherwise shrink this
         * back to a dot at the top edge.
         *
         * One handle, not a source and a target pair: ConnectionMode.Loose on
         * the canvas lets either end of a drag be either role, so a second
         * stacked handle would only compete for the same pixels.
         */
        position={Position.Top}
        style={{
          top: 0,
          left: 0,
          width: "100%",
          height: "100%",
          minWidth: 0,
          minHeight: 0,
          transform: "none",
          borderRadius: 6,
          background: "var(--bg-raised)",
          border: `1px solid ${data.color}`,
        }}
      />

      {/*
        Painted over the handle by document order. Dragging it falls through to
        React Flow's own node drag, because the handle is a sibling rather than
        an ancestor — nothing here intercepts the event.
      */}
      <div
        className="absolute flex cursor-grab items-center justify-center overflow-hidden whitespace-nowrap text-[12px] text-ink"
        style={{ inset: NODE_RING }}
      >
        {data.label}
      </div>
    </>
  );
}
