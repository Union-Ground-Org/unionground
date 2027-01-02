// BUG-UG-HOME-STEWARD-ROSTER-ONE-FAILED-READ-NEVER-RETRIED-20261125
// (#10101), demo walk of Nov 25, 2026, row 70: Member > Home > Find my steward
// said "No steward is listed for your chapter yet" while the server returns
// four stewards for that member. Home read the roster once; the session loader
// keeps a settled failure, so one passing failure (a busy API pool, a
// statement timeout) left the card on that sentence for the whole visit, even
// after leaving Home and coming back. The roster now gets the single bounded
// retry chapter standing already has. Fictional people and chapter, shaped
// like the read-only census result.
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { createMemberSessionLoader } from "../src/lib/memberSessionLoader.js";
import { MEMBER_HOME_BOOTSTRAP_RESOURCE, memberHomeBootstrapRequested } from "../src/lib/memberHomeBootstrap.js";
import { TodayView } from "../src/views/TodayView.jsx";
import { composeMemberHomeBootstrap } from "./helpers/member-home-bootstrap-fixture.js";

const ROSTER_RPC = "rpc:get_member_chapter_stewards";
const CHAPTER = "transport-facilities";
const PROFILE = {
  id: "member-1", first_name: "Marcus", full_name: "Marcus Greene", initials: "MG",
  role_line: "Worker", member_since: 2013, language: "en", chapter_id: CHAPTER,
};
const STEWARDS = ["Dylan Kowalski", "Megan Santiago", "Monique Baptiste", "Noah Bourque"].map((name, index) => ({
  id: `steward-${index + 1}`, name, roleLabel: "steward", chapterId: CHAPTER, chapterLabel: "Transportation & Facilities",
  acceptsAppointments: false, contact: { conversation: true, email: null, phone: null },
}));
const NONE_LISTED = "No committee member is listed for your campaign yet. Ask your campaign Admin, or use Messages.";

// A client whose roster read answers `failures` errors before the four rows.
function rosterClient(failures) {
  const operations = [];
  let rosterCalls = 0;
  const responseFor = (resource, args) => {
    if (resource === MEMBER_HOME_BOOTSTRAP_RESOURCE) return composeMemberHomeBootstrap(responseFor, PROFILE.id, memberHomeBootstrapRequested(args));
    if (resource === "table:member_profiles") return { data: PROFILE, error: null };
    if (resource === ROSTER_RPC) {
      rosterCalls += 1;
      const failure = failures[rosterCalls - 1];
      return failure ? { data: null, ...failure } : { data: structuredClone(STEWARDS), error: null, status: 200 };
    }
    if (resource === "rpc:get_member_rewards_summary") return { data: {}, error: null };
    return { data: resource.startsWith("rpc:") ? null : [], error: null };
  };
  const execute = (resource, args) => {
    operations.push(resource);
    return new Promise((resolveRequest) => setTimeout(() => resolveRequest(responseFor(resource, args)), 1));
  };
  const chain = (resource) => {
    let proxy;
    proxy = new Proxy(function query() {}, {
      get(_target, property) {
        if (property === "then") {
          const promise = execute(resource);
          return promise.then.bind(promise);
        }
        return () => proxy;
      },
    });
    return proxy;
  };
  return {
    operations,
    rosterCalls: () => operations.filter((operation) => operation === ROSTER_RPC).length,
    from: (table) => chain(`table:${table}`),
    rpc: (name, args) => execute(`rpc:${name}`, args),
  };
}

async function homeAfter(client) {
  const loader = createMemberSessionLoader(client, { id: PROFILE.id, email: "marcus@example.test" });
  await loader.loadShell();
  await loader.loadRoute("today");
  // Leave Home and come back, as a visitor does.
  await loader.loadRoute("messages");
  return loader.loadRoute("today");
}

function renderCard(home) {
  render(
    <LanguageProvider lang="en">
      <TodayView
        data={{ ...fallbackData, member: { ...fallbackData.member, id: PROFILE.id, chapterId: CHAPTER }, roles: [], chapterStewards: home.chapterStewards }}
        onPlanAction={() => {}}
        onContactSteward={() => {}}
        onOpenOrgStructure={() => {}}
      />
    </LanguageProvider>,
  );
  return within(screen.getByRole("region", { name: "Find my committee contact" }));
}

describe("Find my steward after one passing failure of the roster read (#10101)", () => {
  it("retries a statement timeout once and names the chapter's stewards on Home", async () => {
    const client = rosterClient([{ error: { message: "canceling statement due to statement timeout", code: "57014" }, status: 500 }]);
    const home = await homeAfter(client);
    expect(home.chapterStewards.map((steward) => steward.name)).toEqual(STEWARDS.map((steward) => steward.name));
    expect(home.chapterStewardsLoaded).toBe(true);
    expect(client.rosterCalls()).toBe(2);
    const card = renderCard(home);
    expect(card.getByText("Dylan Kowalski")).toBeInTheDocument();
    expect(card.queryByText(NONE_LISTED)).not.toBeInTheDocument();
  });

  it("retries a busy API pool (PGRST003) the same way", async () => {
    const client = rosterClient([{ error: { message: "Timed out acquiring connection from connection pool.", code: "PGRST003" }, status: 504 }]);
    const home = await homeAfter(client);
    expect(home.chapterStewards).toHaveLength(4);
    expect(client.rosterCalls()).toBe(2);
  });

  it("does not retry a refusal, and retries a passing failure only once", async () => {
    const refused = rosterClient([{ error: { message: "authentication required", code: "42501" }, status: 403 }]);
    expect((await homeAfter(refused)).chapterStewardsLoaded).toBe(false);
    expect(refused.rosterCalls()).toBe(1);

    const timeout = { error: { message: "canceling statement due to statement timeout", code: "57014" }, status: 500 };
    const twice = rosterClient([timeout, timeout]);
    expect((await homeAfter(twice)).chapterStewardsLoaded).toBe(false);
    expect(twice.rosterCalls()).toBe(2);
  });
});
