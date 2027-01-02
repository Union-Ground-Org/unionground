import { readGuidePractice } from "./demoGuideEntry.js";
import { preferredLanguage } from "./preferredLanguage.js";
import { readSiteHomeLanguage } from "./siteHomeLanguage.js";

// The language a visitor gets before any session says otherwise: the saved
// sg-lang choice, else the browser's own hint. main.jsx reads it to fetch that
// catalogue before the first paint; App reads it for the pre-auth surfaces.
export function bootLanguage() {
  const practice = readGuidePractice(globalThis.location);
  if (practice) return practice.locale;
  const homeLanguage = readSiteHomeLanguage();
  if (homeLanguage) return homeLanguage;
  return preferredLanguage();
}
