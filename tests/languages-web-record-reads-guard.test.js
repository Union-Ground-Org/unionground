// @vitest-environment node
// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, ledger
// 1069: the website readers moved onto the shared
// language list (#12378 to #12420) choose a record's language only through
// src/lib/bilingualContent.js and src/lib/languages.js, never through a
// hand-written check for Spanish. Number formats and fixed interface words
// (memberEconomics.js, formFilingPdf.js) are not record reads and stay out.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const READERS = [
  "src/lib/memberApi.js",
  "src/lib/bilingualContent.js",
  "src/lib/formTemplates.js",
  "src/lib/demoCompass.js",
  "src/features/elections/BallotNominations.jsx",
  "src/features/compass/CitedCompassArticle.jsx",
  "src/features/chapterAccess/UnitSettingsPanel.jsx",
  "src/features/platformAnnouncements/PlatformAnnouncementPublisher.jsx",
  "src/components/AdminFormTemplateEditor.jsx",
  "src/views/RewardsView.jsx",
  "src/views/CampaignsView.jsx",
  "src/views/TaskTemplateDialog.jsx",
  "src/views/AdminView.jsx",
  "src/views/StewardView.jsx",
];

describe("website record readers use the shared language list", () => {
  it.each(READERS)("%s has no hand-written check for Spanish", (file) => {
    expect(readFileSync(file, "utf8")).not.toMatch(/\b(?:lang|locale|language)\s*===\s*["']es["']/u);
  });
});
