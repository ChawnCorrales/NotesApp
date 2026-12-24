/**
 * Opening a campaign other than the one the app would choose for you.
 *
 * ensureCampaign falls back to pickCampaign, which picks whichever campaign
 * holds the most notes and entities. That heuristic exists because two
 * campaigns were once provisioned milliseconds apart and the app opened the
 * empty one while every note sat on disk — see campaign-provisioning.test.ts.
 *
 * It is also the thing most likely to break switching, because a campaign you
 * have just started is empty by definition and empty always loses the count.
 * These exist to keep an explicit choice winning over a good guess.
 */

import { beforeEach, describe, expect, it } from "vitest";
import { db, createCampaign, ensureCampaign, listCampaigns, newId } from "@/lib/db/db";
import { createNote } from "@/lib/services";
import { resetDatabase } from "../helpers/campaign";
import type { Campaign } from "@/lib/db/types";

beforeEach(async () => {
  await resetDatabase();
});

/** A campaign row written straight in, bypassing provisioning. */
async function seedCampaign(name: string): Promise<Campaign> {
  const now = Date.now();
  const campaign: Campaign = {
    id: newId(),
    name,
    description: "",
    themeId: "grimoire",
    createdAt: now,
    updatedAt: now,
  };
  await db.campaigns.add(campaign);
  return campaign;
}

describe("starting a campaign", () => {
  it("gives it the built-in categories", async () => {
    // Without these the canon opens empty and the create-entity dialog has
    // nothing to offer, so the campaign is unusable rather than merely new.
    const created = await createCampaign("The Hollow Crown");
    const types = await db.entityTypes.where("campaignId").equals(created.id).toArray();

    expect(types.length).toBeGreaterThan(0);
    expect(types.every((type) => type.isBuiltIn)).toBe(true);
  });

  it("keeps its categories separate from another campaign's", async () => {
    const first = await createCampaign("First");
    const second = await createCampaign("Second");

    const firstTypes = await db.entityTypes.where("campaignId").equals(first.id).toArray();
    const secondTypes = await db.entityTypes.where("campaignId").equals(second.id).toArray();

    expect(firstTypes).not.toHaveLength(0);
    expect(secondTypes).toHaveLength(firstTypes.length);
    expect(firstTypes.map((t) => t.id)).not.toEqual(secondTypes.map((t) => t.id));
  });

  it("falls back to a placeholder name rather than an empty one", async () => {
    const created = await createCampaign("   ");
    expect(created.name).toBe("Untitled Campaign");
  });
});

describe("choosing which campaign opens", () => {
  it("opens the one asked for, even when another holds more", async () => {
    // The whole point. The busy campaign wins pickCampaign every time; a
    // campaign just started has nothing in it at all.
    const busy = await seedCampaign("Last year's campaign");
    await createNote({ campaignId: busy.id, title: "Session 1" });
    await createNote({ campaignId: busy.id, title: "Session 2" });
    const fresh = await createCampaign("This year's campaign");

    const opened = await ensureCampaign(fresh.id);

    expect(opened.id).toBe(fresh.id);
  });

  it("falls back to the heuristic when the remembered campaign is gone", async () => {
    // Deleting the campaign you were last in must not strand the app on a
    // campaign that no longer exists.
    const busy = await seedCampaign("Still here");
    await createNote({ campaignId: busy.id, title: "Session 1" });

    const opened = await ensureCampaign("deleted-campaign-id");

    expect(opened.id).toBe(busy.id);
  });

  it("still guesses when nothing has been chosen", async () => {
    const quiet = await seedCampaign("Quiet");
    const busy = await seedCampaign("Busy");
    await createNote({ campaignId: busy.id, title: "Session 1" });

    const opened = await ensureCampaign();

    expect(opened.id).toBe(busy.id);
    expect(opened.id).not.toBe(quiet.id);
  });
});

describe("listing campaigns", () => {
  it("lists them oldest first, so the switcher does not reshuffle", async () => {
    const first = await createCampaign("First");
    const second = await createCampaign("Second");
    // Touching the older one must not move it: the list is for finding a
    // campaign, not for ranking them by recency.
    await db.campaigns.update(first.id, { updatedAt: Date.now() + 10_000 });

    const listed = await listCampaigns();

    expect(listed.map((c) => c.id)).toEqual([first.id, second.id]);
  });
});
