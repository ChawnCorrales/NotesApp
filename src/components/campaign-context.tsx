"use client";

/**
 * Campaign-wide state: the entity vocabulary and the compiled recogniser.
 *
 * Entities change rarely, but every keystroke in every open note needs to match
 * against them. Compiling the automaton once here — and handing the editor a
 * stable holder rather than a new object — is what keeps recognition off the
 * typing hot path (PRD §63).
 */

import { useLiveQuery } from "dexie-react-hooks";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  createCampaign,
  ensureCampaign,
  forkCampaign,
  getCampaign,
  listCampaigns,
  type ForkSelection,
  listAliases,
  listEntities,
  listEntityTypes,
  reindexCampaign,
} from "@/lib/services";
import type { Campaign, Entity, EntityAlias, EntityType } from "@/lib/db/types";
import {
  readCurrentCampaign,
  writeCurrentCampaign,
} from "@/lib/storage/current-campaign";
import { EntityRecognizer } from "@/lib/entities/recognizer";
import type { EntityDisplayInfo } from "@/lib/editor/entity-highlight";

interface CampaignValue {
  campaign: Campaign | null;
  entities: Entity[];
  aliases: EntityAlias[];
  entityTypes: EntityType[];
  entityById: Map<string, Entity>;
  typeById: Map<string, EntityType>;
  /**
   * The current recogniser. Its identity changes exactly when the vocabulary
   * does, so components can depend on it to know when to repaint.
   */
  recognizer: EntityRecognizer;
  /** Display metadata for a recognised entity, for decorations and popovers. */
  lookup: (entityId: string) => EntityDisplayInfo | undefined;
  ready: boolean;
  /** Every campaign on this machine, oldest first, for the switcher. */
  campaigns: Campaign[];
  /** Opens another campaign and remembers the choice. */
  switchCampaign: (campaignId: string) => void;
  /** Starts a new campaign and opens it. */
  startCampaign: (name: string) => Promise<Campaign>;
  /** Starts a campaign from the current one, carrying what is selected. */
  forkCurrentCampaign: (
    name: string,
    selection: ForkSelection,
  ) => Promise<Campaign | null>;
}

const CampaignContext = createContext<CampaignValue | null>(null);

const FALLBACK_ICON = "◇";
const FALLBACK_THEME_KEY = "concept";

/** Collapses a burst of vocabulary edits into a single re-index pass. */
const REINDEX_DEBOUNCE_MS = 400;

export function CampaignProvider({ children }: { children: ReactNode }) {
  const [provisioned, setProvisioned] = useState<Campaign | null>(null);

  useEffect(() => {
    let cancelled = false;
    ensureCampaign(readCurrentCampaign() ?? undefined).then((c) => {
      if (!cancelled) setProvisioned(c);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const campaignId = provisioned?.id;

  /**
   * The campaign row, read live rather than held as the snapshot it arrived as.
   *
   * ensureCampaign provisions once — it creates the campaign and seeds the
   * built-in entity types — and returns what it found or made. That value does
   * not change afterwards, so renaming the campaign would write the new name
   * to Dexie while the sidebar header and the canon heading went on showing
   * the old one until a reload.
   *
   * Falls back to the provisioned row for the first paint, before the live
   * query has resolved, so nothing flashes empty on load.
   */
  const live = useLiveQuery(
    () => (campaignId ? getCampaign(campaignId) : Promise.resolve(undefined)),
    [campaignId],
    undefined,
  );

  const campaign = live ?? provisioned;

  /** The switcher's list. Live, so a campaign started shows up at once. */
  const campaigns = useLiveQuery(() => listCampaigns(), [], []);

  const switchCampaign = useCallback(
    (campaignId: string) => {
      // Remembered before the state changes, so a reload caught mid-switch
      // still lands on the campaign the GM asked for rather than back on
      // whichever holds the most notes.
      writeCurrentCampaign(campaignId);
      const next = campaigns.find((entry) => entry.id === campaignId);
      if (next) setProvisioned(next);
    },
    [campaigns],
  );

  const forkCurrentCampaign = useCallback(
    async (name: string, selection: ForkSelection) => {
      if (!campaign) return null;
      const created = await forkCampaign(campaign.id, name, selection);
      writeCurrentCampaign(created.id);
      setProvisioned(created);
      return created;
    },
    [campaign],
  );

  const startCampaign = useCallback(async (name: string) => {
    const created = await createCampaign(name);
    writeCurrentCampaign(created.id);
    setProvisioned(created);
    return created;
  }, []);

  const entities = useLiveQuery(
    () => (campaignId ? listEntities(campaignId) : Promise.resolve<Entity[]>([])),
    [campaignId],
    [] as Entity[],
  );

  // Ordered by the index rather than loaded and sorted in memory.
  const entityTypes = useLiveQuery(
    () => (campaignId ? listEntityTypes(campaignId) : Promise.resolve<EntityType[]>([])),
    [campaignId],
    [] as EntityType[],
  );

  // Aliases carry their campaign, so this is one indexed read rather than
  // "fetch every entity id, then anyOf that list".
  const aliases = useLiveQuery(
    () => (campaignId ? listAliases(campaignId) : Promise.resolve<EntityAlias[]>([])),
    [campaignId, entities],
    [] as EntityAlias[],
  );

  const entityById = useMemo(
    () => new Map(entities.map((e) => [e.id, e])),
    [entities],
  );
  const typeById = useMemo(
    () => new Map(entityTypes.map((t) => [t.id, t])),
    [entityTypes],
  );

  const recognizer = useMemo(
    () => EntityRecognizer.fromCampaign(entities, aliases),
    [entities, aliases],
  );

  const lookup = useCallback(
    (entityId: string) => {
      const entity = entityById.get(entityId);
      if (!entity) return undefined;
      const type = typeById.get(entity.entityTypeId);
      return {
        name: entity.name,
        themeKey: type?.themeKey ?? FALLBACK_THEME_KEY,
        icon: type?.icon ?? FALLBACK_ICON,
      };
    },
    [entityById, typeById],
  );

  /**
   * Re-index every note against the vocabulary whenever it changes.
   *
   * Without this, mentions would only be computed for the note being edited,
   * and flagging a name would fail to backlink the sessions already written
   * about it — the single most likely way a GM would use the feature.
   *
   * Debounced so a burst of edits — creating an entity, then adding two
   * aliases — costs one pass. The open note re-saves on its own debounce, so a
   * scan that races a keystroke is corrected moments later.
   */
  useEffect(() => {
    if (!campaignId) return;

    const timer = setTimeout(() => {
      void reindexCampaign(campaignId);
    }, REINDEX_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [campaignId, recognizer]);

  const value = useMemo<CampaignValue>(
    () => ({
      campaign,
      entities,
      aliases,
      entityTypes,
      entityById,
      typeById,
      recognizer,
      lookup,
      ready: Boolean(campaign) && entityTypes.length > 0,
      campaigns,
      switchCampaign,
      startCampaign,
      forkCurrentCampaign,
    }),
    [
      campaign,
      entities,
      aliases,
      entityTypes,
      entityById,
      typeById,
      recognizer,
      lookup,
      campaigns,
      switchCampaign,
      startCampaign,
      forkCurrentCampaign,
    ],
  );

  return (
    <CampaignContext.Provider value={value}>{children}</CampaignContext.Provider>
  );
}

/**
 * The campaign context, or null outside a CampaignProvider.
 *
 * Exists for NavigationProvider, which needs to know when the campaign changes
 * but must not depend on one: tabs are worth testing on their own, and a
 * throwing accessor would force every such test to mount a campaign it has no
 * use for.
 */
export function useCampaignIfAny(): CampaignValue | null {
  return useContext(CampaignContext);
}

export function useCampaign(): CampaignValue {
  const value = useContext(CampaignContext);
  if (!value) throw new Error("useCampaign must be used inside CampaignProvider");
  return value;
}
