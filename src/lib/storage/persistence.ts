/**
 * Asking the browser not to throw the campaign away.
 *
 * Every note, entity and relationship this app knows lives in one origin's
 * IndexedDB and nowhere else. Browsers class that storage as "best effort" by
 * default and may evict it when the disk fills — silently, and without the GM
 * having done anything wrong. For a local-first app that is the one failure
 * there is no recovering from.
 *
 * `navigator.storage.persist()` asks for the persistent bucket instead, which
 * browsers clear only on a deliberate action by the user. Whether it is
 * granted is genuinely unknowable in advance: Chrome decides from site
 * engagement, Firefox prompts, Safari applies its own heuristics. So this
 * reports what actually happened rather than assuming it worked. A request
 * that was refused is the case worth telling the GM about, and the reason
 * this module returns a status instead of a boolean.
 */

/** What the browser has actually promised about this origin's storage. */
export type PersistenceStatus =
  /** Granted. Eviction now needs a deliberate action by the user. */
  | "persisted"
  /** Asked, and refused. The browser may still evict under disk pressure. */
  | "best-effort"
  /** No Storage API to ask, so nothing is guaranteed either way. */
  | "unsupported";

/**
 * The Storage API, or null when it cannot answer the question we care about.
 *
 * `persist` and `estimate` are feature-detected separately because browsers
 * have shipped one without the other, and it is `persist` that decides
 * whether this module can do anything at all.
 */
function storageManager(): StorageManager | null {
  if (typeof navigator === "undefined") return null;
  const storage = navigator.storage as StorageManager | undefined;
  if (!storage || typeof storage.persist !== "function") return null;
  return storage;
}

/**
 * Ask for persistent storage, and report what the browser said.
 *
 * Safe to call on every start: it checks what has already been granted before
 * asking again, because on Firefox a repeat `persist()` can re-prompt, and a
 * GM who granted it once should never be asked twice.
 */
export async function requestPersistence(): Promise<PersistenceStatus> {
  const storage = storageManager();
  if (!storage) return "unsupported";

  try {
    if (typeof storage.persisted === "function" && (await storage.persisted())) {
      return "persisted";
    }
    return (await storage.persist()) ? "persisted" : "best-effort";
  } catch {
    // The API exists but refused to answer — a partitioned or sandboxed
    // context, typically. An unanswerable question gets the same treatment as
    // a "no", because in both cases the data is not guaranteed.
    return "best-effort";
  }
}

/** Whether a status means the campaign could be evicted without warning. */
export function isAtRisk(status: PersistenceStatus): boolean {
  return status !== "persisted";
}
