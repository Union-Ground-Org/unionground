// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { coordinatorAddCaseNote, coordinatorLogCaseContact, coordinatorRecordCaseOutcome, coordinatorUpdateCase } from "../src/lib/memberApi.js";
import { addCaseworkCaseNote } from "../src/lib/caseworkApi.js";
import { unansweredNoteKey } from "../src/features/caseNotes/unansweredNote.js";

function client() {
  const rpc = vi.fn(async () => ({ data: { ok: true }, error: null }));
  return { rpc, client: { rpc } };
}

describe("coordinator case write API", () => {
  it("forwards status, deadline and the mandatory reason, and intentionally ignores a supplied step because step changes use the procedure transition path", async () => {
    const { client: api, rpc } = client();
    await coordinatorUpdateCase(api, "case-1", { status: "active", step: "Step 3", deadline: "2026-09-01", reason: "Employer granted extension" });
    expect(rpc).toHaveBeenCalledWith("coordinator_update_case", { p_case_id: "case-1", p_status: "active", p_step: null, p_deadline: "2026-09-01", p_reason: "Employer granted extension" });
  });

  it("routes notes through the coordinator-only atomic writer", async () => {
    const { client: api, rpc } = client();
    await coordinatorAddCaseNote(api, "case-1", "Demand filed");
    expect(rpc).toHaveBeenCalledWith("coordinator_add_case_note", { p_case_id: "case-1", p_body: "Demand filed" });
  });

  // #16240: a note goes out under its key. Only a database that does not know
  // the key gets the call without one; it says so before it writes.
  it.each([
    ["the plain note", "coordinator_add_case_note", (api, key) => coordinatorAddCaseNote(api, "case-1", "Demand filed", key), { p_case_id: "case-1", p_body: "Demand filed" }],
    ["the note with mentions", "casework_add_case_note", (api, key) => addCaseworkCaseNote(api, "case-1", "Demand filed", ["u1"], key), { p_case_id: "case-1", p_body: "Demand filed", p_mention_ids: ["u1"] }],
  ])("sends %s under its key, and without it only where the database does not know it", async (_what, name, send, plain) => {
    const keyed = { ...plain, p_operation_id: "k1" };
    const known = vi.fn().mockResolvedValue({ data: { id: "n1" }, error: null });
    await expect(send({ rpc: known }, "k1")).resolves.toEqual({ id: "n1" });
    expect(known.mock.calls).toEqual([[name, keyed]]);

    const signature = Object.keys(keyed).sort().join(", ");
    const unknown = { status: 404, data: null, error: { code: "PGRST202",
      message: `Could not find the function public.${name}(${signature}) in the schema cache`,
      details: `Searched for the function public.${name} with parameters ${signature} or with a single unnamed json/jsonb parameter, but no matches were found in the schema cache.` } };
    const older = vi.fn().mockResolvedValueOnce(unknown).mockResolvedValue({ data: { id: "n2" }, error: null });
    await expect(send({ rpc: older }, "k1")).resolves.toEqual({ id: "n2" });
    expect(older.mock.calls).toEqual([[name, keyed], [name, plain]]);

    const lost = { status: 0, data: null, error: { code: "", message: "TypeError: Failed to fetch" } };
    const lostKeyed = vi.fn().mockResolvedValue(lost);
    const failure = await send({ rpc: lostKeyed }, "k1").catch((error) => error);
    expect(lostKeyed).toHaveBeenCalledOnce();
    expect(unansweredNoteKey(failure)).toBe("caseNotes.stewardSendAgain");
    const keyless = await send({ rpc: vi.fn().mockResolvedValueOnce(unknown).mockResolvedValue(lost) }, "k1").catch((error) => error);
    expect(unansweredNoteKey(keyless)).toBe("caseNotes.stewardUnconfirmed");
    const refused = await send({ rpc: vi.fn().mockResolvedValue({ status: 403, data: null, error: { code: "42501", message: "no" } }) }, "k1").catch((error) => error);
    expect(unansweredNoteKey(refused)).toBe("");
    // A call that throws instead of answering says it too.
    const thrown = await send({ rpc: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) }, "k1").catch((error) => error);
    expect(unansweredNoteKey(thrown)).toBe("caseNotes.stewardSendAgain");
  });

  it("preserves structured contact evidence", async () => {
    const { client: api, rpc } = client();
    await coordinatorLogCaseContact(api, "case-1", { type: "phone", direction: "outbound", summary: "Called HR", contactedAt: "2026-08-10T14:00:00Z" });
    expect(rpc).toHaveBeenCalledWith("coordinator_log_case_contact", { p_case_id: "case-1", p_contact_type: "phone", p_direction: "outbound", p_summary: "Called HR", p_contacted_at: "2026-08-10T14:00:00Z" });
  });

  // #15869 (067259): with whom the contact was, under a key made once for it. Only a
  // database that does not know the call yet gets the first one, once.
  const CONTACT = { with: "management", type: "phone", direction: "outbound", summary: "Called HR", contactedAt: "2026-08-10T14:00:00Z", requestKey: "k1" };
  const CONTACT_WITH = ["coordinator_log_case_contact_with", { p_case_id: "case-1", p_contact_with: "management", p_contact_type: "phone", p_direction: "outbound", p_summary: "Called HR", p_contacted_at: "2026-08-10T14:00:00Z", p_operation_id: "k1" }];
  const CONTACT_FIRST = ["coordinator_log_case_contact", { p_case_id: "case-1", p_contact_type: "phone", p_direction: "outbound", p_summary: "Called HR", p_contacted_at: "2026-08-10T14:00:00Z" }];
  const MISSING = { status: 404, data: null, error: { code: "PGRST202", message: "Could not find the function" } };
  const NOT_MISSING = [
    ["a lost answer", { status: 0, data: null, error: { code: "", message: "TypeError: Failed to fetch" } }],
    ["a gateway's answer", { status: 502, data: null, error: { message: "Bad Gateway" } }],
    ["a refusal", { status: 400, data: null, error: { code: "22023", message: "invalid contact time" } }],
    ["practice in the shared demo", { status: 403, data: null, error: { code: "42501", message: "practice", hint: "shared-demo-practice-only" } }],
    ["another date on the issue", { status: 409, data: null, error: { code: "PT409", message: "case deadline changed" } }],
  ];

  it("says with whom a contact was, under its key", async () => {
    const rpc = vi.fn(async () => ({ data: { id: "c1", with: "management" }, error: null }));
    await expect(coordinatorLogCaseContact({ rpc }, "case-1", CONTACT)).resolves.toEqual({ id: "c1", with: "management" });
    expect(rpc.mock.calls).toEqual([CONTACT_WITH]);
  });

  it.each([["by its code", MISSING], ["by a bare 404", { status: 404, data: null, error: { message: "" } }]])("logs the contact the first way where the database does not know the call, told %s", async (_how, missing) => {
    const rpc = vi.fn().mockResolvedValueOnce(missing).mockResolvedValue({ data: { id: "c1" }, error: null });
    await expect(coordinatorLogCaseContact({ rpc }, "case-1", CONTACT)).resolves.toEqual({ id: "c1" });
    expect(rpc.mock.calls).toEqual([CONTACT_WITH, CONTACT_FIRST]);
  });

  it.each(NOT_MISSING)("does not log a contact the first way after %s", async (_what, answer) => {
    const rpc = vi.fn(async () => answer);
    await expect(coordinatorLogCaseContact({ rpc }, "case-1", CONTACT)).rejects.toBeTruthy();
    expect(rpc.mock.calls).toEqual([CONTACT_WITH]);
  });

  // #15869 (067259): a later deadline goes with the day the page showed.
  const LATER = { deadline: "2026-09-01", reason: "Extension", deadlineSeen: "2026-08-01", expectedUpdatedAt: "2026-07-01T10:00:00Z" };
  const ROW = { p_case_id: "case-1", p_step: null, p_reason: "Extension", p_deadline: "2026-09-01" };
  const DATED = ["coordinator_update_case", { ...ROW, p_status: null, p_articles: null, p_expected_updated_at: "2026-07-01T10:00:00Z", p_expected_deadline: "2026-08-01" }];
  const VERSIONED = ["coordinator_update_case", { ...ROW, p_status: null, p_articles: null, p_expected_updated_at: "2026-07-01T10:00:00Z" }];
  const FIRST = ["coordinator_update_case", ROW];

  it("sends the day the page showed with a later deadline, or that there was none", async () => {
    const { client: api, rpc } = client();
    await coordinatorUpdateCase(api, "case-1", LATER);
    await coordinatorUpdateCase(api, "case-1", { deadline: "2026-09-01", status: "active", articles: "Art. 3", reason: "Extension", deadlineSeen: "" });
    expect(rpc.mock.calls).toEqual([DATED, ["coordinator_update_case", { ...ROW, p_status: "active", p_articles: "Art. 3", p_expected_updated_at: null, p_expected_deadline: null }]]);
  });

  it("goes back one form at a time where the database does not know them", async () => {
    const rpc = vi.fn().mockResolvedValueOnce(MISSING).mockResolvedValue({ data: { ok: true }, error: null });
    await coordinatorUpdateCase({ rpc }, "case-1", LATER);
    expect(rpc.mock.calls).toEqual([DATED, VERSIONED]);
    const older = vi.fn().mockResolvedValueOnce(MISSING).mockResolvedValueOnce(MISSING).mockResolvedValue({ data: { ok: true }, error: null });
    await coordinatorUpdateCase({ rpc: older }, "case-1", LATER);
    expect(older.mock.calls).toEqual([DATED, VERSIONED, FIRST]);
  });

  it.each(NOT_MISSING)("sends a later deadline once after %s", async (_what, answer) => {
    const rpc = vi.fn(async () => answer);
    await expect(coordinatorUpdateCase({ rpc }, "case-1", LATER)).rejects.toBeTruthy();
    expect(rpc.mock.calls).toEqual([DATED]);
  });

  it("leaves an earlier day and a save without a deadline in their own calls", async () => {
    const { client: api, rpc } = client();
    await coordinatorUpdateCase(api, "case-1", { deadline: "2026-07-15", reason: "Extension", deadlineFrom: "2026-08-01", deadlineSeen: "2026-08-01" });
    await coordinatorUpdateCase(api, "case-1", { status: "active", reason: "Extension", deadlineSeen: "2026-08-01" });
    expect(rpc.mock.calls).toEqual([
      ["coordinator_move_case_deadline_earlier", { p_case_id: "case-1", p_reason: "Extension", p_deadline: "2026-07-15", p_expected_deadline: "2026-08-01" }],
      ["coordinator_update_case", { p_case_id: "case-1", p_step: null, p_reason: "Extension", p_status: "active" }],
    ]);
  });

  it("records outcomes separately from ordinary status edits", async () => {
    const { client: api, rpc } = client();
    await coordinatorRecordCaseOutcome(api, "case-1", { outcome: "settled", summary: "Back pay restored" });
    expect(rpc).toHaveBeenCalledWith("coordinator_record_case_outcome", { p_case_id: "case-1", p_outcome: "settled", p_summary: "Back pay restored" });
  });
});
