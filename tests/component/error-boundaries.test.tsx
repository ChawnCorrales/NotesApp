/**
 * A broken pane must not cost the GM the whole app (STATE-OF-THE-APP §4).
 *
 * The failure these protect against is specific: one thrown render used to
 * give a white screen, and to someone whose campaign exists only in this
 * browser a white screen reads as "I have lost everything". So what matters
 * is not that an error is caught but that the surrounding app survives it and
 * the message says the data is intact.
 */

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PaneBoundary } from "@/components/PaneBoundary";

/** Throws on demand, so a retry can be made to succeed. */
function Boom({ explode }: { explode: { current: boolean } }) {
  if (explode.current) throw new Error("the map could not be drawn");
  return <p>the pane rendered</p>;
}

describe("the pane error boundary", () => {
  it("replaces only the broken pane, naming what the GM opened", async () => {
    // React logs caught render errors; silence it so a passing run is quiet.
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <div>
        <nav>the sidebar</nav>
        <PaneBoundary label="The mind map">
          <Boom explode={{ current: true }} />
        </PaneBoundary>
      </div>,
    );

    expect(await screen.findByTestId("pane-error")).toBeTruthy();
    expect(screen.getByText(/The mind map could not be displayed/)).toBeTruthy();

    // The point of the whole exercise: everything around it is still there.
    expect(screen.getByText("the sidebar")).toBeTruthy();

    quiet.mockRestore();
  });

  it("tells the GM their work is intact rather than leaving them to guess", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <PaneBoundary label="This note">
        <Boom explode={{ current: true }} />
      </PaneBoundary>,
    );

    expect(await screen.findByText(/nothing has been lost/i)).toBeTruthy();
    quiet.mockRestore();
  });

  it("recovers when the cause has passed", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const explode = { current: true };

    render(
      <PaneBoundary label="The mind map">
        <Boom explode={explode} />
      </PaneBoundary>,
    );
    expect(await screen.findByTestId("pane-error")).toBeTruthy();

    // A transient cause — a half-written record, a race — is the common case,
    // so the retry has to actually re-render rather than only clear the error.
    explode.current = false;
    await userEvent.click(screen.getByTestId("pane-error-retry"));

    expect(await screen.findByText("the pane rendered")).toBeTruthy();
    quiet.mockRestore();
  });
});
