# The mind map

The graph of entities and the relationships between them. The view the GM
returns to between everything else, reachable from the top bar in its own tab.

## Sub-features

- Nodes per entity; a node leads back to its page.
- Relationships as edges, created by dragging from one node to another.
- Editing and removing a connection, including undo.
- Category filters hiding and restoring nodes.
- Focus: narrowing to a neighbourhood, with a hop control.
- Layout persistence — a moved node stays where it was put, across reloads.
- Resetting the arrangement, and undoing the reset.

## How to get to it (user POV)

The **Mind map** button in the top bar (`open-mind-map`) opens it in its own
tab rather than taking over the current one. An entity page or a Canon section
card can also open that entity's own neighbourhood.

## Driving it with Playwright

```ts
await page.getByTestId("open-mind-map").click();
// An empty campaign says so, in words:
await expect(page.getByText("The map is empty.")).toBeVisible();
```

Handles: `open-mind-map`, `show-in-mind-map`, `section-entity-map`,
`edge-label` (click to edit a connection, pre-filled),
`remove-relationship`, `undo-remove`, `reset-layout`, `focus-summary`,
`clear-focus`.

Dragging is the primary interaction: use `liftOnto` and `dragOnto` from
`tests/e2e/helpers.ts`. They exist because raw coordinate drags against
React Flow are unreliable.

## Gotchas

- **Never assert a node's position from `boundingBox()` immediately.** That is
  exactly what made `"a dragged node stays where the GM put it"` flaky. It was
  fixed by waiting for the settled transform and comparing the *stored*
  transform rather than screen coordinates. Compare what persisted, not what
  is on screen.
- **The middle of a node moves it; the edge connects it.** A drag from the
  wrong part of a node silently does the other thing.
- **Two relationships between the same pair must stay distinct.** Edge keys
  are `stated-${relationshipId}`, not the entity pair — keying on the pair
  collapsed both onto one React key and produced a duplicate-key error. A
  journey with two links between one pair is worth driving for that reason.
- `GraphView.tsx` is 1,051 lines with 32 hooks, the least maintainable file in
  the repo. Expect interactions here to be coupled; verify neighbouring
  behaviour (zoom, filters, focus) after changing any of it.
- Aliases must not produce a second node for one entity.
