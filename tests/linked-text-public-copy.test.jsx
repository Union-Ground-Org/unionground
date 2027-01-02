import { describe, expect, it } from "vitest";
import { linkParts } from "../src/components/LinkedText.jsx";

// UX-UNIONGROUND-AUDIT-SIGNEDOUT-LINKS-THAT-DO-NOT-LOOK-LIKE-LINKS-20261207
// (#12774), the Privacy area: the deletion-request address, the /join and
// /contribute paths and the support emails were printed as plain text
// (audit findings g2-031, g4-006, g4-007). They become links, and the
// published wording does not change.
describe("LinkedText", () => {
  const links = (text) => linkParts(text).filter((part) => typeof part !== "string");

  it("keeps every character of the sentence", () => {
    const text = "Ask at /join or email support@unionground.org; see unionground.org/privacy.";
    const rebuilt = linkParts(text).map((part) => (typeof part === "string" ? part : part.label)).join("");
    expect(rebuilt).toBe(text);
  });

  it("links only the site's public routes, never and/or, a date or an unknown path", () => {
    expect(links("and/or 12/07/2026 at /not-a-page or /admin, and unionground.org/nowhere")).toEqual([]);
    expect(links("a path inside a word like https://example.com/join")).toEqual([]);
  });

  it("links an email, the site's own address and a public path, without trailing punctuation", () => {
    expect(links("Email support@unionground.org.")).toEqual([{ href: "mailto:support@unionground.org", label: "support@unionground.org" }]);
    expect(links("the page at unionground.org/privacy/deletion-request. Then")).toEqual([
      { href: "/privacy/deletion-request", label: "unionground.org/privacy/deletion-request" },
    ]);
    expect(links("If you ask at /contact, or at /privacy.")).toEqual([
      { href: "/contact", label: "/contact" },
      { href: "/privacy", label: "/privacy" },
    ]);
  });
});
