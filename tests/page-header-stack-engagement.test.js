// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UG-AUDIT-WEB-PAGE-HEADER-STACK-20261207 (#12857), area 5,
// Campaigns → Engagement studio (U04-20 pulse, U04-35 delivery, U06-60
// surveys; Fern). Under the Campaigns page header and its Engagement studio
// tab, the studio drew its own "Engagement operations / Member voice
// workspace" heading, so three titles stacked before any content. The studio
// only mounts under Campaigns (CampaignsView), so its heading now stays for
// screen readers and leaves the page; the online count is the head's one
// visible item. The studio needs a live client, which the fixture preview
// lacks, so the markup is pinned here.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("page header stack: Engagement studio", () => {
  const studio = read("../src/features/engagement/StaffEngagement.jsx");

  it("keeps the studio heading for screen readers only", () => {
    expect(studio).toMatch(/<div className="eng-section-head">\{\/\*[\s\S]*?\*\/\}<div className="sr-only"><span className="eng-kicker">\{t\("engagement\.operations"\)\}<\/span><h2>\{t\("engagement\.workspaceTitle"\)\}<\/h2><\/div>\{\/\*[\s\S]*?\*\/\}\{snapshot\.presence\?\.online > 0 && <span className="eng-presence">/u);
  });

  // Record #12882 (audit U06-R2-18): the online count shows only when someone is online.
  it("shows no '0 online' pill", () => {
    expect(studio).toContain('{snapshot.presence?.online > 0 && <span className="eng-presence">{t("engagement.onlineCount", { count: snapshot.presence.online })}</span>}');
    expect(studio).not.toContain("snapshot.presence?.online || 0");
  });

  it("is mounted only under the Campaigns page header", () => {
    const callers = ["../src/views/CampaignsView.jsx"].map(read);
    expect(callers[0]).toContain("<StaffEngagement ");
  });

  it("puts the online count at the head's end", () => {
    expect(read("../src/features/engagement/engagement.css")).toContain(".eng-staff > .eng-section-head { justify-content: flex-end; }");
    expect(read("../src/styles.css")).toMatch(/^\.visually-hidden, \.sr-only \{ position: absolute; width: 1px; height: 1px;/mu);
  });
});
