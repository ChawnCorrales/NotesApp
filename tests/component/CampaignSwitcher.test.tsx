/**
 * Moving between campaigns.
 *
 * The switcher is the only way to reach a campaign that is not the one
 * ensureCampaign picks, so these cover the whole path: see the list, choose
 * another, start a new one. The remembered choice is covered in the unit tests
 * for the storage module and the integration tests for ensureCampaign; what
 * matters here is that choosing actually moves the app.
 */

import { beforeEach, describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CampaignProvider, useCampaign } from "@/components/campaign-context";
import { CampaignSwitcher } from "@/components/CampaignSwitcher";
import { createCampaign } from "@/lib/db/db";
import { resetDatabase } from "../helpers/campaign";

beforeEach(async () => {
  await resetDatabase();
  window.localStorage.clear();
});

/** Stands in for the rest of the app, which reads the same context. */
function Probe() {
  const { campaign } = useCampaign();
  return <p data-testid="probe">{campaign?.name ?? "—"}</p>;
}

function renderSwitcher() {
  return render(
    <CampaignProvider>
      <CampaignSwitcher />
      <Probe />
    </CampaignProvider>,
  );
}

const toggle = () => screen.getByTestId("campaign-switcher");

describe("the campaign switcher", () => {
  it("names the campaign you are in", async () => {
    await createCampaign("The Hollow Crown");
    renderSwitcher();

    await waitFor(() => expect(toggle()).toHaveTextContent("The Hollow Crown"));
  });

  it("lists every campaign once opened", async () => {
    await createCampaign("First");
    await createCampaign("Second");
    renderSwitcher();
    await waitFor(() => expect(screen.getByTestId("probe")).not.toHaveTextContent("—"));

    await userEvent.click(toggle());

    const options = await screen.findAllByTestId("campaign-option");
    expect(options.map((o) => o.textContent)).toEqual(["First", "Second"]);
  });

  it("opens the campaign you choose", async () => {
    const first = await createCampaign("First");
    await createCampaign("Second");
    renderSwitcher();
    // Whichever opens first, choosing the other must move the app to it.
    await waitFor(() => expect(screen.getByTestId("probe")).not.toHaveTextContent("—"));
    const opened = screen.getByTestId("probe").textContent;
    const target = opened === "First" ? "Second" : "First";

    await userEvent.click(toggle());
    await userEvent.click(await screen.findByRole("button", { name: target }));

    await waitFor(() =>
      expect(screen.getByTestId("probe")).toHaveTextContent(target),
    );
    expect(first.id).toBeTruthy();
  });

  it("remembers the choice, so a reload does not undo it", async () => {
    await createCampaign("First");
    const second = await createCampaign("Second");
    renderSwitcher();
    await waitFor(() => expect(screen.getByTestId("probe")).not.toHaveTextContent("—"));

    await userEvent.click(toggle());
    await userEvent.click(await screen.findByRole("button", { name: "Second" }));

    await waitFor(() =>
      expect(window.localStorage.getItem("notesapp.current-campaign")).toBe(second.id),
    );
  });

  it("starts a new campaign and opens it", async () => {
    await createCampaign("First");
    renderSwitcher();
    await waitFor(() => expect(screen.getByTestId("probe")).toHaveTextContent("First"));

    await userEvent.click(toggle());
    await userEvent.click(screen.getByTestId("campaign-new"));

    // It arrives unnamed on purpose: the canon heading is where you name it.
    await waitFor(() =>
      expect(screen.getByTestId("probe")).toHaveTextContent("Untitled Campaign"),
    );
  });

  it("closes on Escape without changing campaign", async () => {
    await createCampaign("First");
    await createCampaign("Second");
    renderSwitcher();
    await waitFor(() => expect(screen.getByTestId("probe")).not.toHaveTextContent("—"));
    const before = screen.getByTestId("probe").textContent;

    await userEvent.click(toggle());
    expect(screen.getByTestId("campaign-list")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    await waitFor(() =>
      expect(screen.queryByTestId("campaign-list")).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("probe")).toHaveTextContent(before ?? "");
  });
});
