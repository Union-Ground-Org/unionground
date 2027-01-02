// Who a notice goes to is what the sender saw and chose, or nobody. If the
// choice is not whole, or the unit, committee, group or chapter behind it has
// changed since, the notice is not sent, and above all not to more people.
import { describe, expect, it, vi } from "vitest";
import { NOTICE_AUDIENCE_UNAVAILABLE, loadNoticeAudiences, publishNoticeAudience, publishNoticeForAudience, sameAudienceChoice } from "../src/lib/noticeAudience.js";
import { accessScope } from "../src/lib/chapterAccessScope.js";

const refused = { code: NOTICE_AUDIENCE_UNAVAILABLE };
const CHAPTER = { value: "chapter", kind: "chapter", chapterId: "north", name: "" };
const ORGANIZATION = { ...CHAPTER, value: "organization", kind: "organization" };
const UNIT = { value: "unit:u1", kind: "unit", chapterId: "north", unitId: "u1", name: "Night shift" };
const COMMITTEE = { value: "committee:c1", kind: "committee", chapterId: "north", committeeId: "c1", name: "Safety" };
const GROUP = { value: "group:g1", kind: "group", chapterId: "north", groupId: "g1", name: "Region", parentId: "p1", groupChapterId: "south", groupKind: "region" };

const admin = { chapterId: "north", role: "admin", canPostOrganization: true, includeGroups: true };
const scope = (more = {}) => ({ role: "admin", notices: true, name: "Night shift", unitId: "u1", committeeId: null, ...more });
const scopes = [scope(), scope({ name: "Safety", unitId: null, committeeId: "c1" })];
const groupRow = (more = {}) => ({ id: "g1", name: "Region", parentId: "p1", chapterId: "south", kind: "region", ...more });

// The server as the page sees it: the office, the groups, and what was sent.
function server({ office = {}, groups = [groupRow()], officeAnswer, groupsAnswer, publish = { data: { broadcastId: "n1" } } } = {}) {
  const sent = [];
  const rpc = vi.fn(async (name, body) => {
    if (name === "get_chapter_office_access") return officeAnswer ?? { data: { chapterId: "north", notices: true, unscopedNotices: true, scopes, ...office } };
    if (/^list_/.test(name)) return groupsAnswer ?? { data: groups };
    sent.push([name, body]);
    return publish;
  });
  return { rpc, sent };
}
const send = (client, audience, context = admin) => publishNoticeForAudience(client, "Title", "Body", "en", audience, context);

describe("a chosen audience", () => {
  it.each([["chapter", CHAPTER, "publish_chapter_office_notice", { p_chapter: "north", p_unit: null, p_committee: null }], ["unit", UNIT, "publish_chapter_office_notice", { p_chapter: "north", p_unit: "u1", p_committee: null }],
    ["committee", COMMITTEE, "publish_chapter_office_notice", { p_chapter: "north", p_unit: null, p_committee: "c1" }], ["organization", ORGANIZATION, "publish_member_broadcast", { p_audience_scope: "organization" }],
    ["group", GROUP, "publish_group_notice", { p_group: "g1" }]])("reaches the %s and only it", async (_, choice, route, fields) => {
    const client = server();
    await send(client, choice);
    expect(client.sent).toEqual([[route, expect.objectContaining(fields)]]);
  });

  it.each([
    ["a chapter with a unit in it", { ...CHAPTER, unitId: "u1" }], ["a chapter with a committee in it", { ...CHAPTER, committeeId: "c1" }], ["a chapter with a group in it", { ...CHAPTER, groupId: "g1" }], ["a chapter that says organization", { ...CHAPTER, value: "organization" }],
    ["an organization with a unit in it", { ...ORGANIZATION, unitId: "u1" }], ["an organization with a committee in it", { ...ORGANIZATION, committeeId: "c1" }], ["an organization with a group in it", { ...ORGANIZATION, groupId: "g1" }], ["an organization that says chapter", { ...ORGANIZATION, value: "chapter" }],
    ["a unit without its number", { ...UNIT, unitId: "" }], ["a unit whose number is no text", { ...UNIT, unitId: ["u1"] }], ["a unit of another number", { ...UNIT, value: "unit:u2" }], ["a unit with a committee in it", { ...UNIT, committeeId: "c1" }], ["a unit with a group in it", { ...UNIT, groupId: "g1" }],
    ["a committee without its number", { ...COMMITTEE, committeeId: " " }], ["a committee whose number is no text", { ...COMMITTEE, committeeId: ["c1"] }], ["a committee of another number", { ...COMMITTEE, value: "committee:c2" }], ["a committee with a unit in it", { ...COMMITTEE, unitId: "u1" }], ["a committee with a group in it", { ...COMMITTEE, groupId: "g1" }],
    ["a group of another number", { ...GROUP, value: "group:g2" }], ["a group with a unit in it", { ...GROUP, unitId: "u1" }], ["an unknown kind", { ...CHAPTER, kind: "everyone" }], ["no kind", { value: "chapter" }],
  ])("is refused before the server is asked when it is %s", async (_, choice) => {
    const client = server();
    await expect(send(client, choice)).rejects.toMatchObject(refused);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("is refused when the server's list no longer has it as it was", async () => {
    for (const [choice, state] of [
      [UNIT, { office: { scopes: [scope({ name: "Day shift" })] } }], [UNIT, { office: { scopes: [scope({ unitId: "u2" })] } }], [UNIT, { office: { scopes: [] } }], [UNIT, { office: { scopes: [scope({ role: "steward" })] } }], [UNIT, { office: { scopes: [scope({ notices: "yes" })] } }],
      [UNIT, { office: { scopes: [scope({ committeeId: "c1" })] } }], [COMMITTEE, { office: { scopes: [scope()] } }], [CHAPTER, { office: { unscopedNotices: false } }], [{ ...CHAPTER, chapterId: "south" }, {}],
      [GROUP, { groups: [] }], [GROUP, { groups: [groupRow({ name: "Other" })] }], [GROUP, { groups: [groupRow({ parentId: "p2" })] }], [GROUP, { groups: [groupRow({ chapterId: "east" })] }], [GROUP, { groups: [groupRow({ kind: "council" })] }], [GROUP, { groups: [groupRow(), groupRow({ parentId: "p2" })] }],
    ]) {
      const client = server(state);
      await expect(send(client, choice), JSON.stringify([choice.value, state])).rejects.toMatchObject(refused);
      expect(client.sent).toEqual([]);
    }
  });

  it("is compared in every part that says who gets it", () => {
    for (const choice of [CHAPTER, ORGANIZATION, UNIT, COMMITTEE, GROUP]) expect(sameAudienceChoice(choice, { ...choice })).toBe(true);
    for (const [choice, more] of [[CHAPTER, { value: "other" }], [CHAPTER, { kind: "organization" }], [CHAPTER, { chapterId: "south" }], [UNIT, { name: "Day shift" }], [UNIT, { unitId: "u2" }], [COMMITTEE, { committeeId: "c2" }], [GROUP, { groupId: "g2" }], [GROUP, { parentId: "p2" }], [GROUP, { groupChapterId: "east" }], [GROUP, { groupKind: "council" }]]) {
      expect(sameAudienceChoice({ ...choice, ...more }, choice), JSON.stringify(more)).toBe(false);
    }
  });

  it("is only offered to an office that may send it", async () => {
    for (const context of [{ ...admin, role: "member" }, { ...admin, role: undefined }, { ...admin, chapterId: "" }, { ...admin, isCurrent: () => false }]) {
      const client = server();
      await expect(send(client, CHAPTER, context)).rejects.toMatchObject(refused);
      expect(client.rpc).not.toHaveBeenCalled();
    }
    for (const context of [{ ...admin, role: "steward" }, { ...admin, canPostOrganization: false }]) for (const choice of [ORGANIZATION, GROUP, "organization"]) await expect(send(server(), choice, context)).rejects.toMatchObject(refused);
    await expect(send(server(), CHAPTER, { ...admin, role: "regional_rep" })).rejects.toMatchObject(refused);
    // The person changed the chapter while the server was being asked.
    let asked = 0;
    const client = server();
    await expect(send(client, CHAPTER, { ...admin, isCurrent: () => (asked += 1) < 3 })).rejects.toMatchObject(refused);
    expect(client.sent).toEqual([]);
  });
});

describe("the list of audiences", () => {
  it("is refused as a whole when the office's answer is not complete", async () => {
    for (const officeAnswer of [{ error: { code: "57014" }, status: 500 }, { data: null }, { data: { chapterId: "south", notices: true, unscopedNotices: true, scopes } }, { data: { chapterId: "north", notices: "yes", unscopedNotices: true, scopes } }, { data: { chapterId: "north", notices: true, scopes } }, { data: { chapterId: "north", notices: true, unscopedNotices: true, scopes: null } }]) {
      const error = await loadNoticeAudiences(server({ officeAnswer }), admin).catch((caught) => caught);
      expect(error).toMatchObject({ ...refused, officeLookup: true });
      // Only a plain "no office" says that the access is gone.
      expect(error.accessMissing).toBe(officeAnswer.data === null);
    }
  });

  it("leaves out what has no name, no number or two of them", async () => {
    const client = server({ office: { unscopedNotices: false, scopes: [scope(), scope(), scope({ name: 7, unitId: "u3" }), scope({ name: " ", unitId: "u4" }), scope({ unitId: "u5", committeeId: "c5" }), scope({ unitId: null }), null] } });
    expect((await loadNoticeAudiences(client, { ...admin, includeGroups: false })).map((one) => one.value)).toEqual(["unit:u1"]);
    const groups = [groupRow(), { ...groupRow({ id: "g2" }), name: 7 }, groupRow({ id: "g3", name: " " }), groupRow({ id: 4, name: "Four" }), null];
    expect((await loadNoticeAudiences(server({ groups }), admin)).filter((one) => one.kind === "group").map((one) => one.value)).toEqual(["group:g1"]);
  });

  it("offers neither of two groups that read the same, and names them", async () => {
    const twins = [groupRow(), groupRow({ id: "g2", name: "REGION " }), groupRow({ id: "g3", name: "Council" })];
    const list = await loadNoticeAudiences(server({ groups: twins }), admin);
    expect(list.filter((one) => one.kind === "group").map((one) => one.value)).toEqual(["group:g3"]);
    expect([list.ambiguousGroups, list.ambiguousGroupNames]).toEqual([2, ["Region", "REGION"]]);
    // One look-alike reading in common is enough.
    const nameReadings = (name) => (name === "Council" ? ["same"] : name === "Region" ? ["same", "own"] : []);
    const alike = await loadNoticeAudiences(server({ groups: [twins[0], twins[2]] }), { ...admin, nameReadings });
    expect(alike.filter((one) => one.kind === "group")).toEqual([]);
    expect((await loadNoticeAudiences(server(), admin)).ambiguousGroups).toBeUndefined();
    // Letter by letter: every place must be able to read the same.
    const byPlace = Object.assign(() => [], { positions: (name) => [...name].map((letter) => (letter === "0" ? ["0", "o"] : [letter])) });
    const listed = async (...pair) => (await loadNoticeAudiences(server({ groups: pair.map((name, index) => groupRow({ id: `g${index}`, name })) }), { ...admin, nameReadings: byPlace })).filter((one) => one.kind === "group").length;
    expect([await listed("Regi0n", "Region"), await listed("Region", "Regional"), await listed("Region", "Legion")]).toEqual([0, 2, 2]);
  });

  it("is not taken for an empty list of groups when the server failed", async () => {
    await expect(loadNoticeAudiences(server({ groupsAnswer: { error: { code: "42501" }, status: 403 } }), admin)).rejects.toMatchObject(refused);
    await expect(loadNoticeAudiences(server({ groupsAnswer: { data: null } }), admin)).rejects.toMatchObject(refused);
    expect((await loadNoticeAudiences(server({ groupsAnswer: { error: { code: "PGRST202" } } }), admin)).map((one) => one.kind)).not.toContain("group");
  });
});

describe("the last step before a notice leaves", () => {
  it.each([
    ["nothing", null], ["no chapter", { ...CHAPTER, chapterId: undefined }], ["a chapter that is no text", { ...CHAPTER, chapterId: ["north"] }], ["a kind that does not fit its value", { ...CHAPTER, kind: "organization" }], ["a value that does not fit its kind", { ...ORGANIZATION, value: "chapter" }],
    ["an unknown kind", { ...CHAPTER, kind: "everyone" }], ["a chapter that carries a unit", { ...CHAPTER, unitId: "u1" }], ["an organization that carries a committee", { ...ORGANIZATION, committeeId: "c1" }], ["a unit under another kind", { ...UNIT, kind: "chapter" }], ["a unit of another number", { ...UNIT, value: "unit:u2" }],
    ["a unit whose number is no text", { ...UNIT, unitId: { trim: () => "u1", toString: () => "u1" } }], ["a committee under another kind", { ...COMMITTEE, kind: "unit" }], ["a committee of another number", { ...COMMITTEE, value: "committee:c2" }], ["a committee whose number is no text", { ...COMMITTEE, committeeId: { trim: () => "c1", toString: () => "c1" } }],
    ["a group under another kind", { ...GROUP, kind: "chapter" }], ["a group whose number is no text", { ...GROUP, groupId: { trim: () => "g1", toString: () => "g1" } }], ["a chapter that carries a group", { ...CHAPTER, groupId: "g1" }],
  ])("refuses %s", async (_, audience) => {
    const client = server();
    await expect(publishNoticeAudience(client, "Title", "Body", "en", audience)).rejects.toMatchObject(refused);
    expect(client.sent).toEqual([]);
  });

  it("tells a lost right from a failure", async () => {
    await expect(publishNoticeAudience(server({ publish: { error: { code: "42501" }, status: 403 } }), "Title", "Body", "en", CHAPTER)).rejects.toMatchObject(refused);
    await expect(publishNoticeAudience(server({ publish: { error: { code: "57014" }, status: 500 } }), "Title", "Body", "en", CHAPTER)).rejects.toMatchObject({ code: "57014" });
  });

  it("does not send a notice without its guide when the guide is broken", async () => {
    const client = server();
    await expect(publishNoticeAudience(client, "Title", "Body", "en", CHAPTER, undefined, { broken: true })).rejects.toMatchObject({ code: "decision_guide_invalid" });
    expect(client.sent).toEqual([]);
  });
});

describe("a caller without a list to choose from", () => {
  const steward = { chapterId: "north", role: "steward", canPostOrganization: false };
  it("sends to its one unit, never past two of them", async () => {
    const one = server({ office: { unscopedNotices: false, scopes: [scope({ role: "steward" })] } });
    await send(one, "chapter", steward);
    expect(one.sent).toEqual([["publish_chapter_office_notice", expect.objectContaining({ p_unit: "u1" })]]);
    for (const list of [[], [scope({ role: "steward" }), scope({ role: "steward", unitId: "u2", name: "Day shift" })]]) {
      const client = server({ office: { unscopedNotices: false, scopes: list } });
      await expect(send(client, "chapter", steward)).rejects.toMatchObject(refused);
      expect(client.sent).toEqual([]);
    }
  });

  it("learns that its access is gone only from a clear no", async () => {
    for (const audience of ["chapter", CHAPTER]) await expect(send(server({ office: { notices: false } }), audience, steward)).rejects.toMatchObject({ ...refused, accessMissing: true });
    await expect(send(server({ office: { unscopedNotices: false, scopes: [] } }), "chapter", steward)).rejects.toMatchObject({ ...refused, accessMissing: false });
  });

  it("names a unit or a committee by its own word only", async () => {
    const client = server();
    await send(client, "unit:u1");
    await send(client, "committee:c1");
    expect(client.sent.map(([, body]) => [body.p_unit, body.p_committee])).toEqual([["u1", null], [null, "c1"]]);
    for (const word of ["group:g1", "everyone", "committee", 7, " organization"]) await expect(send(server(), word)).rejects.toMatchObject(refused);
  });
});

describe("the part of a chapter an office reaches", () => {
  it("is one unit, one committee, or the whole chapter, and never one for the other", () => {
    expect(accessScope("unit:one")).toEqual({ unitId: "one" });
    expect(accessScope("committee:two")).toEqual({ committeeId: "two" });
    for (const whole of ["", undefined, null, "chapter", "my-unit:", "my-committee:", "one"]) expect(accessScope(whole), String(whole)).toEqual({});
  });
});
