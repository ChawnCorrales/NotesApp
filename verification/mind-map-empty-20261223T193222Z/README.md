# Proof: the mind map opens in its own tab, and an empty map explains itself

Run: 20261223T193222Z (UTC). Branch: verify-skill. Driver: browser pane.
Journey: features/mind-map.md — "How to get to it" + "the empty graph explains itself".

## Steps
1. Launch: preview_start {name: "notesapp"} -> port 3000.
2. Doctor: shell rendered (menubar, sidebar, Mind map button present).
3. Drive: clicked the top-bar "Mind map" button.
4. Observe: 02-map-open.jpg

## What the evidence shows
- Two tabs in the bar ("Campaign canon" and "Mind map"): the map opened in a
  tab of its own rather than taking over the one already open. That is the
  behaviour the top-bar button was built for.
- "The map is empty." with its explanation, which is the empty-graph journey.

## Not proven by this run
The persistence claims in features/mind-map.md. Node layout surviving a reload
needs entities to exist first; this campaign is empty. That journey is covered
by graph.spec.ts and has not been driven by hand here.
