import { expect as playwrightExpect } from "@playwright/test";
import { runnerTimeout } from "../../scripts/lib/runner-timeout.mjs";

// Playwright's expect waits 5 s for what a page shows and knows nothing of the
// runner. The other limits of a browser suite are three times as long on CI's
// standard machines; so is this one (#15800: wide-form-rows-browser gave up on
// a page that a slow machine was still drawing).
export const expect = playwrightExpect.configure({ timeout: runnerTimeout(5_000) });
