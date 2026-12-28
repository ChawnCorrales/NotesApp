/**
 * Choosing what the next campaign inherits.
 *
 * The defaults carry the weight here. A GM forking a campaign is usually
 * starting a sequel, and the thing they least want is the finished story's
 * notes burying the handful of entities that still matter — so the world comes
 * and the notes do not, until they say otherwise.
 */

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ForkCampaignDialog } from "@/components/ForkCampaignDialog";

function renderDialog(onFork = vi.fn().mockResolvedValue(undefined)) {
  const onClose = vi.fn();
  render(
    <ForkCampaignDialog
      sourceName="Last year's campaign"
      onFork={onFork}
      onClose={onClose}
    />,
  );
  return { onFork, onClose };
}

const box = (key: string) => screen.getByTestId(`fork-${key}`) as HTMLInputElement;

describe("the fork dialog", () => {
  it("carries the world but not the finished story by default", async () => {
    renderDialog();

    expect(box("entities").checked).toBe(true);
    expect(box("learned").checked).toBe(true);
    expect(box("collections").checked).toBe(true);
    expect(box("notes").checked).toBe(false);
  });

  it("names the campaign it is forking from", () => {
    renderDialog();
    expect(screen.getByText(/Last year's campaign/)).toBeInTheDocument();
  });

  it("passes the name and the selection through", async () => {
    const { onFork } = renderDialog();

    await userEvent.type(screen.getByTestId("fork-name"), "The Hollow Crown");
    await userEvent.click(box("notes"));
    await userEvent.click(screen.getByTestId("fork-confirm"));

    expect(onFork).toHaveBeenCalledWith("The Hollow Crown", {
      entities: true,
      learned: true,
      collections: true,
      notes: true,
    });
  });

  it("lets everything be unticked, which is the categories alone", async () => {
    // A legitimate choice: a clean campaign that still looks like this GM's,
    // with their renamed sections and hidden ones intact.
    const { onFork } = renderDialog();

    await userEvent.click(box("entities"));
    await userEvent.click(box("learned"));
    await userEvent.click(box("collections"));
    await userEvent.click(screen.getByTestId("fork-confirm"));

    expect(onFork).toHaveBeenCalledWith("", {
      entities: false,
      learned: false,
      collections: false,
      notes: false,
    });
  });

  it("warns when notes would arrive with nothing linked in them", async () => {
    renderDialog();
    expect(screen.queryByText(/keep their words/)).not.toBeInTheDocument();

    await userEvent.click(box("notes"));
    await userEvent.click(box("entities"));

    expect(screen.getByText(/keep their words/)).toBeInTheDocument();
  });

  it("does not claim the transient-notice role for that warning", async () => {
    // role="status" is this app's "something just happened" channel, which the
    // e2e suite reads. Standing advice beside a checkbox is not that.
    renderDialog();
    await userEvent.click(box("notes"));
    await userEvent.click(box("entities"));

    expect(screen.queryAllByRole("status")).toHaveLength(0);
  });

  it("closes on Escape without forking", async () => {
    const { onFork, onClose } = renderDialog();

    await userEvent.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalled();
    expect(onFork).not.toHaveBeenCalled();
  });

  it("does not fork twice when the button is pressed twice", async () => {
    // Copying a campaign is not instant, and two copies is a mess to undo.
    let release: (() => void) | undefined;
    const onFork = vi.fn(
      () => new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    renderDialog(onFork);

    await userEvent.click(screen.getByTestId("fork-confirm"));
    await userEvent.click(screen.getByTestId("fork-confirm"));

    expect(onFork).toHaveBeenCalledTimes(1);
    release?.();
  });
});
