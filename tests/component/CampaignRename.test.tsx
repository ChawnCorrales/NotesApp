/**
 * Renaming the campaign from the heading you are already looking at.
 *
 * The service test covers what gets stored. What matters here is that the new
 * name reaches the rest of the app: the campaign used to be loaded once into
 * state by CampaignProvider, so a rename wrote to Dexie and left the sidebar
 * header and the canon heading showing the old name until a reload. The probe
 * below stands in for every other consumer of that context.
 */

import { beforeEach, describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CampaignProvider, useCampaign } from "@/components/campaign-context";
import { NavigationProvider } from "@/components/navigation-context";
import { CampaignCanon } from "@/components/CampaignCanon";
import { getCampaign } from "@/lib/services";
import { createTestCampaign, resetDatabase, type TestCampaign } from "../helpers/campaign";

let fixture: TestCampaign;

beforeEach(async () => {
  await resetDatabase();
  fixture = await createTestCampaign();
});

/** Any other component reading the campaign — the sidebar header, in practice. */
function NameProbe() {
  const { campaign } = useCampaign();
  return <p data-testid="probe">{campaign?.name ?? "—"}</p>;
}

function renderCanon() {
  return render(
    <CampaignProvider>
      <NavigationProvider>
        <CampaignCanon onQuickNote={() => {}} />
        <NameProbe />
      </NavigationProvider>
    </CampaignProvider>,
  );
}

const field = () => screen.getByTestId("campaign-name") as HTMLInputElement;

describe("renaming the campaign", () => {
  it("renames it from the heading, with no dialog to find first", async () => {
    renderCanon();
    await waitFor(() => expect(field().value).toBe(fixture.campaign.name));

    await userEvent.clear(field());
    await userEvent.type(field(), "The Hollow Crown");

    await waitFor(async () => {
      expect(await getCampaign(fixture.campaign.id).then((c) => c?.name)).toBe(
        "The Hollow Crown",
      );
    });
  });

  it("shows the new name everywhere else without a reload", async () => {
    // The whole reason CampaignProvider reads the row live rather than keeping
    // the snapshot ensureCampaign handed it.
    renderCanon();
    await waitFor(() => expect(field().value).toBe(fixture.campaign.name));

    await userEvent.clear(field());
    await userEvent.type(field(), "The Hollow Crown");

    await waitFor(() =>
      expect(screen.getByTestId("probe").textContent).toBe("The Hollow Crown"),
    );
  });

  it("puts the stored name back when the field is left blank", async () => {
    // A blank write is refused, so without this the GM would be left looking
    // at an empty heading while the campaign still had its old name.
    renderCanon();
    await waitFor(() => expect(field().value).toBe(fixture.campaign.name));

    await userEvent.clear(field());
    expect(field().value).toBe("");

    await userEvent.tab();

    await waitFor(() => expect(field().value).toBe(fixture.campaign.name));
    expect(await getCampaign(fixture.campaign.id).then((c) => c?.name)).toBe(
      fixture.campaign.name,
    );
  });
});
