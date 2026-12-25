/**
 * What happens to open tabs when the campaign changes.
 *
 * Tabs hold ids — a note, an entity, a section — and every one of those belongs
 * to a campaign. Switching campaigns used to swap the data beneath them and
 * leave the tabs alone, so the screen kept showing the campaign just left: an
 * entity page reporting "Mentioned in 0 notes" with its relationship pointing
 * at "Unknown". Nothing was actually damaged, which is the worst part — it
 * reads exactly like the campaign has eaten itself, and the only way to find
 * out otherwise is to reload.
 *
 * Found by forking a campaign and looking at the result, which is a switch; it
 * reproduces just as well with two campaigns and no fork involved.
 */

import { beforeEach, describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CampaignProvider, useCampaign } from "@/components/campaign-context";
import { NavigationProvider, useNavigation } from "@/components/navigation-context";
import { createCampaign } from "@/lib/db/db";
import { writeCurrentCampaign } from "@/lib/storage/current-campaign";
import type { Campaign } from "@/lib/db/types";
import { createTestCampaign, resetDatabase, type TestCampaign } from "../helpers/campaign";

let fixture: TestCampaign;
let other: Campaign;

beforeEach(async () => {
  await resetDatabase();
  fixture = await createTestCampaign();
  other = await createCampaign("The Other One");
  // Which campaign the provider opens unaided depends on how much each holds,
  // and these two are nearly empty. Say which, the same way the app does.
  writeCurrentCampaign(fixture.campaign.id);
});

/**
 * Stands in for the app: shows which view is open and how many tabs there are,
 * and offers the two switches worth testing.
 */
function Probe() {
  const { current, tabs, navigate, openInNewTab } = useNavigation();
  const { campaign, switchCampaign } = useCampaign();
  return (
    <div>
      <p data-testid="view">{current.kind}</p>
      <p data-testid="tab-count">{tabs.length}</p>
      <p data-testid="campaign">{campaign?.name ?? "—"}</p>
      <button onClick={() => navigate({ kind: "entity", entityId: "an-entity" })}>
        open entity
      </button>
      <button onClick={() => openInNewTab({ kind: "note", noteId: "a-note" })}>
        open note in new tab
      </button>
      <button onClick={() => switchCampaign(other.id)}>switch away</button>
      <button onClick={() => campaign && switchCampaign(campaign.id)}>
        choose the same one
      </button>
    </div>
  );
}

function renderApp() {
  return render(
    <CampaignProvider>
      <NavigationProvider>
        <Probe />
      </NavigationProvider>
    </CampaignProvider>,
  );
}

const view = () => screen.getByTestId("view").textContent;
const tabCount = () => screen.getByTestId("tab-count").textContent;

/** Waits for the provider to settle on a campaign before touching anything. */
async function ready(name: string) {
  await waitFor(() => expect(screen.getByTestId("campaign").textContent).toBe(name));
}

describe("switching campaigns, with tabs open", () => {
  it("does not leave the previous campaign's entity on screen", async () => {
    renderApp();
    await ready(fixture.campaign.name);

    await userEvent.click(screen.getByText("open entity"));
    expect(view()).toBe("entity");

    await userEvent.click(screen.getByText("switch away"));

    await waitFor(() => expect(screen.getByTestId("campaign").textContent).toBe(
      "The Other One",
    ));
    // The entity belonged to the campaign just left. Showing it against the new
    // one is what produced "Mentioned in 0 notes" and a relationship to
    // "Unknown".
    await waitFor(() => expect(view()).toBe("canon"));
  });

  it("closes the other tabs too, not just the one in front", async () => {
    renderApp();
    await ready(fixture.campaign.name);

    await userEvent.click(screen.getByText("open note in new tab"));
    await waitFor(() => expect(tabCount()).toBe("2"));

    await userEvent.click(screen.getByText("switch away"));

    // A background tab holding a note from the old campaign is the same bug,
    // only waiting until you click it.
    await waitFor(() => expect(tabCount()).toBe("1"));
  });

  it("leaves the tabs alone when the campaign chosen is the one already open", async () => {
    renderApp();
    await ready(fixture.campaign.name);

    await userEvent.click(screen.getByText("open entity"));
    expect(view()).toBe("entity");

    // The switcher records the choice even when it is the campaign already
    // open, so that a reload lands there rather than on whichever the
    // provisioning picks. That must not cost the GM their tabs.
    await userEvent.click(screen.getByText("choose the same one"));

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(view()).toBe("entity");
    expect(tabCount()).toBe("1");
  });
});
