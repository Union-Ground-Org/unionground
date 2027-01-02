// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// UX-UNIONGROUND-AUDIT-WEB-DISABLED-BUTTONS-20261207 (#12834, U01-130):
// Member operations' welcome campaign form showed a held Create campaign's
// reason beside the button on a lower baseline (the row is a bottom-aligned
// wrapping flex row). jsdom has no layout, so the rule is pinned.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("disabled buttons: Worker operations", () => {
  it("puts a held button's reason on its own line under it, from the page's own sheet", () => {
    const css = read("../src/features/memberOperations/member-operations.css");
    expect(css).toContain(":is(.member-operations-search, .member-operations-formline, .member-operations-bulk, .member-operations-actions) > .busy-reason { flex-basis: 100%; margin-top: 0; }");
    expect(css).toContain(".member-operations-search, .member-operations-formline, .member-operations-bulk, .member-operations-actions { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; }");
    expect(read("../src/features/memberOperations/MemberOperations.jsx")).toContain('disabled={campaignNameMissing} disabledReason={t("memberOperations.welcome.campaignNameRequired")}');
    expect(read("../src/styles.css")).not.toContain(".member-operations-formline");
  });
});
