// BUG-UNIONGROUND-HOME-STEWARD-CARD-TAP-LOST-BEFORE-DRAG-CONTROLS-20261222:
// member Home draws its cards first and the rearranging controls once their
// chunk arrives. The stewards card was drawn in place, so that step drew it
// afresh: a tap on a steward's photo, or "See all", made before the step was
// lost. The card now lives in a host that moves between the two boards.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// Hold the rearranging chunk until the test lets it in. Each case loads Home
// afresh and registers the chunk again: a mocked module that has loaded once
// is not held a second time.
const chunk = { release: null };

async function freshHome() {
  vi.resetModules();
  const ready = new Promise((resolve) => { chunk.release = resolve; });
  vi.doMock("../src/features/memberHome/HomeBoardInteractive.jsx", async (importOriginal) => {
    const actual = await importOriginal();
    await ready;
    return actual;
  });
  const [{ ProfilePhotoProvider }, { LanguageProvider }, { TodayView }] = await Promise.all([
    import("../src/features/profilePhoto/ProfilePhoto.jsx"),
    import("../src/lib/LanguageContext.jsx"),
    import("../src/views/TodayView.jsx"),
  ]);
  return { ProfilePhotoProvider, LanguageProvider, TodayView };
}

const lineage = "00000000-0000-4000-a000-000000000001";
const token = "header." + btoa(JSON.stringify({ session_id: lineage })) + ".sig";
const writer = { userId: "me", session: async () => ({ user: { id: "me" }, access_token: token }) };
const photo = "data:image/jpeg;base64,/9j/AA==";
const layoutApi = { open: async () => ({ order: null, offerSimpleForm: false }), save: async (order) => ({ order }) };
const stewards = Array.from({ length: 6 }, (_, index) => ({
  id: index === 0 ? "rosa" : `s${index}`, name: index === 0 ? "Rosa Díaz" : `Steward ${index}`, roleLabel: "steward", contact: { conversation: true },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("member Home before its rearranging controls arrive", () => {
  it.each([["plain", false], ["Fern", true]])("keeps a tap on a steward's photo and the opened roster through the switch (%s look)", async (_look, fern) => {
    const { ProfilePhotoProvider, LanguageProvider, TodayView } = await freshHome();
    vi.stubGlobal("fetch", vi.fn(async (_url, options) => {
      const body = JSON.parse(options.body);
      return { ok: true, json: async () => ({ ok: true, photo: body.userId === "rosa" ? photo : null, skipped: false }) };
    }));
    render(<LanguageProvider lang="en">
      <ProfilePhotoProvider member={{ id: "me", organizationId: "org", chapterId: "north" }} writer={writer} actor="member" lineage={lineage} enabled>
        <TodayView data={{ ...fallbackData, chapterStewards: stewards }} desktop fern={fern} homeLayoutApi={layoutApi} onContactSteward={vi.fn()} onPlanAction={vi.fn()} />
      </ProfilePhotoProvider>
    </LanguageProvider>);
    const open = await screen.findByRole("button", { name: "Enlarge photo of Rosa Díaz" });
    expect(document.querySelector(".home-board__controls")).toBeNull();
    const seeAll = document.querySelector(".home-steward__more");
    fireEvent.click(seeAll);
    expect(seeAll).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(open);
    chunk.release();
    await waitFor(() => expect(document.querySelector(".home-board__controls")).not.toBeNull(), { timeout: 5000 });
    expect(await screen.findByRole("img", { name: "Photo of Rosa Díaz" }, { timeout: 5000 })).toHaveAttribute("src", photo);
    expect(document.querySelector(".home-steward__more")).toHaveAttribute("aria-expanded", "true");
    expect(open.isConnected).toBe(true);
  });
});
