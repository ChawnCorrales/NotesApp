/**
 * Asking the browser to keep the campaign (STATE-OF-THE-APP §2).
 *
 * These exist because the failure this guards against is invisible: a browser
 * evicting IndexedDB does not announce it, so the only way a GM finds out is
 * by opening an empty app. The module's whole value is reporting a refusal
 * accurately, which means the cases worth testing are the ones where the
 * answer is "no" or where the question cannot be asked at all.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { isAtRisk, requestPersistence } from "@/lib/storage/persistence";

/** Installs a fake Storage API, or removes it entirely when given null. */
function withStorage(storage: unknown) {
  vi.stubGlobal("navigator", storage === null ? {} : { storage });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("asking for persistent storage", () => {
  it("reports persisted when the browser grants the request", async () => {
    withStorage({
      persisted: async () => false,
      persist: async () => true,
    });
    await expect(requestPersistence()).resolves.toBe("persisted");
  });

  it("reports best-effort when the browser refuses", async () => {
    withStorage({
      persisted: async () => false,
      persist: async () => false,
    });
    await expect(requestPersistence()).resolves.toBe("best-effort");
  });

  it("does not ask again when permission was already granted", async () => {
    // Firefox can re-prompt on a repeat persist(), and a GM who already said
    // yes should never see that dialog a second time.
    const persist = vi.fn(async () => true);
    withStorage({ persisted: async () => true, persist });

    await expect(requestPersistence()).resolves.toBe("persisted");
    expect(persist).not.toHaveBeenCalled();
  });

  it("reports unsupported when there is no Storage API to ask", async () => {
    withStorage(null);
    await expect(requestPersistence()).resolves.toBe("unsupported");
  });

  it("reports unsupported when the API exists without persist()", async () => {
    // Browsers have shipped estimate() without persist(); the question this
    // module asks is specifically the one that cannot be asked there.
    withStorage({ estimate: async () => ({ usage: 0, quota: 0 }) });
    await expect(requestPersistence()).resolves.toBe("unsupported");
  });

  it("treats a thrown request as a refusal rather than crashing startup", async () => {
    // Partitioned and sandboxed contexts throw here. An unanswerable question
    // is not a guarantee, and it must not take the app down on boot.
    withStorage({
      persisted: async () => {
        throw new Error("not allowed in this context");
      },
      persist: async () => true,
    });
    await expect(requestPersistence()).resolves.toBe("best-effort");
  });
});

describe("deciding whether to warn", () => {
  it("treats anything short of a grant as at risk", () => {
    // The warning exists for the silent-eviction case, so an unanswered
    // question has to count as a risk — not as an absence of one.
    expect(isAtRisk("best-effort")).toBe(true);
    expect(isAtRisk("unsupported")).toBe(true);
  });

  it("stays quiet once the browser has promised to keep the data", () => {
    expect(isAtRisk("persisted")).toBe(false);
  });
});
