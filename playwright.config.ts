import { defineConfig, devices } from "@playwright/test";

const PORT = 3000;
const BASE_URL = `http://localhost:${PORT}`;

/**
 * End-to-end configuration.
 *
 * These tests exist for the parts of the product that only work in a real
 * browser: contenteditable, selection, ProseMirror decorations, and IndexedDB
 * surviving an actual page reload. Anything provable without a browser is
 * covered faster by the Vitest projects instead.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // No retries, on CI either.
  //
  // CI retried twice, which meant a flaky test still reported green: the
  // suite said "nothing broke, probably". Measured 2026-12-31 before removing
  // it - the flake it was supposedly hiding could not be reproduced in 8
  // consecutive full-suite runs with retries off, and no CI job in this
  // repo shows a retry or a flaky test. The one 11-minute shard that looked
  // like two retries burning time was a 6.8-minute apt-get installing
  // Chromium system dependencies; its Playwright phase was 3.2m, 38 passed.
  //
  // So if this now fails intermittently, that is the setting doing its job.
  // Fix the test, or the race it has found. Do not put the retries back:
  // that only hides it again, and the next person pays for it.
  retries: 0,
  // Every worker drives the same dev server, so high parallelism mostly buys
  // contention: renders get slow enough that debounced recognition starts
  // racing the assertions. Two is a good trade on a developer machine.
  workers: process.env.CI ? 1 : 2,
  // "github" annotates the run inline but writes nothing to disk, so on its
  // own it leaves a failure with no artifact to open afterwards.
  //
  // "blob" rather than "html" because CI runs the suite in shards, and an html
  // reporter per shard would produce four partial reports that each know
  // nothing of the others — no way to see the run as a whole, and four
  // artifacts to open before finding the failure. Blob reports are the
  // intermediate form built for this: the workflow merges them into one html
  // report afterwards, with the traces captured below embedded in it.
  reporter: process.env.CI ? [["github"], ["blob"]] : [["list"]],

  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    // Entity recognition is debounced, and saves more so. A slightly generous
    // action timeout keeps the tests honest without making them flaky.
    actionTimeout: 10_000,
  },

  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],

  webServer: {
    command: "npm run dev",
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
