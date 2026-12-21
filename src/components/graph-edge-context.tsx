"use client";

/**
 * What an edge on the map can ask the map to do.
 *
 * A context rather than callbacks on each edge's `data`: React Flow compares
 * edges to decide what to re-render, and a function rebuilt with the edge
 * object would make every edge look changed on every render of GraphView.
 */

import { createContext, useContext } from "react";

export interface GraphEdgeActions {
  /** Opens the dialog that renames or removes this relationship. */
  editRelationship: (relationshipId: string) => void;
  /**
   * Moves one end of a relationship onto a different entity.
   *
   * `end` is which end was dragged, not which entity it came from: a GM
   * correcting a line pulls the wrong end off and drops it somewhere else,
   * and whether that end happens to be the source or the target is an
   * accident of which way they drew it in the first place.
   */
  repointRelationship: (
    relationshipId: string,
    end: "source" | "target",
    entityId: string,
  ) => void;
}

const GraphEdgeContext = createContext<GraphEdgeActions | null>(null);

export const GraphEdgeActionsProvider = GraphEdgeContext.Provider;

/**
 * Null outside a map — an edge rendered without a provider simply shows its
 * label rather than offering to edit it.
 */
export function useGraphEdgeActions(): GraphEdgeActions | null {
  return useContext(GraphEdgeContext);
}
