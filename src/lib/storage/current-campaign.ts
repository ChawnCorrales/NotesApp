/**
 * Which campaign the GM last had open.
 *
 * Without this there is no way to leave the campaign the app picks for you.
 * ensureCampaign falls back to pickCampaign, which chooses whichever campaign
 * holds the most notes and entities — a deliberate safety net, written after
 * two campaigns were once provisioned milliseconds apart and the app opened
 * the empty one while every note sat on disk. That heuristic is right when
 * nobody has chosen, and exactly wrong once somebody has: a brand-new campaign
 * is empty by definition, so starting one and reloading would drag you back to
 * the old one every time.
 *
 * So the stored choice wins, and the heuristic stays as the fallback for when
 * there is no choice or the campaign it names is gone.
 */

const KEY = "notesapp.current-campaign";

function store(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    // Private-mode Safari throws on access rather than returning null.
    return null;
  }
}

export function readCurrentCampaign(): string | null {
  const local = store();
  if (!local) return null;
  try {
    return local.getItem(KEY);
  } catch {
    return null;
  }
}

export function writeCurrentCampaign(campaignId: string): void {
  const local = store();
  if (!local) return;
  try {
    local.setItem(KEY, campaignId);
  } catch {
    // A full or locked store is not worth failing a switch over: the GM still
    // lands on the campaign they picked, it just will not survive the reload.
  }
}

export function clearCurrentCampaign(): void {
  const local = store();
  if (!local) return;
  try {
    local.removeItem(KEY);
  } catch {
    // Nothing to do; the next read falls back to the heuristic.
  }
}
