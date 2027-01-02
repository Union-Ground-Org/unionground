// UX-UNIONGROUND-PHONE-COMPASS-HARD-TO-FIND-AND-OPEN-20261224: the questions the
// phones offer about a page are ones Compass answers, by the server's own
// rules, and every page name they send is one the server knows.
import { describe, expect, it } from "vitest";

import { COMPASS_PAGE_LABELS, compassRetrievalQuery } from "../api/_lib/compassPrompts.js";
import { productGuideSources } from "../api/_lib/compassProductGuide.js";
import { PAGE_QUESTIONS, compassPageForPath } from "../apps/mobile/src/lib/compassPages.ts";
import { FEATURE_KEYS } from "../apps/mobile/src/lib/featureCatalog.ts";

describe("the phones' questions about a page", () => {
  it.each(Object.entries(PAGE_QUESTIONS).flatMap(([page, questions]) => questions.map((question) => [page, question])))("%s: %s", (page, question) => {
    expect(Object.hasOwn(COMPASS_PAGE_LABELS, page)).toBe(true);
    expect(productGuideSources(compassRetrievalQuery(question)).length).toBeGreaterThan(0);
  });

  it("sends only page names the server knows", () => {
    const paths = ["/home", "/messages", "/pulse", "/work", "/account", "/union", "/civic", "/case/x", ...FEATURE_KEYS.map((key) => `/feature/${key}`)];
    const sent = paths.map((path) => compassPageForPath(path)?.serverPage).filter(Boolean);
    expect(sent.length).toBeGreaterThan(20);
    expect(sent.filter((page) => !Object.hasOwn(COMPASS_PAGE_LABELS, page))).toEqual([]);
  });
});
