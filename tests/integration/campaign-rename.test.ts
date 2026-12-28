/**
 * Naming the campaign (STATE-OF-THE-APP §3).
 *
 * Every install was called "Untitled Campaign", which reads as unfinished the
 * moment anyone else sees it. The rename itself is small; what these protect
 * is the one rule that is not obvious — a blank name is refused rather than
 * stored, because the name is the sidebar header and the canon heading, and
 * an empty one leaves the GM with blank chrome and no way back to what it
 * used to say.
 */

import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db/db";
import { getCampaign, renameCampaign } from "@/lib/services";
import { createTestCampaign, resetDatabase, type TestCampaign } from "../helpers/campaign";

let fixture: TestCampaign;

beforeEach(async () => {
  await resetDatabase();
  fixture = await createTestCampaign();
});

const nameOf = async () => (await getCampaign(fixture.campaign.id))?.name;

describe("renaming a campaign", () => {
  it("stores the new name", async () => {
    await renameCampaign(fixture.campaign.id, "The Hollow Crown");
    expect(await nameOf()).toBe("The Hollow Crown");
  });

  it("trims surrounding whitespace", async () => {
    // A name pasted from elsewhere arrives with spaces more often than not,
    // and the untrimmed version sorts and exports differently.
    await renameCampaign(fixture.campaign.id, "  The Hollow Crown  ");
    expect(await nameOf()).toBe("The Hollow Crown");
  });

  it("refuses a blank name rather than storing one", async () => {
    await renameCampaign(fixture.campaign.id, "The Hollow Crown");
    await renameCampaign(fixture.campaign.id, "");
    expect(await nameOf()).toBe("The Hollow Crown");
  });

  it("refuses a name that is only whitespace", async () => {
    await renameCampaign(fixture.campaign.id, "The Hollow Crown");
    await renameCampaign(fixture.campaign.id, "    ");
    expect(await nameOf()).toBe("The Hollow Crown");
  });

  it("records that the campaign changed", async () => {
    // The campaign row carries updatedAt, and ensureCampaign uses it to pick
    // between campaigns. A rename that left it stale would be invisible to
    // anything deciding which campaign is current.
    const before = (await getCampaign(fixture.campaign.id))!.updatedAt;
    await db.campaigns.update(fixture.campaign.id, { updatedAt: before - 10_000 });

    await renameCampaign(fixture.campaign.id, "The Hollow Crown");

    expect((await getCampaign(fixture.campaign.id))!.updatedAt).toBeGreaterThan(
      before - 10_000,
    );
  });

  it("leaves a campaign it cannot find alone", async () => {
    await renameCampaign("no-such-campaign", "The Hollow Crown");
    expect(await nameOf()).toBe(fixture.campaign.name);
  });
});
