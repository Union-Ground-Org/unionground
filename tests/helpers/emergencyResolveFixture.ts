// Synthetic transport only. Both screens use the actual readers, normalizer,
// adapter, and retry-key store. Responses are scripted, never inferred from
// what a putative server would do with these arguments.
import assert from "node:assert/strict";

export const reader = "11111111-1111-4111-8111-111111111111";
export const organization = "22222222-2222-4222-8222-222222222222";
const member = "33333333-3333-4333-8333-333333333333";
export const checklist = "44444444-4444-4444-8444-444444444444";
const sameTime = "2026-12-24T07:33:13.123456Z";
export const first = "Meeting in the front office";
export const second = "Another meeting in the break room";
type Args = Record<string, unknown>;
export type Reply = { data: unknown; error: unknown; status?: number };
export const ok = (data: unknown): Reply => ({ data, error: null });
const failure = (code: string, message: string, details = "", status = 400): Reply =>
  ({ data: null, error: { code, message, details, hint: null }, status });

export const wire = {
  a: "a71bb910-319d-4a73-b528-086d5af6ec73",
  b: "d354fc9c-2bba-403e-9e48-4b61b7909fd3",
  full: "attemptId",
  short: "alert_attempt_id",
  resolve: "resolve_member_emergency_alert_attempt",
  expected: (args: Args) => args.p_expected_attempt_id,
  changed: failure("22023", "emergency alert changed", "emergency_alert_changed"),
};

export const already = failure("22023", "emergency alert already resolved", "emergency_alert_already_resolved");
export const offline = failure("", "TypeError: Network request failed", "", 0);
export const denied = failure("42501", "not allowed", "", 403);
export const mfa = failure("42501", "mfa required", "", 403);
export const missing = failure("PGRST202", "Could not find the function", "", 404);
export const absent = failure("", "Not found", "", 404);
export const receipt = (attemptId: string, replayed = false) => ok({ id: checklist, status: "resolved", resolvedAt: sameTime, attemptId, replayed });
export const resolved = receipt(wire.a);
export const sentAlert = {
  id: checklist, attemptId: wire.a, status: "alerted", alertedAt: sameTime, stewardsNotified: 1, replayed: false, newerKept: false,
};
export type Entrance = "own" | "leading" | "inline" | "short";
export const label = (entry: Entrance) => entry === "own" ? "Mark alert resolved" : "Resolve alert";

export function fixture(entry: Entrance) {
  const calls: Args[] = [];
  const state = {
    reach: undefined as number | undefined, send: null as Reply | null, sends: [] as Args[],
    spanish: false, fullGate: null as Promise<void> | null,
    revision: wire.a as typeof wire.a | undefined, notes: first, open: true, memberOnly: entry === "own",
    unavailable: entry === "short" ? offline : null as Reply | null,
    answer: async (): Promise<Reply> => wire.changed,
    shortGate: null as Promise<void> | null, held: false, updatedAt: sameTime,
    hats: [] as unknown[], calls,
    rpc: async (name: string, args: Args) => {
      if (name === "alert_member_emergency_steward") {
        state.sends.push({ ...args });
        return state.send ?? offline;
      }
      if (name === wire.resolve || name === "resolve_member_emergency_checklist") {
        calls.push({ ...args, rpc: name });
        return state.answer();
      }
      if (name === "get_member_support_workspace") {
        state.hats.push(args.p_selected_hat);
        if (state.fullGate) await state.fullGate;
        const row = {
          id: checklist, memberUserId: entry === "own" ? reader : member, memberLabel: "Alex Member",
          scenario: "disciplinary_meeting", status: "alerted", completedSteps: [0], notes: state.notes,
          alertedAt: sameTime, updatedAt: state.updatedAt, stewardsNotified: state.reach ?? (state.send ? 0 : 1),
          ...(state.revision === undefined ? {} : { [wire.full]: state.revision }),
        };
        return state.unavailable ?? ok({
          state: "ready", organizationId: organization, staff: !state.memberOnly,
          supportAccess: { mode: state.memberOnly ? "member" : "steward" },
          emergencyChecklists: state.open && (!state.memberOnly || entry === "own") ? [row] : [],
        });
      }
      if (name === "list_member_handoffs_v2") return ok({ items: [], nextCursor: null });
      return ok(null);
    },
    from(table: string) {
      let selected: string[] = [];
      const query = {
        select(columns: string) { selected = columns.split(",").map((key) => key.trim()); return query; },
        eq: () => query, neq: () => query, order: () => query, in: () => query, limit: () => query,
        maybeSingle: async () => ok(null),
        async then(done: (reply: Reply) => void) {
          if (table === "member_profiles") return done(ok([{ id: member, full_name: "Alex Member" }]));
          if (table !== "member_emergency_checklists" || entry !== "short" || !state.open || state.memberOnly) return done(ok([]));
          const row: Args = {
            id: checklist, member_user_id: member, scenario: "disciplinary_meeting", status: "alerted",
            completed_steps: [0], notes: state.notes, alerted_at: sameTime, updated_at: state.updatedAt, stewards_notified: 1,
            ...(state.revision === undefined ? {} : { [wire.short]: state.revision }),
          };
          if (state.revision === undefined && selected.includes(wire.short)) {
            return done(failure("42703", "column member_emergency_checklists.alert_attempt_id does not exist"));
          }
          if (state.shortGate) { state.held = true; await state.shortGate; }
          return done(ok([Object.fromEntries(Object.entries(row).filter(([key]) => selected.includes(key) || selected.includes("*")))]));
        },
      };
      return query;
    },
    reopen() { state.revision = wire.b; state.notes = second; },
  };
  return state;
}
export type Transport = ReturnType<typeof fixture>;

export function checkAttempt(call: Args, revision: typeof wire.a) {
  assert.equal(call.p_checklist_id, checklist);
  assert.ok(call.p_idempotency_key);
  assert.equal(call.rpc, wire.resolve);
  assert.equal(wire.expected(call), revision,
    "Resolve must send the revision read for the displayed attempt; sent fields: " + Object.keys(call).join(", "));
}
