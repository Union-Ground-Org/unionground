// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, web reads of
// localized records, slice 7 (staff desks and announcements): the platform
// announcement publisher's post list, the Admin desk's reward labels, the
// unit settings choices, and the catalog labels on Rewards, the Admin reward
// economy and the Steward desk read the reader's language through the shared
// list in bilingualContent.js. English and Spanish read as before.
import { readFileSync } from "node:fs";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAnnouncementApi } from "../src/features/platformAnnouncements/api.js";
import { PlatformAnnouncementPublisher } from "../src/features/platformAnnouncements/PlatformAnnouncementPublisher.jsx";

afterEach(cleanup);

const post = (titleEs, bodyEs) => ({ id: "post", revision: 1, state: "draft", title_en: "Example", title_es: titleEs,
  body_en: "Release notes", body_es: bodyEs, expires_at: "2099-12-31T15:00:00Z" });

function shownPost(locale, item) {
  const initial = { posts: [item], audit: [] };
  const rpc = vi.fn(async () => ({ data: initial }));
  const { container } = render(<PlatformAnnouncementPublisher api={createAnnouncementApi({ rpc }, "org")} locale={locale} initial={initial} />);
  const article = container.querySelector(".pa-post");
  return [within(article).getByRole("heading", { level: 4 }).textContent, article.querySelector("p").textContent];
}

describe("platform announcement publisher's post list", () => {
  it("reads English and Spanish as before", () => {
    expect(shownPost("en", post("Ejemplo", "Notas de la versión"))).toEqual(["Example", "Release notes"]);
    cleanup();
    expect(shownPost("es", post("Ejemplo", "Notas de la versión"))).toEqual(["Ejemplo", "Notas de la versión"]);
  });

  it("shows the English to a Spanish publisher when the Spanish is blank or spaces", () => {
    expect(shownPost("es", post("   ", ""))).toEqual(["Example", "Release notes"]);
  });
});

describe("staff screens read languages from the shared list", () => {
  // The record's text is chosen by the shared rule, never by a hand-written
  // check for Spanish in these screens.
  const files = [
    "src/features/platformAnnouncements/PlatformAnnouncementPublisher.jsx",
    "src/features/chapterAccess/UnitSettingsPanel.jsx",
    "src/views/StewardView.jsx",
    "src/views/AdminView.jsx",
  ];
  it.each(files)("%s has no hand-written Spanish check", (file) => {
    expect(readFileSync(file, "utf8")).not.toMatch(/\b(?:lang|locale|language)\s*===\s*["']es["']/u);
  });
});
