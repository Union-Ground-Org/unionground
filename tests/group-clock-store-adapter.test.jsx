import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { createGroupClockStore, groupEntryZone, useGroupTimeZonesState, zoneForGroup } from "../src/lib/groupTimeZones.js";
import { announceChapterSetupChanged } from "../src/lib/onboardingGuide.js";

// #9530: the shell's group clock keeps its
// model in one synchronous store, so an answer that meets a prop change or a
// setup event inside one React batch is judged against the newest identity,
// in either order, and nothing is written after unmount.

const CHAPTERS = { la: "America/Los_Angeles", chi: "America/Chicago" };
const MEMBER = { la: "Pacific/Honolulu", chi: "Pacific/Kiritimati" };

function table({ chi = CHAPTERS.chi, member } = {}) {
  return {
    released: true,
    organization: { timeZone: "America/New_York", confirmed: true, canChange: true },
    chapters: Object.entries({ ...CHAPTERS, chi }).map(([chapterId, timeZone]) => ({ chapterId, timeZone })),
    units: [],
    ...(member ? { memberClock: { chapterId: member, timeZone: MEMBER[member] } } : {}),
  };
}

function viewer(result, chapterId) {
  const zones = result.current?.zones;
  return zones?.memberClock?.chapterId === chapterId ? zones.memberClock.timeZone : zoneForGroup(zones, { chapterId });
}

function mount() {
  const reads = [];
  const saves = [];
  const client = {
    rpc: vi.fn((name) => new Promise((resolve) => (name === "set_group_time_zone" ? saves : reads).push(resolve))),
  };
  const hook = renderHook((props) => useGroupTimeZonesState({ reader: client, writer: client, organizationId: "org", ...props }), {
    initialProps: { userId: "member", chapterId: "la", sessionKey: 1 },
  });
  const answerRead = (index, data) => reads[index]({ data, error: data ? null : { message: "read failed" } });
  const answerSave = (index, data) => saves[index]({ data, error: null });
  return { client, reads, saves, hook, answerRead, answerSave };
}

let consoleError;
beforeEach(() => { consoleError = vi.spyOn(console, "error"); });
afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

async function settledInLosAngeles() {
  const shell = mount();
  await act(async () => shell.answerRead(0, table({ member: "la" })));
  expect(shell.hook.result.current.ready).toBe(true);
  expect(viewer(shell.hook.result, "la")).toBe(MEMBER.la);
  return shell;
}

describe("group clock store adapter, events meeting in one React batch", () => {
  it.each(["answer first", "switch first"])("a campaign switch with a read answer (%s)", async (order) => {
    const shell = await settledInLosAngeles();
    await act(async () => announceChapterSetupChanged());
    expect(shell.reads).toHaveLength(2);
    await act(async () => {
      if (order === "answer first") shell.answerRead(1, table({ member: "la" }));
      shell.hook.rerender({ userId: "member", chapterId: "chi", sessionKey: 1 });
      if (order === "switch first") shell.answerRead(1, table({ member: "la" }));
    });
    expect(shell.hook.result.current.ready).toBe(false);
    expect(viewer(shell.hook.result, "chi")).toBe(CHAPTERS.chi);
    expect(shell.hook.result.current.zones.memberClock).toBeUndefined();
    await act(async () => shell.answerRead(shell.reads.length - 1, table({ member: "chi" })));
    expect(shell.hook.result.current.ready).toBe(true);
    expect(viewer(shell.hook.result, "chi")).toBe(MEMBER.chi);
  });

  it.each(["save answer first", "switch first"])("a campaign switch with a save answer keeps the save (%s)", async (order) => {
    const shell = await settledInLosAngeles();
    let saved;
    await act(async () => { saved = shell.hook.result.current.update({ chapterId: "chi", timeZone: "America/Phoenix" }); });
    await act(async () => {
      if (order === "save answer first") shell.answerSave(0, table({ chi: "America/Phoenix" }));
      shell.hook.rerender({ userId: "member", chapterId: "chi", sessionKey: 1 });
      if (order === "switch first") shell.answerSave(0, table({ chi: "America/Phoenix" }));
    });
    await act(async () => saved);
    expect(zoneForGroup(shell.hook.result.current.zones, { chapterId: "chi" })).toBe("America/Phoenix");
    expect(shell.hook.result.current.ready).toBe(false);
    // The open chapter's read fails: the acknowledged save stays.
    await act(async () => shell.answerRead(shell.reads.length - 1, null));
    expect(shell.hook.result.current.ready).toBe(true);
    expect(shell.hook.result.current.readFailed).toBe(true);
    expect(zoneForGroup(shell.hook.result.current.zones, { chapterId: "chi" })).toBe("America/Phoenix");
  });

  it.each(["save answer first", "sign-out first"])("a sign-out with a save answer carries nothing into the next sign-in (%s)", async (order) => {
    const shell = await settledInLosAngeles();
    let saved;
    await act(async () => { saved = shell.hook.result.current.update({ chapterId: "chi", timeZone: "America/Phoenix" }); });
    await act(async () => {
      if (order === "save answer first") shell.answerSave(0, table({ chi: "America/Phoenix" }));
      shell.hook.rerender({ userId: null, chapterId: null, sessionKey: 2 });
      if (order === "sign-out first") shell.answerSave(0, table({ chi: "America/Phoenix" }));
    });
    await act(async () => saved);
    expect(shell.hook.result.current).toBeNull();
    shell.hook.rerender({ userId: "member", chapterId: "la", sessionKey: 3 });
    expect(shell.hook.result.current.ready).toBe(false);
    expect(shell.hook.result.current.zones.released).toBe(false);
    await act(async () => shell.answerRead(shell.reads.length - 1, null));
    expect(shell.hook.result.current.ready).toBe(true);
    expect(shell.hook.result.current.zones.released).toBe(false);
  });

  it.each(["setup first", "switch first"])("a setup event with a campaign switch (%s)", async (order) => {
    const shell = await settledInLosAngeles();
    await act(async () => {
      if (order === "setup first") announceChapterSetupChanged();
      shell.hook.rerender({ userId: "member", chapterId: "chi", sessionKey: 1 });
      if (order === "switch first") announceChapterSetupChanged();
    });
    expect(shell.hook.result.current.ready).toBe(false);
    // Every read but the newest belongs to a superseded selection or read.
    for (let index = 1; index < shell.reads.length - 1; index += 1) await act(async () => shell.answerRead(index, table({ member: "la" })));
    expect(shell.hook.result.current.ready).toBe(false);
    expect(viewer(shell.hook.result, "chi")).toBe(CHAPTERS.chi);
    await act(async () => shell.answerRead(shell.reads.length - 1, table({ member: "chi" })));
    expect(shell.hook.result.current.ready).toBe(true);
    expect(viewer(shell.hook.result, "chi")).toBe(MEMBER.chi);
  });

  it("writes nothing after unmount with a read and a save pending", async () => {
    const shell = await settledInLosAngeles();
    let saved;
    await act(async () => { saved = shell.hook.result.current.update({ timeZone: "America/Phoenix" }); });
    await act(async () => announceChapterSetupChanged());
    const calls = shell.client.rpc.mock.calls.length;
    const last = shell.hook.result.current;
    shell.hook.unmount();
    await act(async () => {
      shell.answerRead(1, table({ member: "la" }));
      shell.answerSave(0, table());
      await saved;
    });
    // The save's reply would ask for a member-clock refresh; none is started.
    expect(shell.client.rpc.mock.calls.length).toBe(calls);
    expect(shell.hook.result.current).toBe(last);
  });

  // Row 7 of the design note (the third #12286 read): the switch commits while
  // the save is pending, the save is acknowledged, then the new chapter's read
  // fails. The acknowledged save stays; a 9:00 AM meeting there is drawn on
  // Phoenix time, not on Chicago's.
  it("keeps a save acknowledged after a committed chapter switch whose read then fails", async () => {
    const shell = await settledInLosAngeles();
    let saved;
    await act(async () => { saved = shell.hook.result.current.update({ chapterId: "chi", timeZone: "America/Phoenix" }); });
    await act(async () => shell.hook.rerender({ userId: "member", chapterId: "chi", sessionKey: 1 }));
    await act(async () => { shell.answerSave(0, table({ chi: "America/Phoenix" })); await saved; });
    // The CHI read started before the acknowledgment fails: it is read again
    // (S4); that read fails too, which answers the selection.
    await act(async () => shell.answerRead(shell.reads.length - 1, null));
    expect(shell.hook.result.current.ready).toBe(false);
    await act(async () => shell.answerRead(shell.reads.length - 1, null));
    expect(shell.hook.result.current.ready).toBe(true);
    expect(shell.hook.result.current.readFailed).toBe(true);
    expect(zoneForGroup(shell.hook.result.current.zones, { chapterId: "chi" })).toBe("America/Phoenix");
  });
});

describe("group clock store between a render and its effect", () => {
  it("judges an answer that arrives after a render's new identity and before its effect against the new identity", () => {
    const store = createGroupClockStore();
    const scope = { scopeKey: "1\u0000member\u0000org", active: true };
    store.select({ ...scope, chapterId: "la" });
    const laRead = store.state.outbox[0];
    store.attach({ rpc: () => new Promise(() => {}) });
    // A render with the new chapter has run; its effect has not.
    store.select({ ...scope, chapterId: "chi" });
    store.dispatch({ type: "readOk", readSeq: laRead, zones: { ...table({ member: "la" }), released: true } });
    expect(store.getSnapshot().ready).toBe(false);
    expect(store.getSnapshot().zones.released).toBe(false);
    expect(store.state.chapterId).toBe("chi");
  });

  // #12307: after detach (unmount), answers never write the store,
  // in either order, and no listener is told.
  it.each(["read answer first", "save answer first"])("an answer after detach leaves the store untouched (%s)", async (order) => {
    const reads = [];
    const saves = [];
    const client = { rpc: vi.fn((name) => new Promise((resolve) => (name === "set_group_time_zone" ? saves : reads).push(resolve))) };
    const store = createGroupClockStore();
    const scope = { scopeKey: "1\u0000member\u0000org", active: true };
    store.select({ ...scope, chapterId: "la" });
    store.attach(client);
    await act(async () => reads[0]({ data: table({ member: "la" }), error: null }));
    store.dispatch({ type: "setup" });
    const saved = store.save(client, { chapterId: "la", timeZone: "America/Phoenix" });
    expect(reads).toHaveLength(2);
    const listener = vi.fn();
    store.subscribe(listener);
    store.detach();
    const before = store.state;
    await act(async () => {
      if (order === "read answer first") reads[1]({ data: table({ member: "la" }), error: null });
      saves[0]({ data: table(), error: null });
      if (order === "save answer first") reads[1]({ data: table({ member: "la" }), error: null });
      await saved;
    });
    expect(store.state).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    expect(client.rpc).toHaveBeenCalledTimes(3);
  });

  // StrictMode replays the first effects: the abandoned first read and its
  // replacement may answer in either order; only the replacement settles it.
  it.each(["abandoned read first", "replacement first"])("settles under StrictMode (%s)", async (order) => {
    const reads = [];
    const client = { rpc: vi.fn(() => new Promise((resolve) => reads.push(resolve))) };
    const { result } = renderHook(() => useGroupTimeZonesState({ reader: client, writer: client, userId: "member", organizationId: "org", chapterId: "la", sessionKey: 1 }), {
      wrapper: ({ children }) => <StrictMode>{children}</StrictMode>,
    });
    // One read, or an abandoned one and its replacement; never more.
    expect(reads.length).toBeGreaterThanOrEqual(1);
    expect(reads.length).toBeLessThanOrEqual(2);
    const count = reads.length;
    const replacement = () => reads[count - 1]({ data: table({ member: "la" }), error: null });
    const abandoned = () => { if (count === 2) reads[0]({ data: table({ member: "chi" }), error: null }); };
    await act(async () => { if (order === "abandoned read first") abandoned(); else replacement(); });
    await act(async () => { if (order === "abandoned read first") replacement(); else abandoned(); });
    expect(result.current.ready).toBe(true);
    expect(result.current.zones.memberClock).toEqual({ chapterId: "la", timeZone: MEMBER.la });
    expect(reads).toHaveLength(count);
  });

  // S5: a save queued behind another and never sent when the attachment dies
  // is dropped and told as a failed save; nothing is sent for it.
  it("drops a queued save on detach and rejects it as not saved", async () => {
    const reads = [];
    const saves = [];
    const client = { rpc: vi.fn((name) => new Promise((resolve) => (name === "set_group_time_zone" ? saves : reads).push(resolve))) };
    const store = createGroupClockStore();
    store.select({ scopeKey: "1\u0000member\u0000org", active: true, chapterId: "la" });
    store.attach(client);
    await act(async () => reads[0]({ data: table({ member: "la" }), error: null }));
    const first = store.save(client, { chapterId: "la", timeZone: "America/Denver" });
    const second = store.save(client, { chapterId: "chi", timeZone: "America/Phoenix" });
    expect(saves).toHaveLength(1);
    store.detach();
    await expect(second).rejects.toThrow("Time zone not saved");
    await act(async () => { saves[0]({ data: table(), error: null }); await first; });
    expect(saves).toHaveLength(1);
  });

  // #12307: StrictMode detaches and attaches again before the
  // first read answers. The new attachment adopts that read: one request, and
  // its answer settles the store.
  it("adopts the first read across a detach and re-attach instead of asking twice", async () => {
    const reads = [];
    const client = { rpc: vi.fn(() => new Promise((resolve) => reads.push(resolve))) };
    const store = createGroupClockStore();
    store.select({ scopeKey: "1\u0000member\u0000org", active: true, chapterId: "la" });
    store.attach(client);
    store.detach();
    store.attach(client);
    expect(client.rpc).toHaveBeenCalledTimes(1);
    await act(async () => reads[0]({ data: table({ member: "la" }), error: null }));
    expect(store.getSnapshot()).toMatchObject({ ready: true });
    expect(store.getSnapshot().zones.memberClock).toEqual({ chapterId: "la", timeZone: MEMBER.la });
  });

  it("asks again on re-attach when the first read answered while detached", async () => {
    const reads = [];
    const client = { rpc: vi.fn(() => new Promise((resolve) => reads.push(resolve))) };
    const store = createGroupClockStore();
    store.select({ scopeKey: "1\u0000member\u0000org", active: true, chapterId: "la" });
    store.attach(client);
    store.detach();
    const before = store.state;
    await act(async () => reads[0]({ data: table({ member: "chi" }), error: null }));
    expect(store.state).toBe(before);
    store.attach(client);
    expect(client.rpc).toHaveBeenCalledTimes(2);
    await act(async () => reads[1]({ data: table({ member: "la" }), error: null }));
    expect(store.getSnapshot()).toMatchObject({ ready: true });
  });
});

it("distinguishes a confirmed hold from an inactive shell and ignores late clocks after membership loss", async () => {
  const shell = mount();
  const entry = () => groupEntryZone(shell.hook.result.current, { chapterId: "la" });
  expect(entry()).toBeNull();
  await act(async () => shell.answerRead(0, { released: false }));
  expect(entry()).toBe("America/New_York");
  const scope = { userId: "member", chapterId: "la", sessionKey: 1 };
  shell.hook.rerender({ ...scope, organizationId: "other" });
  shell.hook.rerender({ ...scope, organizationId: null });
  await act(async () => shell.answerRead(1, { released: false }));
  expect(entry()).toBeNull();
  shell.hook.rerender(scope);
  await act(async () => shell.answerRead(2, table({ member: "la" })));
  expect(entry()).toBe(CHAPTERS.la);
  expect(groupEntryZone(shell.hook.result.current, { chapterId: null })).toBeNull();
  expect(groupEntryZone(shell.hook.result.current, { chapterId: "not-selected" })).toBeNull();
});

it("does not carry a setter acknowledgment across a campaign switch when the next read fails", async () => {
  const shell = await settledInLosAngeles();
  let saved;
  await act(async () => { saved = shell.hook.result.current.update({ chapterId: "chi", timeZone: "America/Phoenix" }); });
  await act(async () => { shell.answerSave(0, table({ chi: "America/Phoenix" })); await saved; });
  const entry = () => groupEntryZone(shell.hook.result.current, { chapterId: "chi" });
  expect(entry()).toBe("America/Phoenix");
  shell.hook.rerender({ userId: "member", chapterId: "chi", sessionKey: 1 });
  await act(async () => shell.answerRead(shell.reads.length - 1, null));
  expect(entry()).toBeNull();
});
