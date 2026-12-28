/**
 * Remembering which campaign was open.
 *
 * Small surface, but it is the difference between a second campaign being
 * reachable and being a trap: without a remembered choice, ensureCampaign falls
 * back to the campaign holding the most notes, and a campaign you have just
 * started holds none.
 *
 * The guards matter as much as the happy path. localStorage is not merely
 * absent in some browsers — Safari in private mode throws on access — and a
 * campaign switch is not worth an unhandled exception.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearCurrentCampaign,
  readCurrentCampaign,
  writeCurrentCampaign,
} from "@/lib/storage/current-campaign";

const KEY = "notesapp.current-campaign";

beforeEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("the remembered campaign", () => {
  it("reads nothing before anything has been chosen", () => {
    expect(readCurrentCampaign()).toBeNull();
  });

  it("reads back what was written", () => {
    writeCurrentCampaign("campaign-1");
    expect(readCurrentCampaign()).toBe("campaign-1");
  });

  it("replaces an earlier choice rather than accumulating", () => {
    writeCurrentCampaign("campaign-1");
    writeCurrentCampaign("campaign-2");
    expect(readCurrentCampaign()).toBe("campaign-2");
  });

  it("forgets on request", () => {
    writeCurrentCampaign("campaign-1");
    clearCurrentCampaign();
    expect(readCurrentCampaign()).toBeNull();
  });

  it("stores it where the e2e helper expects to find it", () => {
    // The suite pre-seeds this key to open a specific campaign, so the name is
    // part of the contract rather than an implementation detail.
    writeCurrentCampaign("campaign-1");
    expect(window.localStorage.getItem(KEY)).toBe("campaign-1");
  });
});

describe("when the store refuses", () => {
  it("reads null rather than throwing", () => {
    vi.spyOn(window.localStorage, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => readCurrentCampaign()).not.toThrow();
    expect(readCurrentCampaign()).toBeNull();
  });

  it("lets the switch proceed rather than throwing", () => {
    // The GM still lands on the campaign they picked; it just will not
    // survive the reload, which beats failing the switch outright.
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => writeCurrentCampaign("campaign-1")).not.toThrow();
  });

  it("survives a refused clear", () => {
    vi.spyOn(window.localStorage, "removeItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => clearCurrentCampaign()).not.toThrow();
  });
});
