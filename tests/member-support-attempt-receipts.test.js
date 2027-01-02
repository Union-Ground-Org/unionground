import { describe, expect, it, vi } from "vitest";
import { createMemberSupportAdapter, classifyEmergencyResolveError } from "../src/features/memberSupport/adapter.js";
import { holdsTypedWork } from "../src/features/memberSupport/authorization.js";
import { checklist, organization, reader, receipt, resolved, sentAlert, wire } from "./helpers/emergencyResolveFixture";

const actor = { userId: reader, selectedOrganizationId: organization, membershipStatus: "active" };
const input = { scenario: "unsafe_work", notes: "Meeting now", completedSteps: [0] };
function setup() {
  const rpc = vi.fn();
  const adapter = createMemberSupportAdapter({ rpc });
  const close = (attempt = wire.a, who = actor) => adapter.resolveEmergencyChecklist(who, checklist, attempt);
  const keys = () => rpc.mock.calls.map(([, args]) => args.p_idempotency_key);
  return { rpc, adapter, close, keys };
}

describe("Emergency receipts belong to one operation", () => {
  it.each(["not an id", [wire.a], 7])("refuses an attempt or checklist it cannot read (%j)", async (id) => {
    const { adapter, rpc } = setup();
    for (const pair of [[checklist, id], [id, wire.a], [undefined, wire.a]]) {
      await expect(adapter.resolveEmergencyChecklist(actor, ...pair)).rejects.toMatchObject({ details: "emergency_alert_attempt_required" });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  // The database of today (#16551 not applied) names no attempt anywhere. The
  // same call, on a database that does, closes a checklist's first alert only.
  it("answers an alert that came without an attempt through the call every database has", async () => {
    const { adapter, rpc, keys } = setup();
    rpc.mockResolvedValueOnce({ data: { id: checklist, status: "resolved", resolvedAt: resolved.data.resolvedAt } });
    await expect(adapter.resolveEmergencyChecklist(actor, checklist, null)).resolves.toMatchObject({ status: "resolved" });
    expect(rpc.mock.calls).toEqual([["resolve_member_emergency_checklist", { p_checklist_id: checklist, p_idempotency_key: keys()[0] }]]);
  });

  it("never falls back to that call for an alert that has an attempt", async () => {
    const { rpc, close } = setup();
    rpc.mockResolvedValue({ error: { code: "PGRST202", message: "Could not find the function" }, status: 404 });
    await expect(close()).rejects.toMatchObject({ details: "emergency_alert_resolution_paused" });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([wire.resolve]);
  });

  it("takes the answer to a send from a database that names no attempts", async () => {
    const { adapter, rpc } = setup();
    const { attemptId: _attempt, replayed: _replayed, ...today } = sentAlert;
    rpc.mockResolvedValue({ data: today });
    await expect(adapter.alertEmergencySteward(actor, input)).resolves.toEqual(today);
  });

  it.each([null, { id: reader }, { attemptId: wire.b }, { status: "alerted" }, { replayed: 1 }, { resolvedAt: null }])(
    "keeps the unanswered key after an invalid receipt %j", async (invalid) => {
      const { rpc, close, keys } = setup();
      rpc.mockResolvedValueOnce({ data: invalid && { ...resolved.data, ...invalid } }).mockResolvedValue(receipt(wire.a, true));
      await expect(close()).rejects.toMatchObject({ details: "emergency_alert_operation_conflict" });
      await expect(close()).resolves.toMatchObject({ replayed: true });
      await close();
      expect(keys()[1]).toBe(keys()[0]);
      expect(keys()[2]).not.toBe(keys()[0]);
    });

  it("does not transfer an unanswered key to another person, organization or attempt", async () => {
    const { rpc, close, keys } = setup();
    rpc.mockRejectedValue(new TypeError("Network request failed"));
    for (const request of [() => close(), () => close(wire.a, { ...actor, userId: wire.b }),
      () => close(wire.a, { ...actor, selectedOrganizationId: wire.b }), () => close(wire.b), () => close()]) {
      await expect(request()).rejects.toThrow();
    }
    expect(new Set(keys())).toHaveLength(4);
    expect(keys()[0]).toBe(keys()[4]);
    expect(rpc.mock.calls[0]).toEqual([wire.resolve, {
      p_checklist_id: checklist, p_expected_attempt_id: wire.a, p_idempotency_key: keys()[0],
    }]);
  });

  it("a definite refusal settles the old operation", async () => {
    const { rpc, close, keys } = setup();
    rpc.mockResolvedValueOnce(wire.changed).mockResolvedValueOnce(resolved);
    await expect(close()).rejects.toMatchObject({ details: "emergency_alert_changed" });
    await close();
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it("never announces replayed sends or unverified legacy retries as newly saved edits", async () => {
    const { rpc, adapter, keys } = setup();
    rpc.mockResolvedValueOnce({ data: { ...sentAlert, replayed: true } })
      .mockResolvedValueOnce({ error: { code: "22023", details: "emergency_alert_retry_unconfirmed" } })
      .mockResolvedValueOnce({ data: { ...sentAlert, attemptId: null } });
    for (let index = 0; index < 3; index += 1) {
      await expect(adapter.alertEmergencySteward(actor, input)).rejects.toMatchObject({ details: "emergency_alert_retry_unconfirmed" });
    }
    expect(new Set(keys())).toHaveLength(3);
  });

  it("restricted send needs no saved-note read and never reissues a replay", async () => {
    const { rpc, adapter, keys } = setup();
    const restricted = { ...actor, sessionPinRestrictionConfirmed: true };
    const original = { ...sentAlert, newerKept: true, stewardsNotified: 0 };
    rpc.mockResolvedValueOnce({ data: original }).mockResolvedValueOnce({ data: { ...original, replayed: true } });
    await expect(adapter.alertEmergencySteward(restricted, input)).resolves.toEqual(original);
    await expect(adapter.alertEmergencySteward(restricted, input)).rejects.toMatchObject({ details: "emergency_alert_retry_unconfirmed" });
    expect(rpc.mock.calls).toEqual(keys().map((key) => ["alert_member_emergency_steward", {
      p_scenario: input.scenario, p_notes: input.notes, p_completed_steps: [0], p_idempotency_key: key,
    }]));
    expect(new Set(keys())).toHaveLength(2);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it.each([{ code: "PGRST202" }, { status: 404 }])("still alerts through a database that does not take the comparison yet (%j)", async (failure) => {
    const { rpc, adapter, keys } = setup();
    rpc.mockResolvedValueOnce(failure.status ? { error: {}, ...failure } : { error: failure }).mockResolvedValue({ data: sentAlert });
    await expect(adapter.alertEmergencySteward(actor, { ...input, over: input })).resolves.toEqual(sentAlert);
    // The first call was not known there, so nothing ran: the same alert goes once more as before.
    expect(rpc.mock.calls.map(([, args]) => args.p_expected)).toEqual([{ notes: input.notes, completed_steps: [0], sent: [] }, undefined]);
    expect(new Set(keys())).toHaveLength(1);
  });

  it.each([null, undefined, "false"])("never assumes an invalid newerKept (%j) means saved", async (newerKept) => {
    const { rpc, adapter } = setup();
    rpc.mockResolvedValue({ data: { ...sentAlert, newerKept } });
    await expect(adapter.alertEmergencySteward(actor, { ...input, over: input })).rejects.toMatchObject({
      details: "emergency_alert_retry_unconfirmed",
    });
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("uses fresh intent for a deliberate send after zero reach", async () => {
    const { rpc, adapter, keys } = setup();
    rpc.mockResolvedValueOnce({ data: { ...sentAlert, stewardsNotified: 0 } })
      .mockResolvedValueOnce({ data: { ...sentAlert, attemptId: wire.b } });
    await expect(adapter.alertEmergencySteward(actor, input)).resolves.toMatchObject({ stewardsNotified: 0 });
    await expect(adapter.alertEmergencySteward(actor, input)).resolves.toMatchObject({ attemptId: wire.b });
    expect(keys()[0]).not.toBe(keys()[1]);
    expect(rpc.mock.calls[0]).toEqual(["alert_member_emergency_steward", {
      p_scenario: input.scenario, p_completed_steps: [0], p_notes: input.notes, p_idempotency_key: keys()[0],
    }]);
  });

  it("an unanswered Resolve times out without retrying, then keeps its key", async () => {
    vi.useFakeTimers();
    try {
      const { rpc, close, keys } = setup();
      rpc.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(resolved);
      const answer = expect(close()).rejects.toMatchObject({ name: "TimeoutError" });
      await vi.advanceTimersByTimeAsync(30_001);
      await answer;
      expect(rpc).toHaveBeenCalledOnce();
      await close();
      expect(keys()[1]).toBe(keys()[0]);
    } finally { vi.useRealTimers(); }
  });

  it("a Resolve that names only the checklist holds its place until it is answered (#16718)", async () => {
    vi.useFakeTimers();
    try {
      const { rpc, adapter } = setup();
      let answer;
      rpc.mockReturnValueOnce(new Promise((done) => { answer = done; }));
      let settled = false;
      const press = adapter.resolveEmergencyChecklist(actor, checklist, null).finally(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(89_000);
      expect(settled).toBe(false); // a second press now could let this one close a newer alert
      answer({ data: { id: checklist, status: "resolved" } });
      await expect(press).resolves.toMatchObject({ status: "resolved" });
      expect(rpc.mock.calls.map(([name]) => name)).toEqual(["resolve_member_emergency_checklist"]);
    } finally { vi.useRealTimers(); }
  });

  it.each([
    [true, "Line 2 has stopped.\n\nAlso saved:\nRosa saw it.", [0, 1, 2], "Line 2 has stopped.", [0, 1]],
    [true, "Room 4.\r\nCome.\n\nTambién guardado:\nAntes", [], " Room 4.\nCome. ", []],
    [true, "Line 2 has stopped.\n\nAlso saved:\nRosa saw it.", [], "Line 2\u000b has\u0007 stopped.", []], // pasted
    [false, "Rosa saw it.", [0, 1], "Line 2 has stopped.", [0]], // the newer notes stayed alone
    [false, "Room 13", [], "Room 1", []],
    [false, "Line 2 has stopped.\nRosa saw it.", [1], "Line 2 has stopped.", [0]], // a tick is missing
    [false, "Rosa saw it.", [0], "  ", [0]], // nothing was typed
  ])("tells whether stored notes hold the typed ones: %s for %j", (held, notes, completedSteps, typed, ticks) => {
    expect(holdsTypedWork({ notes, completedSteps }, { notes: typed, completedSteps: ticks })).toBe(held);
  });

  it.each([["changed", "changed"], ["attempt_required", "update_required"], ["operation_conflict", "unconfirmed"],
    ["resolution_paused", "unavailable"]])("maps %s without disclosing raw errors", (suffix, reason) => {
    expect(classifyEmergencyResolveError({ code: "22023", details: "emergency_alert_" + suffix })).toBe(reason);
  });
});
