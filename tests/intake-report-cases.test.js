import { describe, expect, it } from "vitest";

import { INTAKE_REPORT_COLUMNS, readIntakeReports } from "../src/lib/intakeReports.js";
import { convertStewardReport } from "../src/features/caseIntake/api.js";
import { createMemberIntake } from "../src/lib/memberApi.js";

// #16466: support databases with and without a separate case list. The website reads the
// reports by name and adds the case only where the database gives one.
const rows = [{ id: "r1", title: "Open to me" }, { id: "r2", title: "Closed to me" }];

function fakeClient({ table = [], cases }) {
  const asked = [];
  const answers = [...table];
  return {
    asked,
    from(name) {
      const query = { then: (done, failed) => Promise.resolve(answers.shift()).then(done, failed) };
      for (const step of ["insert", "order", "limit", "not", "single"]) query[step] = () => query;
      query.select = (columns) => { asked.push(`${name}: ${columns}`); return query; };
      return query;
    },
    rpc(name) { asked.push(name); return Promise.resolve(cases); },
  };
}

describe("the reports on the Voice page", () => {
  it("names its columns, so a report is readable without the right to read its issue", async () => {
    expect(INTAKE_REPORT_COLUMNS.split(",")).not.toContain("case_id");
    const client = fakeClient({ table: [{ data: rows, error: null }], cases: { data: [{ report_id: "r1", case_id: "c1" }], error: null } });
    const { data, error } = await readIntakeReports(client);
    expect(error).toBeNull();
    // A report whose case is not shown reads exactly like one without a case.
    expect(data).toEqual([{ ...rows[0], case_id: "c1" }, { ...rows[1], case_id: null }]);
    expect(client.asked).toEqual([`member_intake_reports: ${INTAKE_REPORT_COLUMNS}`, "list_intake_report_cases"]);
  });

  it("asks nothing more when there is no report, and passes a failed read on", async () => {
    const none = fakeClient({ table: [{ data: [], error: null }] });
    expect(await readIntakeReports(none)).toEqual({ data: [], error: null });
    expect(none.asked).toHaveLength(1);
    const failure = { data: null, error: { code: "57014" } };
    expect(await readIntakeReports(fakeClient({ table: [failure] }))).toBe(failure);
    expect(await readIntakeReports(fakeClient({ table: [{ data: rows, error: null }], cases: failure }))).toBe(failure);
  });

  it("never takes a refusal of the list for an old database", async () => {
    const refusal = { data: null, error: { code: "42501", message: "authentication required" } };
    const client = fakeClient({ table: [{ data: rows, error: null }], cases: refusal });
    expect(await readIntakeReports(client)).toBe(refusal);
    expect(client.asked).toEqual([`member_intake_reports: ${INTAKE_REPORT_COLUMNS}`, "list_intake_report_cases"]);
  });

  it("reads the cases from the table on a database without the list", async () => {
    const client = fakeClient({
      table: [{ data: rows, error: null }, { data: [{ report_id: "r2", case_id: "c2" }], error: null }],
      cases: { data: null, error: { code: "PGRST202" } },
    });
    expect((await readIntakeReports(client)).data.map((row) => row.case_id)).toEqual([null, "c2"]);
  });

  it("never pairs retained report or case rows with a refreshed list, including the old table during rollout", async () => {
    const stale = { error: null, refreshFailure: { code: "42501" }, data: [{ report_id: "r1", case_id: "old" }] };
    for (const options of [
      { table: [{ ...stale, data: rows }], cases: { data: [] } },
      { table: [{ data: [null] }], cases: { data: [] } },
      { table: [{ data: rows }], cases: { data: [null] } },
      { table: [{ data: rows }], cases: stale },
      { table: [{ data: rows }, stale], cases: { error: { code: "PGRST202" } } },
      { table: [{ data: rows }], cases: { data: null, error: null } },
    ]) {
      expect(await readIntakeReports(fakeClient(options))).toMatchObject({ data: null, error: expect.anything() });
    }
  });

  it("sends a report without asking for every column back", async () => {
    const client = fakeClient({ table: [{ data: rows[0], error: null }] });
    await createMemberIntake(client, { category: "safety", title: "T", details: "D" });
    expect(client.asked).toEqual([`member_intake_reports: ${INTAKE_REPORT_COLUMNS}`]);
  });

  it("passes on the answer for a report that already became something else", async () => {
    const refusal = { data: null, error: { code: "22023", message: "intake report already converted to another target" }, status: 400 };
    await expect(convertStewardReport({ rpc: async () => refusal }, { reportId: "r2", chapterId: "ch" })).rejects.toMatchObject({ status: 400 });
  });
});
