/**
 * Carrying a world into the next campaign.
 *
 * The group stays together when the campaign ends, so the NPCs, places and
 * factions should outlive the story that produced them. A fork copies rather
 * than shares, and these exist mostly to hold that line: every copied row needs
 * an id of its own, or editing the sequel silently rewrites the campaign that
 * is supposed to be finished.
 *
 * The rest is reference integrity. Copying half a graph is easy; copying it so
 * that nothing points at a row that did not come is the part worth testing.
 */

import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db/db";
import {
  addToCollection,
  createCollection,
  createEntity,
  createFolder,
  createNote,
  createRelationship,
  trashNote,
  forkCampaign,
  renameEntity,
  FORK_EVERYTHING,
  FORK_THE_WORLD,
} from "@/lib/services";
import { createTestCampaign, resetDatabase, type TestCampaign } from "../helpers/campaign";

let source: TestCampaign;

beforeEach(async () => {
  await resetDatabase();
  source = await createTestCampaign();
});

/** The category ids of a campaign, for checking entities point at its own. */
async function typeIdsOf(campaignId: string): Promise<string[]> {
  const types = await db.entityTypes.where("campaignId").equals(campaignId).toArray();
  return types.map((type) => type.id);
}

async function entitiesOf(campaignId: string) {
  return db.entities.where("campaignId").equals(campaignId).toArray();
}

async function notesOf(campaignId: string) {
  return db.notes.where("campaignId").equals(campaignId).toArray();
}

describe("forking a campaign", () => {
  it("names the new campaign and leaves the old one alone", async () => {
    const fork = await forkCampaign(source.campaign.id, "The Hollow Crown", FORK_THE_WORLD);

    expect(fork.name).toBe("The Hollow Crown");
    expect(fork.id).not.toBe(source.campaign.id);
    expect((await db.campaigns.get(source.campaign.id))?.name).toBe(
      source.campaign.name,
    );
  });

  it("carries the categories, so the canon has its sections", async () => {
    const fork = await forkCampaign(source.campaign.id, "Sequel", FORK_THE_WORLD);

    const sourceTypes = await typeIdsOf(source.campaign.id);
    const forkTypes = await typeIdsOf(fork.id);

    expect(forkTypes).toHaveLength(sourceTypes.length);
    // Ids of their own, or renaming a section in the sequel renames it in the
    // campaign that is meant to be finished.
    expect(forkTypes.some((id) => sourceTypes.includes(id))).toBe(false);
  });

  it("refuses to fork a campaign that is not there", async () => {
    await expect(
      forkCampaign("no-such-campaign", "Sequel", FORK_THE_WORLD),
    ).rejects.toThrow();
  });
});

describe("what the selection carries", () => {
  it("carries entities and points them at the new categories", async () => {
    const type = (await db.entityTypes.where("campaignId").equals(source.campaign.id).first())!;
    await createEntity({
      campaignId: source.campaign.id,
      name: "Marrow",
      entityTypeId: type.id,
    });

    const fork = await forkCampaign(source.campaign.id, "Sequel", FORK_THE_WORLD);

    const copied = await entitiesOf(fork.id);
    const forkTypes = await typeIdsOf(fork.id);
    expect(copied.map((e) => e.name)).toContain("Marrow");
    // An entity still pointing at the source's category would read its name
    // from a campaign the GM is no longer in.
    expect(forkTypes).toContain(copied[0].entityTypeId);
  });

  it("leaves the session notes behind when asked for the world only", async () => {
    await createNote({ campaignId: source.campaign.id, title: "Session 1" });

    const fork = await forkCampaign(source.campaign.id, "Sequel", FORK_THE_WORLD);

    expect(await notesOf(fork.id)).toHaveLength(0);
    // And the originals are still where they were.
    expect(await notesOf(source.campaign.id)).toHaveLength(1);
  });

  it("carries the notes when asked for everything", async () => {
    await createNote({ campaignId: source.campaign.id, title: "Session 1" });

    const fork = await forkCampaign(source.campaign.id, "Sequel", FORK_EVERYTHING);

    const copied = await notesOf(fork.id);
    expect(copied.map((n) => n.title)).toEqual(["Session 1"]);
    expect(copied[0].id).not.toBe((await notesOf(source.campaign.id))[0].id);
  });

  it("does not carry the trash", async () => {
    // What the GM already threw away is not part of the world they are
    // carrying forward.
    //
    // trashNote, not deleteNote: the latter removes the row outright, so there
    // would be nothing left for the fork to filter and this would pass however
    // the fork behaved. Mutating the filter away is what exposed that.
    const kept = await createNote({ campaignId: source.campaign.id, title: "Kept" });
    const binned = await createNote({ campaignId: source.campaign.id, title: "Binned" });
    await trashNote(binned.id);

    const fork = await forkCampaign(source.campaign.id, "Sequel", FORK_EVERYTHING);

    const copied = await notesOf(fork.id);
    expect(copied.map((n) => n.title)).toEqual(["Kept"]);
    expect(kept.id).toBeTruthy();
  });

  it("keeps the folder a note was in", async () => {
    const parent = await createFolder(source.campaign.id, "Arc One");
    const child = await createFolder(source.campaign.id, "Sessions", parent.id);
    await createNote({
      campaignId: source.campaign.id,
      title: "Session 1",
      folderId: child.id,
    });

    const fork = await forkCampaign(source.campaign.id, "Sequel", FORK_EVERYTHING);

    const folders = await db.folders.where("campaignId").equals(fork.id).toArray();
    const copiedChild = folders.find((f) => f.name === "Sessions")!;
    const copiedParent = folders.find((f) => f.name === "Arc One")!;
    // The hierarchy has to be rebuilt against the copies, not left pointing at
    // the source's folders.
    expect(copiedChild.parentFolderId).toBe(copiedParent.id);
    expect(copiedChild.parentFolderId).not.toBe(parent.id);

    const note = (await notesOf(fork.id))[0];
    expect(note.folderId).toBe(copiedChild.id);
  });
});

describe("references that cannot survive the selection", () => {
  it("drops mentions when the notes stay behind", async () => {
    const type = (await db.entityTypes.where("campaignId").equals(source.campaign.id).first())!;
    const entity = await createEntity({
      campaignId: source.campaign.id,
      name: "Marrow",
      entityTypeId: type.id,
    });
    const note = await createNote({ campaignId: source.campaign.id, title: "Session 1" });
    await db.entityMentions.add({
      id: "mention-1",
      campaignId: source.campaign.id,
      entityId: entity.id,
      noteId: note.id,
      from: 0,
      to: 6,
      detectedText: "Marrow",
      occurrence: 0,
    });

    const fork = await forkCampaign(source.campaign.id, "Sequel", FORK_THE_WORLD);

    // A mention joins a note to an entity. Without the note it joins nothing.
    expect(await db.entityMentions.where("campaignId").equals(fork.id).toArray()).toEqual(
      [],
    );
  });

  it("drops a link whose other end did not come", async () => {
    const type = (await db.entityTypes.where("campaignId").equals(source.campaign.id).first())!;
    const a = await createEntity({
      campaignId: source.campaign.id,
      name: "Marrow",
      entityTypeId: type.id,
    });
    const b = await createEntity({
      campaignId: source.campaign.id,
      name: "Sanctum",
      entityTypeId: type.id,
    });
    await createRelationship({
      campaignId: source.campaign.id,
      sourceEntityId: a.id,
      targetEntityId: b.id,
      relationshipType: "lives in",
    });

    // Both ends come here, so the link should survive and be rewritten.
    const fork = await forkCampaign(source.campaign.id, "Sequel", FORK_THE_WORLD);

    const links = await db.relationships.where("campaignId").equals(fork.id).toArray();
    const copiedIds = (await entitiesOf(fork.id)).map((e) => e.id);
    expect(links).toHaveLength(1);
    expect(copiedIds).toContain(links[0].sourceEntityId);
    expect(copiedIds).toContain(links[0].targetEntityId);
    expect(links[0].sourceEntityId).not.toBe(a.id);
  });

  it("keeps a collection but only the members that came with it", async () => {
    const type = (await db.entityTypes.where("campaignId").equals(source.campaign.id).first())!;
    const entity = await createEntity({
      campaignId: source.campaign.id,
      name: "Marrow",
      entityTypeId: type.id,
    });
    const note = await createNote({ campaignId: source.campaign.id, title: "Session 1" });
    const collection = await createCollection(source.campaign.id, "The Pact");
    await addToCollection({
      collectionId: collection.id,
      memberType: "entity",
      memberId: entity.id,
    });
    await addToCollection({
      collectionId: collection.id,
      memberType: "note",
      memberId: note.id,
    });

    // The world without the notes: the entity member comes, the note does not.
    const fork = await forkCampaign(source.campaign.id, "Sequel", FORK_THE_WORLD);

    const collections = await db.collections.where("campaignId").equals(fork.id).toArray();
    expect(collections).toHaveLength(1);
    const members = await db.collectionMembers
      .where("collectionId")
      .equals(collections[0].id)
      .toArray();
    expect(members).toHaveLength(1);
    expect(members[0].memberType).toBe("entity");
  });
});

describe("the fork is its own campaign", () => {
  it("renaming an entity in the fork does not touch the original", async () => {
    // The whole premise of copying instead of sharing. Last year's campaign is
    // an archive: the sequel diverging must not rewrite it.
    const type = (await db.entityTypes.where("campaignId").equals(source.campaign.id).first())!;
    await createEntity({
      campaignId: source.campaign.id,
      name: "Marrow",
      entityTypeId: type.id,
    });
    const fork = await forkCampaign(source.campaign.id, "Sequel", FORK_THE_WORLD);
    const copied = (await entitiesOf(fork.id))[0];

    await renameEntity(copied.id, "Marrow the Fallen");

    expect((await entitiesOf(fork.id))[0].name).toBe("Marrow the Fallen");
    expect((await entitiesOf(source.campaign.id))[0].name).toBe("Marrow");
  });
});
