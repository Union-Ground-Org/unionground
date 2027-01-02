import { readFileSync } from "node:fs";

// The tests run as a deployment that has published no operator. One that
// checks the official site's own pages mocks src/lib/officialSite.js with this.
export const officialSiteModule = () => ({
  OFFICIAL_SITE: JSON.parse(readFileSync("config/official-domains.json", "utf8")).publicSite,
});
