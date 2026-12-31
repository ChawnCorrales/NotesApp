import { defineConfig, devices } from "@playwright/test";

import base from "./playwright.config";

/**
 * The same end-to-end suite, run against the exported build instead of the
 * dev server.
 *
 * Why this exists: the app has no server side — no route handlers, no server
 * actions, one page — so `next build` with `output: "export"` produces the
 * whole product as a folder of files. A suite that only ever drove `next dev`
 * was proving that the *development* build works, which is not the artefact
 * anyone would put on a host. Same tests, same assertions, different thing
 * underneath them.
 *
 * It inherits everything from the dev config and changes three things: where
 * the tests point, what gets started, and what the project is called. Keeping
 * it a spread rather than a copy means a change to timeouts, retries or
 * reporters applies to both runs and cannot drift between them.
 *
 * A separate file rather than an env var on the default config, because the
 * npm script has to work on Windows too, where `E2E_TARGET=static playwright
 * test` is not a command.
 */
const PORT = 3001;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  ...base,

  use: { ...base.use, baseURL: BASE_URL },

  // The name reaches the blob report, so a merged report says which build each
  // result came from rather than listing every test twice with no way to tell
  // them apart.
  projects: [
    { name: "chromium-static", use: { ...devices["Desktop Chrome"] } },
  ],

  webServer: {
    // Built here rather than in a separate CI step so that a local run is one
    // command and CI needs no artefact passed between jobs. In CI that also
    // means the export under test is always this commit's, since
    // reuseExistingServer is false there. Locally it is not a guarantee: a
    // static server already listening on this port gets reused as-is, build
    // skipped, so stop it before testing a change you have just made.
    command: "npm run build && npm run serve:static",
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    // The dev server only has to boot. This has to compile and export first —
    // about 17s cold on a developer machine, and slower on a cold runner.
    timeout: 300_000,
  },
});
