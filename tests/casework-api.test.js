import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as casework from "../src/lib/caseworkApi.js";

function query(data = [], { count = undefined, error = null } = {}) {
  const result = { data, error, count };
  const chain = {};
  for (const method of ["select", "eq", "in", "gte", "lt", "order", "limit", "insert", "ilike", "filter", "or", "range"]) chain[method] = vi.fn(() => chain);
  chain.single = vi.fn(async () => result);
  chain.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
  chain.catch = (reject) => Promise.resolve(result).catch(reject);
  return chain;
}

function clientFor(rows = {}) {
  const queries = new Map();
  const client = {
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: "actor-1" } }, error: null })) },
    rpc: vi.fn(async (name, args) => ({ data: { name, args }, error: null })),
    from: vi.fn((table) => {
      const configured = rows[table];
      const row = configured && Object.hasOwn(configured, "data") ? configured : { data: configured ?? [] };
      const chain = query(row.data, row);
      queries.set(table, chain);
      return chain;
    }),
  };
  return { client, queries };
}

describe("management behavior window counts", () => {
  const now = Date.parse("2026-10-20T16:00:00Z");
  beforeEach(() => { vi.spyOn(Date, "now").mockReturnValue(now); });
  afterEach(() => { vi.restoreAllMocks(); });
  const row = (index, person = "manager-a", occurredAt = "2026-10-19T12:00:00Z") => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    management_person_id: person,
    occurred_at: occurredAt,
  });
  function cappedClient(rows, failRequest = null, cap = 1000) {
    const requests = [];
    return {
      requests,
      from(table) {
        expect(table).toBe("casework_management_entries");
        const request = { ids: null, since: null, after: null, order: null, limit: cap };
        requests.push(request);
        const number = requests.length;
        const chain = {
          select() { return chain; },
          in(column, ids) { expect(column).toBe("management_person_id"); request.ids = ids; return chain; },
          gte(column, since) { expect(column).toBe("occurred_at"); request.since = since; return chain; },
          gt(column, after) { expect(column).toBe("id"); request.after = after; return chain; },
          order(column) { request.order = column; return chain; },
          limit(limit) { request.limit = Math.min(limit, cap); return chain; },
          then(resolve, reject) {
            if (number === failRequest) return Promise.resolve({ data: null, error: { message: "permission denied", code: "42501" } }).then(resolve, reject);
            let selected = rows.filter((item) => (!request.ids || request.ids.includes(item.management_person_id))
              && (!request.since || item.occurred_at >= request.since)
              && (!request.after || item.id > request.after));
            if (request.order) selected = [...selected].sort((a, b) => a[request.order].localeCompare(b[request.order]));
            return Promise.resolve({ data: selected.slice(0, request.limit), error: null }).then(resolve, reject);
          },
        };
        return chain;
      },
    };
  }

  it("counts all incidents beyond a capped page with stable unique boundaries", async () => {
    const rows = [...Array.from({ length: 1000 }, (_, index) => row(index)), row(1000, "manager-b")].reverse();
    const client = cappedClient(rows);
    expect(await casework.loadCaseworkManagementWindow(client, ["manager-a", "manager-b"], 90))
      .toEqual({ "manager-a": 1000, "manager-b": 1 });
    for (const request of client.requests) {
      expect(request.ids).toEqual(["manager-a", "manager-b"]);
      expect(request.since).toBe("2026-07-22T16:00:00.000Z");
    }
  });

  it("keeps person and time-window filters on every count", async () => {
    const client = cappedClient([row(1), row(2, "manager-a", "2026-01-01T12:00:00Z"), row(3, "foreign-manager")]);
    expect(await casework.loadCaseworkManagementWindow(client, ["manager-a"], 90)).toEqual({ "manager-a": 1 });
    expect(client.requests[0].ids).toEqual(["manager-a"]);
  });

  it("continues when the backend returns fewer rows than the requested page size", async () => {
    const client = cappedClient([...Array.from({ length: 1000 }, (_, index) => row(index)), row(1000, "manager-b")], null, 200);
    expect(await casework.loadCaseworkManagementWindow(client, ["manager-a", "manager-b"], 90))
      .toEqual({ "manager-a": 1000, "manager-b": 1 });
  });

  it("proves completeness at the existing 5000-row bound", async () => {
    const client = cappedClient(Array.from({ length: 5000 }, (_, index) => row(index)));
    expect(await casework.loadCaseworkManagementWindow(client, ["manager-a"], 90)).toEqual({ "manager-a": 5000 });
  });

  it("refuses a window beyond the bound instead of returning partial counts", async () => {
    const client = cappedClient(Array.from({ length: 5001 }, (_, index) => row(index)));
    await expect(casework.loadCaseworkManagementWindow(client, ["manager-a"], 90)).rejects.toThrow(/row limit/i);
  });

  it("propagates a later-page refusal instead of returning the earlier counts", async () => {
    const client = cappedClient(Array.from({ length: 1001 }, (_, index) => row(index)), 2);
    await expect(casework.loadCaseworkManagementWindow(client, ["manager-a"], 90)).rejects.toMatchObject({ code: "42501" });
  });
});

describe("casework API", () => {
  it("requests the case date, clock and current Steward on the same case-scoped tools read", async () => {
    const { client, queries } = clientFor({ member_cases: { id: "case-1" } });
    await casework.loadCaseworkCase(client, "case-1");
    const read = queries.get("member_cases");
    expect(read.eq).toHaveBeenCalledWith("id", "case-1");
    expect(read.select.mock.calls[0][0].split(",")).toEqual(expect.arrayContaining(["deadline", "time_zone", "steward_user_id"]));
  });

  it("distinguishes an incomplete deadline response from zero steps", async () => {
    const { client } = clientFor({ member_cases: { id: "case-1" }, casework_deadlines: { data: null } });
    expect((await casework.loadCaseworkCase(client, "case-1")).deadlineReadIncomplete).toBe(true);
  });

  it("loads every case-scoped work family and groups deadline extensions", async () => {
    const { client } = clientFor({
      member_cases: { id: "case-1", organization_id: "org-1", chapter_id: "ch-1", step: "Intake" },
      casework_deadlines: [{ id: "deadline-1" }],
      casework_deadline_extensions: [{ id: "ext-1", deadline_id: "deadline-1" }],
      casework_checklists: [{ id: "list-1", casework_checklist_items: [{ id: "b", position: 2 }, { id: "a", position: 1 }] }],
    });
    const result = await casework.loadCaseworkCase(client, "case-1");
    expect(result.scope.organization_id).toBe("org-1");
    expect(result.deadlines[0].extensions).toEqual([{ id: "ext-1", deadline_id: "deadline-1" }]);
    expect(result.checklists[0].items.map((item) => item.id)).toEqual(["a", "b"]);
    expect(client.from.mock.calls.flat()).toEqual(expect.arrayContaining([
      "casework_strength_analyses", "casework_deadlines", "casework_checklists",
      "casework_step_transitions", "casework_alerts", "casework_management_entries",
      "casework_retaliation_reports", "casework_entity_links", "casework_reminders",
    ]));
  });

  it("keeps another accessible case out of every selected-case read", async () => {
    const caseId = "case-selected";
    const otherCaseId = "case-other";
    const families = [
      ["casework_strength_analyses", "case_id", "strength"],
      ["casework_deadlines", "case_id", "deadlines"],
      ["casework_checklists", "case_id", "checklists"],
      ["casework_step_transitions", "case_id", "transitions"],
      ["casework_alerts", "case_id", "alerts"],
      ["casework_management_entries", "case_id", "management"],
      ["casework_retaliation_reports", "case_id", "retaliation"],
      ["casework_entity_links", "source_case_id", "links"],
      ["casework_reminders", "case_id", "reminders"],
      ["casework_access_grants", "case_id", "accessGrants"],
    ];
    const rows = Object.fromEntries(families.map(([table, column]) => [table, [
      { id: `${table}-selected`, [column]: caseId },
      { id: `${table}-other`, [column]: otherCaseId },
    ]]));
    rows.member_cases = [
      { id: caseId, organization_id: "org-1", chapter_id: "ch-1" },
      { id: otherCaseId, organization_id: "org-1", chapter_id: "ch-1" },
    ];
    const extension = { id: "extension-selected", deadline_id: "casework_deadlines-selected" };
    rows.casework_deadline_extensions = [
      extension,
      { id: "extension-other", deadline_id: "casework_deadlines-other" },
    ];
    const queries = new Map();
    const client = {
      rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
      from: vi.fn((table) => {
        const predicates = [];
        const selectedRows = () => rows[table].filter((row) => predicates.every((matches) => matches(row)));
        const chain = {};
        for (const method of ["select", "order", "limit"]) chain[method] = vi.fn(() => chain);
        chain.eq = vi.fn((column, value) => {
          predicates.push((row) => row[column] === value);
          return chain;
        });
        chain.in = vi.fn((column, values) => {
          predicates.push((row) => values.includes(row[column]));
          return chain;
        });
        chain.single = vi.fn(async () => ({ data: selectedRows()[0] ?? null, error: null }));
        chain.then = (resolve, reject) => Promise.resolve({ data: selectedRows(), error: null }).then(resolve, reject);
        queries.set(table, chain);
        return chain;
      }),
    };

    const result = await casework.loadCaseworkCase(client, caseId);

    expect(result.scope.id).toBe(caseId);
    expect(queries.get("member_cases").eq).toHaveBeenCalledExactlyOnceWith("id", caseId);
    for (const [table, column, projection] of families) {
      expect(queries.get(table).eq, table).toHaveBeenCalledExactlyOnceWith(column, caseId);
      expect(result[projection].map((row) => row.id), table).toEqual([`${table}-selected`]);
    }
    expect(queries.get("casework_deadline_extensions").in).toHaveBeenCalledExactlyOnceWith(
      "deadline_id", ["casework_deadlines-selected"],
    );
    expect(result.deadlines[0].extensions).toEqual([extension]);
  });

  it("handles an empty case workspace and rejects a missing case id", async () => {
    const { client } = clientFor({ member_cases: { id: "case-1", organization_id: "org-1", chapter_id: "ch-1" } });
    const result = await casework.loadCaseworkCase(client, "case-1");
    expect(result.deadlines).toEqual([]);
    expect(client.from).not.toHaveBeenCalledWith("casework_deadline_extensions");
    await expect(casework.loadCaseworkCase(client, "")).rejects.toThrow("Case id required");
  });

  const requiredCommands = [
    {
      rpc: "casework_score_case", label: "Score case",
      run: (client) => casework.scoreCaseworkCase(client, "case-1", { facts: 4 }),
      args: {
        p_case_id: "case-1", p_inputs: { facts: 4 },
        p_idempotency_key: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
      },
    },
    {
      rpc: "casework_revoke_access", label: "Revoke case access",
      run: (client) => casework.revokeCaseworkAccess(client, "grant-1"),
      args: { p_grant_id: "grant-1" },
    },
    {
      rpc: "casework_acknowledge_alert", label: "Acknowledge case alert",
      run: (client) => casework.acknowledgeCaseworkAlert(client, "alert-1", "Reviewed with member"),
      args: { p_alert_id: "alert-1", p_note: "Reviewed with member" },
    },
  ];

  it.each(requiredCommands)("sends $rpc with exact arguments and returns its response", async ({ rpc, run, args }) => {
    const { client } = clientFor();
    const data = { operation: rpc, confirmed: true };
    client.rpc.mockResolvedValueOnce({ data, error: null });

    await expect(run(client)).resolves.toBe(data);
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith(rpc, args);
    expect(client.from).not.toHaveBeenCalled();
  });

  it.each(requiredCommands)("propagates $rpc failures with their operation and code", async ({ run, label }) => {
    const { client } = clientFor();
    client.rpc.mockResolvedValueOnce({ data: null, error: { message: "outside case scope", code: "42501" } });

    await expect(run(client)).rejects.toMatchObject({
      message: `${label}: outside case scope`, code: "42501",
    });
  });

  it("gives separate scoring requests distinct idempotency keys", async () => {
    const { client } = clientFor();
    await casework.scoreCaseworkCase(client, "case-1", { facts: 4 });
    await casework.scoreCaseworkCase(client, "case-1", { facts: 4 });

    expect(client.rpc).toHaveBeenCalledTimes(2);
    const [first, second] = client.rpc.mock.calls.map(([, args]) => args.p_idempotency_key);
    expect(first).not.toBe(second);
  });

  it.each([undefined, ""])("sends an absent alert note as null (%s)", async (note) => {
    const { client } = clientFor();
    await casework.acknowledgeCaseworkAlert(client, "alert-1", note);
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith("casework_acknowledge_alert", {
      p_alert_id: "alert-1", p_note: null,
    });
  });

  it("routes the remaining case commands and inserts with the authenticated actor", async () => {
    const { client, queries } = clientFor();
    const scope = { id: "case-1", organization_id: "org-1", chapter_id: "ch-1" };
    await casework.setCaseworkRestriction(client, scope.id, true, "Sensitive witness information");
    await casework.grantCaseworkAccess(client, scope.id, "staff-2", "Preparing the step 2 meeting");
    expect(client.rpc).toHaveBeenCalledWith("casework_grant_access", { p_case_id: "case-1", p_grantee_user_id: "staff-2", p_reason: "Preparing the step 2 meeting" });
    // SEC-UG-CASEWORK-DEADLINES-ALERTS-INSERT-MISSING-EVENT-ROW-20260920:
    // creation is the audited RPC, never a direct insert.
    await casework.createCaseworkDeadline(client, scope, { kind: "filing", label: "  File response  ", dueAt: "2026-09-01", reminderAt: "" });
    expect(client.rpc).toHaveBeenCalledWith("casework_create_deadline", { p_case_id: "case-1", p_kind: "filing", p_label: "File response", p_due_at: "2026-09-01", p_reminder_at: null, p_operation_id: expect.any(String) });
    expect(queries.get("casework_deadlines")?.insert).toBeUndefined();
    await casework.requestCaseworkDeadlineExtension(client, "deadline-1", "2026-09-03", "Need records");
    await casework.decideCaseworkDeadlineExtension(client, "extension-1", "approved");
    await casework.advanceCaseworkStep(client, scope.id, "Intake", "Step 1", "Filed with management");
    await casework.createCaseworkAlert(client, scope, { kind: "deadline", severity: "high", message: "  Deadline approaching  ", escalationDueAt: "" });
    expect(client.rpc).toHaveBeenCalledWith("casework_create_alert", { p_case_id: "case-1", p_kind: "deadline", p_severity: "high", p_message: "Deadline approaching", p_escalation_due_at: null, p_operation_id: expect.any(String) });
    expect(queries.get("casework_alerts")?.insert).toBeUndefined();
    await casework.createCaseworkReminder(client, scope, { title: "  Call member  ", remindAt: "2026-09-02", recurrence: "" });
    expect(client.rpc).toHaveBeenCalledWith("create_my_case_reminder", { p_case_id: "case-1", p_title: "Call member", p_remind_at: "2026-09-02", p_recurrence: "none", p_operation_id: expect.any(String) });
    expect(queries.get("casework_reminders")?.insert).toBeUndefined();
    await casework.setCaseworkChecklistItem(client, "item-1", 1);
    await casework.logCaseworkManagementBehavior(client, scope.id, { displayName: "Manager", occurredAt: "2026-08-28", category: "meeting", summary: "Denied request" });
    await casework.addCaseworkManagementAddendum(client, "entry-1", "Follow-up details");
    await casework.linkCaseworkCases(client, scope.id, "case-2", "related");
    await casework.setCaseworkReminderStatus(client, "reminder-1", "snooze", null);
    for (const [, args] of client.rpc.mock.calls) {
      expect(args).not.toHaveProperty("p_organization_id");
      expect(args).not.toHaveProperty("p_chapter_id");
    }
  });

  it("loads and assembles bargaining, drafts, patterns, and templates", async () => {
    const { client, queries } = clientFor({
      casework_bargaining_workspaces: [{ id: "workspace-1" }],
      casework_bargaining_proposals: [{ id: "proposal-1", workspace_id: "workspace-1" }, { id: "proposal-2", workspace_id: "other" }],
      casework_bargaining_events: [{ id: "event-1", workspace_id: "workspace-1" }],
      casework_intake_drafts: [{ id: "draft-1" }],
      casework_retaliation_patterns: [{ id: "pattern-1" }],
      casework_checklist_templates: [{ id: "template-1" }],
    });
    const result = await casework.loadCaseworkHub(client, "ch-1");
    const workspaces = queries.get("casework_bargaining_workspaces");
    expect(result.bargainingWorkspaceLimit).toBe(50);
    expect(workspaces.limit).toHaveBeenCalledExactlyOnceWith(result.bargainingWorkspaceLimit);
    expect(workspaces.eq).toHaveBeenCalledExactlyOnceWith("chapter_id", "ch-1");
    expect(workspaces.order).toHaveBeenCalledExactlyOnceWith("updated_at", { ascending: false });
    expect(result.workspaces[0].proposals).toHaveLength(1);
    expect(result.workspaces[0].events).toHaveLength(1);
    const events = queries.get("casework_bargaining_events");
    expect(result.bargainingEventLimit).toBe(300);
    expect(result.bargainingEventsAtLimit).toBe(false);
    expect(events.limit).toHaveBeenCalledExactlyOnceWith(result.bargainingEventLimit);
    expect(events.in).toHaveBeenCalledExactlyOnceWith("workspace_id", ["workspace-1"]);
    expect(events.order).toHaveBeenCalledExactlyOnceWith("created_at", { ascending: false });
    expect(result.templates).toEqual([{ id: "template-1" }]);
    const templates = queries.get("casework_checklist_templates");
    expect(result.checklistTemplateLimit).toBe(100);
    expect(templates.limit).toHaveBeenCalledExactlyOnceWith(result.checklistTemplateLimit);
    expect(templates.eq.mock.calls).toEqual([["chapter_id", "ch-1"], ["active", true]]);
    expect(templates.order).toHaveBeenCalledExactlyOnceWith("updated_at", { ascending: false });
    await expect(casework.loadCaseworkHub(client, "")).rejects.toThrow("Chapter id required");
    const empty = clientFor().client;
    expect((await casework.loadCaseworkHub(empty, "ch-1")).workspaces).toEqual([]);
    expect(empty.from).not.toHaveBeenCalledWith("casework_bargaining_proposals");
  });

  it("reports when the shared bargaining timeline reaches its read limit", async () => {
    const { client } = clientFor({
      casework_bargaining_workspaces: [{ id: "workspace-1" }, { id: "workspace-2" }],
      casework_bargaining_events: Array.from({ length: 300 }, (_, id) => ({ id, workspace_id: "workspace-1" })),
    });
    const result = await casework.loadCaseworkHub(client, "ch-1");
    expect(result.bargainingEventsAtLimit).toBe(true);
    expect(result.workspaces.map(({ events }) => events.length)).toEqual([300, 0]);
  });

  it("covers hub mutation commands", async () => {
    const { client } = clientFor();
    await casework.createCaseworkChecklistTemplate(client, "ch-1", { caseType: "Scheduling", step: "Intake", title: "Start", items: [{ label: "Call" }] });
    await casework.createCaseworkBargainingWorkspace(client, "ch-1", "2027 bargaining");
    await casework.addCaseworkBargainingProposal(client, "workspace-1", { side: "union", title: "Article 3", body: "Language", responseDueAt: "" });
    await casework.transitionCaseworkBargainingProposal(client, "proposal-1", "proposed", "countered");
    await casework.addCaseworkBargainingEvent(client, "workspace-1", "pulse", "Caucus complete", "steady");
    await casework.setCaseworkBargainingStatus(client, "workspace-1", "draft", "live");
    await casework.saveCaseworkIntakeDraft(client, { chapterId: "ch-1", payload: { title: "Draft" } });
    await casework.scanCaseworkRetaliationPatterns(client, "ch-1");
    await casework.reviewCaseworkRetaliationPattern(client, "pattern-1", "reviewed", "No common actor");
    expect(client.rpc).toHaveBeenLastCalledWith("casework_review_retaliation_pattern", {
      p_pattern_id: "pattern-1", p_status: "reviewed", p_disposition: "No common actor", p_note: null, p_expected_reviewed_at: null,
    });
    // #15526: the review last seen goes back as the text that was read, to the microsecond.
    await casework.reviewCaseworkRetaliationPattern(client, "pattern-1", "reviewed", "", "Note", "2026-12-23T08:00:00.123456+00:00");
    expect(client.rpc).toHaveBeenLastCalledWith("casework_review_retaliation_pattern", {
      p_pattern_id: "pattern-1", p_status: "reviewed", p_disposition: null, p_note: "Note", p_expected_reviewed_at: "2026-12-23T08:00:00.123456+00:00",
    });
    await casework.submitCaseworkRetaliationReport(client, { caseId: "case-1", incidentAt: "2026-08-28", managementPerson: "Manager", protectedActivity: "Filed", adverseAction: "Schedule changed" });
    await casework.withdrawCaseworkRetaliationReport(client, "report-1", "Revise details");
    await casework.bulkUpdateCaseworkCases(client, ["case-1"], "active", { step: "must-not-pass" });
    expect(client.rpc).toHaveBeenLastCalledWith("casework_bulk_update_cases", expect.objectContaining({
      p_next_status: null,
      p_next_step: null,
    }));
    expect(client.rpc).toHaveBeenCalledTimes(13);
  });

  it("loads member reports and filtered, paginated case history", async () => {
    const { client, queries } = clientFor({
      casework_retaliation_reports: [{ id: "report-1" }],
      member_cases: { data: [{ id: "case-1", user_id: "member-1" }, { id: "case-2", user_id: null }], count: 7 },
      member_profiles: [{ id: "member-1", full_name: "Member One" }],
    });
    expect(await casework.loadMemberRetaliationReports(client, "case-1")).toEqual([{ id: "report-1" }]);
    const result = await casework.loadCaseworkHistory(client, { page: 2, status: "active", caseType: "Scheduling", step: "Step%,1", restricted: "restricted", search: " GRV%,1 " });
    expect(result).toMatchObject({ total: 7, page: 2, pageSize: 50 });
    expect(result.rows[0].member.full_name).toBe("Member One");
    expect(queries.get("member_cases").range).toHaveBeenCalledWith(100, 149);
    expect(queries.get("member_cases").ilike).toHaveBeenCalledWith("step", "%Step1%");
    expect(queries.get("member_cases").or).toHaveBeenCalledWith('reference.ilike."%GRV1%",title.ilike."%GRV1%",user_id.in.(member-1)');
    const standard = clientFor({ member_cases: [] });
    const empty = await casework.loadCaseworkHistory(standard.client, { page: -1, status: "all", restricted: "standard", search: " %,% " });
    expect(empty).toMatchObject({ rows: [], total: 0, page: 0 });
    expect(standard.client.from).not.toHaveBeenCalledWith("member_profiles");
  });

  it("surfaces auth and database failures instead of optimistic fiction", async () => {
    const { client } = clientFor();
    client.rpc.mockResolvedValueOnce({ data: null, error: { message: "case not found", code: "P0002" } });
    await expect(casework.setCaseworkRestriction(client, "missing", true, "Sensitive")).rejects.toThrow("case not found");
    client.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    await expect(casework.loadCaseworkHistory(client)).rejects.toThrow("Authenticated actor required");
    client.auth.getUser.mockResolvedValueOnce({ data: null, error: { code: "401" } });
    await expect(casework.createCaseworkDeadline(client, { id: "case-1" }, {})).rejects.toThrow();
  });
});

// Keep the casework composition assertions independent of HTTP transport.
vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => name === "list_retaliation"
  ? client.from("casework_retaliation_reports").select("*").eq("case_id", args.caseId).order("created_at", { ascending: false }).then(result => ({ ...result, data: { reports: result.data, nextCursor: null } }))
  : client.rpc(name, args) }));

describe("coordinator deadlines card API", () => {
  // REQ-UNIONGROUND-STEWARD-CASE-STEP-DEADLINE-AND-TITLE-CONTROLS-20261006
  it("reads open procedural clocks only for the named cases, soonest first", async () => {
    const pages = [[{ id: "d-1", case_id: "case-1", kind: "response", label: "County answer due", due_at: "2026-10-16T21:00:00Z", status: "active", time_zone: "America/Denver" }], []];
    const chains = [];
    const client = { from: vi.fn((table) => { expect(table).toBe("casework_deadlines"); const chain = query(pages[chains.length]); chains.push(chain); return chain; }) };
    const rows = await casework.listOpenCaseworkDeadlines(client, ["case-1", "case-2", "case-1", ""]);
    expect(rows).toEqual([{ id: "d-1", caseId: "case-1", kind: "response", label: "County answer due", dueAt: "2026-10-16T21:00:00Z", status: "active", timeZone: "America/Denver" }]);
    expect(chains).toHaveLength(2);
    for (const chain of chains) {
      expect(chain.in).toHaveBeenCalledWith("case_id", ["case-1", "case-2"]);
      expect(chain.in).toHaveBeenCalledWith("status", ["active", "extended", "missed"]);
    }
    expect(chains[0].order).toHaveBeenCalledWith("due_at");
  });

  it("keeps both bounded clock reads working before the stored zone column arrives", async () => {
    const missing = { code: "42703", message: "column casework_deadlines.time_zone does not exist" };
    const legacyRow = { id: "legacy", case_id: "case-1", kind: "hearing", due_at: "2026-10-16T21:00:00Z", status: "active" };
    const before = query(null, { error: missing });
    const after = query(null, { error: missing });
    const legacyAhead = query([legacyRow]);
    const legacyPast = query([]);
    const client = { from: vi.fn().mockReturnValueOnce(before).mockReturnValueOnce(after)
      .mockReturnValueOnce(legacyAhead).mockReturnValueOnce(legacyPast) };

    const rows = await casework.listOpenCaseworkDeadlines(client, ["case-1"], { now: "2026-10-16T12:00:00Z" });

    expect(rows).toEqual([expect.objectContaining({ id: "legacy", timeZone: null })]);
    const columns = "id,case_id,kind,label,due_at,status";
    expect(before.select).toHaveBeenCalledWith(`${columns},time_zone`);
    expect(after.select).toHaveBeenCalledWith(`${columns},time_zone`);
    expect(legacyAhead.select).toHaveBeenCalledWith(columns);
    expect(legacyPast.select).toHaveBeenCalledWith(columns);
    expect(legacyAhead.limit).toHaveBeenCalledWith(200);
    expect(legacyPast.limit).toHaveBeenCalledWith(20);
  });

  it("asks about every named case in batches and merges the clocks soonest first", async () => {
    const ids = Array.from({ length: 250 }, (_, index) => `case-${String(index).padStart(3, "0")}`);
    const row = (id, caseId, dueAt, status = "active") => ({ id, case_id: caseId, kind: "response", label: "", due_at: dueAt, status });
    // Per batch: the from-today read, then the earlier read.
    const pages = [
      [row("d-a", "case-000", "2026-10-20T15:00:00Z")], [],
      [row("d-b", "case-150", "2026-10-09T15:00:00Z")], [row("d-old", "case-120", "2026-09-01T15:00:00Z", "missed")],
      [row("d-c", "case-249", "2026-10-12T15:00:00Z", "extended")], [],
    ];
    const chains = [];
    const client = { from: vi.fn(() => { const chain = query(pages[chains.length]); chains.push(chain); return chain; }) };
    const now = new Date(2026, 9, 8, 12, 0, 0);
    const rows = await casework.listOpenCaseworkDeadlines(client, ids, { now });
    expect(chains).toHaveLength(6);
    const since = now.toISOString();
    expect(chains.filter((_, index) => index % 2 === 0).flatMap((chain) => chain.in.mock.calls.filter(([column]) => column === "case_id").flatMap(([, batch]) => batch))).toEqual(ids);
    for (const [index, chain] of chains.entries()) {
      expect(chain.in).toHaveBeenCalledWith("status", ["active", "extended", "missed"]);
      if (index % 2 === 0) {
        expect(chain.gte).toHaveBeenCalledWith("due_at", since);
        expect(chain.order).toHaveBeenCalledWith("due_at");
      } else {
        // Old missed clocks are bounded on their own, newest first.
        expect(chain.lt).toHaveBeenCalledWith("due_at", since);
        expect(chain.order).toHaveBeenCalledWith("due_at", { ascending: false });
        expect(chain.limit).toHaveBeenCalledWith(20);
      }
    }
    expect(rows.map((entry) => entry.id)).toEqual(["d-old", "d-b", "d-c", "d-a"]);
  });

  it("does not let a day of already-passed clocks crowd clocks still ahead out of the read", async () => {
    // A table fake that applies the filters, order and limit the read asks for.
    const now = new Date(2026, 9, 8, 18, 0, 0);
    const table = Array.from({ length: 250 }, (_, index) => ({ id: `passed-${index}`, case_id: "case-1", kind: "procedure", label: "", due_at: new Date(2026, 9, 8, 1, 0, index).toISOString(), status: "active" }));
    table.push({ id: "tomorrow", case_id: "case-1", kind: "hearing", label: "", due_at: new Date(2026, 9, 9, 10, 0, 0).toISOString(), status: "active" });
    function tableQuery() {
      let rows = table;
      let order = null;
      let limit = Infinity;
      const chain = {
        select: () => chain,
        in: (column, values) => { rows = rows.filter((row) => values.includes(row[column])); return chain; },
        gte: (column, value) => { rows = rows.filter((row) => Date.parse(row[column]) >= Date.parse(value)); return chain; },
        lt: (column, value) => { rows = rows.filter((row) => Date.parse(row[column]) < Date.parse(value)); return chain; },
        order: (column, { ascending = true } = {}) => { order = { column, ascending }; return chain; },
        limit: (count) => { limit = count; return chain; },
        then: (resolve, reject) => {
          const sorted = [...rows].sort((a, b) => (Date.parse(a[order.column]) - Date.parse(b[order.column])) * (order.ascending ? 1 : -1));
          return Promise.resolve({ data: sorted.slice(0, limit), error: null }).then(resolve, reject);
        },
      };
      return chain;
    }
    const rows = await casework.listOpenCaseworkDeadlines({ from: () => tableQuery() }, ["case-1"], { now });
    expect(rows.map((row) => row.id)).toContain("tomorrow");
    expect(rows.at(-1).id).toBe("tomorrow");
  });

  it("keeps the bounded card windows when reusing complete clocks from two case batches", () => {
    const now = Date.parse("2026-10-08T18:00:00Z");
    const cases = Array.from({ length: 101 }, () => ({ openStepDeadlines: [] }));
    const row = (id, offset) => ({ id, due_at: new Date(now + offset * 1000).toISOString() });
    cases[0].openStepDeadlines = [
      ...Array.from({ length: 21 }, (_, index) => row(`past-${index + 1}`, -index - 1)),
      ...Array.from({ length: 201 }, (_, index) => row(`future-${index}`, index)),
    ];
    cases[100].openStepDeadlines = [row("later-batch", 300)];
    const result = casework.coordinatorClocksFromCases(cases, now).map((item) => item.id);
    expect(result).toHaveLength(221);
    expect(result.slice(0, 2)).toEqual(["past-20", "past-19"]);
    expect(result.slice(-2)).toEqual(["future-199", "later-batch"]);
    expect(result).not.toContain("past-21");
    expect(result).not.toContain("future-200");
    cases[0].openStepDeadlines.push(row("tied-future", 199));
    expect(casework.coordinatorClocksFromCases(cases, now)).toBeNull();
    cases[0].openStepDeadlines = Array.from({ length: 21 }, (_, index) => row(`tied-past-${index}`, -1));
    expect(casework.coordinatorClocksFromCases(cases, now)).toBeNull();
  });

  it("asks nothing when no case is named and surfaces a refused read", async () => {
    const { client } = clientFor();
    expect(await casework.listOpenCaseworkDeadlines(client, [])).toEqual([]);
    expect(client.from).not.toHaveBeenCalled();
    const refused = clientFor({ casework_deadlines: { data: null, error: { message: "permission denied", code: "42501" } } });
    await expect(casework.listOpenCaseworkDeadlines(refused.client, ["case-1"])).rejects.toThrow();
  });
});

describe("procedure and member progress API", () => {
  it("binds procedure mutations to RPC fields without accepting an organization override", async () => {
    const { client } = clientFor();
    const steps = [{ key: "file", label: "File", deadline_rule: { kind: "none", count: 0, from: "step_entry" } }];
    await casework.saveProcedure(client, { name: "Procedure", steps, organizationId: "untrusted" });
    expect(client.rpc).toHaveBeenLastCalledWith("casework_save_procedure", {
      p_procedure_id: null, p_chapter_id: null, p_case_type: null, p_name: "Procedure", p_steps: steps, p_expected_version: null,
    });
    await casework.saveProcedure(client, { procedureId: "p1", chapterId: "chapter", caseType: "Discipline", name: "Edited", steps, expectedVersion: 4 });
    expect(client.rpc).toHaveBeenLastCalledWith("casework_save_procedure", expect.objectContaining({ p_procedure_id: "p1", p_chapter_id: "chapter", p_case_type: "Discipline", p_expected_version: 4 }));
    await casework.listProcedures(client);
    expect(client.rpc).toHaveBeenLastCalledWith("casework_list_procedures");
    await casework.getCaseProcedure(client, "case-1");
    expect(client.rpc).toHaveBeenLastCalledWith("casework_get_case_procedure", { p_case_id: "case-1" });
    await casework.setHolidays(client, [{ holiday_date: "2026-09-21", label: "Holiday" }]);
    expect(client.rpc).toHaveBeenLastCalledWith("casework_set_holidays", { p_holidays: [{ holiday_date: "2026-09-21", label: "Holiday" }] });
  });

  it("preserves no-procedure null and propagates procedure version errors", async () => {
    const { client } = clientFor();
    client.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await casework.getCaseProcedure(client, "case-1")).toBeNull();
    client.rpc.mockResolvedValueOnce({ data: null, error: { message: "Procedure changed", code: "40001" } });
    await expect(casework.saveProcedure(client, { name: "Revision", steps: [] })).rejects.toThrow("Procedure changed");
  });

  it("asks the server whether the worker's own case is managed, true only on a true answer (#7980)", async () => {
    const { client } = clientFor();
    client.rpc.mockResolvedValueOnce({ data: true, error: null });
    expect(await casework.getMyCaseManaged(client, "case-1")).toBe(true);
    expect(client.rpc).toHaveBeenLastCalledWith("get_my_member_case_managed", { p_case_id: "case-1" });
    client.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await casework.getMyCaseManaged(client, "case-1")).toBe(false);
    client.rpc.mockResolvedValueOnce({ data: null, error: { message: "case unavailable", code: "42501" } });
    await expect(casework.getMyCaseManaged(client, "case-1")).rejects.toThrow("case unavailable");
  });

  it.each([
    [{ steward_user_id: null, coordinator_user_id: null }, false], [{ steward_user_id: "s", coordinator_user_id: null }, true],
    [{ steward_user_id: null, coordinator_user_id: "c" }, true], [null, null],
  ])("says whether anybody holds the worker's case, never who (%o)", async (row, answer) => {
    const maybeSingle = vi.fn().mockResolvedValue({ data: row, error: null });
    const eq = vi.fn(() => ({ maybeSingle })), select = vi.fn(() => ({ eq })), from = vi.fn(() => ({ select }));
    expect(await casework.getMyCaseAssigned({ from }, "case-1")).toBe(answer);
    expect([from.mock.calls, select.mock.calls, eq.mock.calls]).toEqual([[["member_cases"]], [["steward_user_id,coordinator_user_id"]], [["id", "case-1"]]]);
  });

  it("reads only procedural member tables and keeps every query scoped to the issue", async () => {
    const { client, queries } = clientFor({
      casework_deadlines: [{ id: "d1", label: "Reply", time_zone: "America/Los_Angeles" }],
      casework_step_transitions: [{ id: "s1", from_step: "file", to_step: "response" }],
      casework_checklists: [{ id: "c1", casework_checklist_items: [{ id: "b", position: 2 }, { id: "a", position: 1 }] }],
    });
    const result = await casework.loadMemberCasework(client, "case-1");
    expect(client.from.mock.calls.flat()).toEqual(["casework_deadlines", "casework_step_transitions", "casework_checklists"]);
    for (const entry of queries.values()) expect(entry.eq).toHaveBeenCalledWith("case_id", "case-1");
    expect(result.checklists[0].items.map((row) => row.id)).toEqual(["a", "b"]);
    expect(queries.get("casework_deadlines").select).toHaveBeenCalledWith("id,kind,label,due_at,time_zone,status");
    expect(result.deadlines).toEqual([{ id: "d1", label: "Reply", time_zone: "America/Los_Angeles" }]);
    expect(result.transitions).toHaveLength(1);
    expect(client.rpc).not.toHaveBeenCalled();
  });
});

describe("casework board-move outcome vocabulary", () => {
  it("passes the stable machine key as p_outcome and never a translated sentence", async () => {
    const { client } = clientFor();
    await casework.advanceCaseworkStep(client, "case-1", "Intake", "Step 1", casework.CASEWORK_BOARD_MOVE_OUTCOME);
    expect(casework.CASEWORK_BOARD_MOVE_OUTCOME).toBe("board_move");
    expect(client.rpc).toHaveBeenCalledWith("casework_advance_step", expect.objectContaining({
      p_case_id: "case-1",
      p_expected_step: "Intake",
      p_next_step: "Step 1",
      p_outcome: "board_move",
    }));
    expect(client.rpc.mock.calls[0][1].p_outcome).not.toMatch(/Moved on the issue board\.|Movido en el tablero de asuntos\./);
  });

  it("maps the board-move key through the catalogue and passes unknown values through", async () => {
    const t = (key) => ({ "caseworkOutcome.board_move": "Moved on the issue board." })[key] ?? key;
    const tEs = (key) => ({ "caseworkOutcome.board_move": "Movido en el tablero de asuntos." })[key] ?? key;
    expect(casework.formatCaseworkOutcome("board_move", t)).toBe("Moved on the issue board.");
    expect(casework.formatCaseworkOutcome("board_move", tEs)).toBe("Movido en el tablero de asuntos.");
    expect(casework.formatCaseworkOutcome("Filed with management", t)).toBe("Filed with management");
    expect(casework.formatCaseworkOutcome("Moved on the issue board.", tEs)).toBe("Moved on the issue board.");
    expect(casework.formatCaseworkOutcome("Movido en el tablero de asuntos.", t)).toBe("Movido en el tablero de asuntos.");
    expect(casework.formatCaseworkOutcome("", t)).toBe("");
    expect(casework.formatCaseworkOutcome(null, t)).toBe("");
  });

  // Review regression: the key lookup must be own-property
  // only, and the catalogue result must be a string before it is returned.
  it("returns a string verbatim for outcomes that collide with Object.prototype workers", () => {
    const t = (key) => ({ "caseworkOutcome.board_move": "Moved on the issue board." })[key] ?? key;
    for (const inherited of ["__proto__", "constructor", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf"]) {
      const rendered = casework.formatCaseworkOutcome(inherited, t);
      expect(typeof rendered, `${inherited} must render as a string`).toBe("string");
      expect(rendered).toBe(inherited);
    }
  });

  it("falls back to the stored value when the catalogue returns a non-string", () => {
    expect(casework.formatCaseworkOutcome("board_move", () => undefined)).toBe("board_move");
    expect(casework.formatCaseworkOutcome("board_move", () => ({}))).toBe("board_move");
  });

  // SEC-UG-CASE-CSV-EXPORT-UNAUDITED-UNBOUNDED-20260917: the export receipt
  // sends ids, a scope and facet NAMES and nothing else. No row, no filter
  // value, no count the caller asserts for itself — the routine derives the
  // count, the actor and the tenant.
  it("records a case export through the RPC with ids, scope and facet names only", async () => {
    const { client } = clientFor();
    const result = await casework.recordCaseworkCaseExport(client, ["case-1", "case-2"], "selection", ["status"]);
    expect(client.rpc).toHaveBeenCalledWith("casework_record_case_export", {
      p_case_ids: ["case-1", "case-2"],
      p_scope: "selection",
      p_filter_keys: ["status"],
    });
    expect(Object.keys(result.args)).toEqual(["p_case_ids", "p_scope", "p_filter_keys"]);
    const { client: bare } = clientFor();
    await casework.recordCaseworkCaseExport(bare, ["case-1"], "visible");
    expect(bare.rpc.mock.calls[0][1].p_filter_keys).toEqual([]);
  });
});

// BUG-UG-CASE-MACRO-WRITE-AUDIENCE-WIDER-THAN-READ-20260917. The one save
// refusal the macro editor translates is identified by a server-issued HINT,
// not by prose, because 42501 alone is also "macro scope cannot change".
describe("casework macro audience refusal", () => {
  it("recognises only the hinted authorization refusal", () => {
    expect(casework.CASEWORK_MACRO_AUDIENCE_HINT).toBe("casework_macro_audience");
    expect(casework.isCaseworkMacroAudienceRefusal(
      { code: "42501", hint: "casework_macro_audience" })).toBe(true);
    // Same SQLSTATE, different decision.
    expect(casework.isCaseworkMacroAudienceRefusal({ code: "42501", hint: null })).toBe(false);
    // Same hint, but not an authorization refusal — a message alone never
    // qualifies, so a validation error carrying borrowed text cannot be
    // relabelled as an authorization decision.
    expect(casework.isCaseworkMacroAudienceRefusal(
      { code: "22023", hint: "casework_macro_audience" })).toBe(false);
    expect(casework.isCaseworkMacroAudienceRefusal(
      { message: "casework_macro_audience" })).toBe(false);
    expect(casework.isCaseworkMacroAudienceRefusal(new Error("boom"))).toBe(false);
    expect(casework.isCaseworkMacroAudienceRefusal(null)).toBe(false);
    expect(casework.isCaseworkMacroAudienceRefusal(undefined)).toBe(false);
  });
});
