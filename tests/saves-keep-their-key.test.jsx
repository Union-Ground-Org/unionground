// #16468: a report, a document, a data request, a record, an office document and
// a reply sent again after a lost answer go out under the key of the first send,
// and the same words written later under a new one. The database half, which
// answers a key it knows with the first row, is saves-keep-their-key-db.test.js.
import { readFileSync } from "node:fs";
import { fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SharedMessageActions } from "../src/components/SharedMessageActions.jsx";
import { ChapterOfficePanel } from "../src/features/chapterAccess/ChapterOfficePanel.jsx";
import { zonedDateTimeInputToIso } from "../src/lib/localDateTime.js";
import { InstitutionalRecordsPanel } from "../src/features/institutionalRecords/InstitutionalRecordsPanel.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { createChapterDocument, createGovernanceRequest, createMemberIntake } from "../src/lib/memberApi.js";
import { ProductHubView } from "../src/views/ProductHubView.jsx";

vi.mock("../src/lib/chapterAccessApi.js", async (original) => ({ ...(await original()), createChapterAccessApi: (client) => client?.access || null }));

const KEY = /^[0-9a-f-]{36}$/;
const lost = () => new TypeError("Failed to fetch");
const en = (node) => render(<LanguageProvider lang="en">{node}</LanguageProvider>);
// The parameter names of a function as the database has it (db-contract.json is checked against it).
const contract = JSON.parse(readFileSync("scripts/db-contract.json", "utf8"));
const parametersOf = (name) => JSON.stringify(contract).match(new RegExp(`"sig":"public\\.${name}\\(([^)]*p_operation_id uuid)\\)"`))[1].split(", ").map((parameter) => parameter.split(" ")[0]).sort();
const change = (dialog, fields) => {
  for (const [label, value] of Object.entries(fields)) fireEvent.change(dialog.getByLabelText(label), { target: { value } });
};
// The keys of three sends: the first lost, the second its retry, the third the
// same words written again after the second was accepted.
const expectKeys = (keys) => {
  expect(keys).toHaveLength(3);
  expect(keys[0]).toMatch(KEY);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).toMatch(KEY);
  expect(keys[2]).not.toBe(keys[0]);
};

afterEach(() => vi.restoreAllMocks());

it("drops only discarded retry text, then retires every pending key when the signed-in scope ends", async () => {
  const { result, rerender } = renderHook((scope) => useKeeper(scope), { initialProps: "one" });
  const reply = result.current.sendsOf("message-action:1:reply");
  const report = result.current.sendsOf("hub:intake:new");
  reply.begin("private reply"); reply.lose("private reply");
  const first = report.begin("report text"); report.lose("report text");
  result.current.drop((name) => name.startsWith("message-action:"));
  expect(reply.holds("private reply")).toBe(false);
  expect(result.current.sendsOf("hub:intake:new").begin("report text")).toBe(first);
  rerender("two");
  await waitFor(() => expect(result.current.sendsOf("hub:intake:new").holds("report text")).toBe(false));
});

describe.each([
  ["a report", createMemberIntake, { category: "safety", title: " Heat ", details: " 95 degrees " },
    "send_member_intake_report", { p_category: "safety", p_title: "Heat", p_details: "95 degrees" },
    "member_intake_reports", { category: "safety", title: "Heat", details: "95 degrees" }],
  ["a document", createChapterDocument, { title: " Bylaws ", documentType: "bylaws", summary: "", body: " Text ", visibility: "chapter", status: "draft" },
    "add_chapter_document", { p_title: "Bylaws", p_document_type: "bylaws", p_summary: "", p_body: "Text", p_visibility: "chapter", p_status: "draft" },
    "chapter_documents", { title: "Bylaws", document_type: "bylaws", summary: "", body: "Text", visibility: "chapter", status: "draft", published_at: null }],
  ["a data request", createGovernanceRequest, { requestType: "correction", details: " My name " },
    "submit_chapter_governance_request", { p_request_type: "correction", p_details: "My name" },
    "chapter_governance_requests", { request_type: "correction", details: "My name" }],
])("%s", (_name, save, fields, rpcName, args, table, row) => {
  const clientWith = (answer) => {
    const insert = vi.fn();
    const chain = { insert: (value) => { insert(value); return chain; }, select: vi.fn(() => chain), single: async () => ({ data: { id: "plain" }, error: null }) };
    return { insert, select: chain.select, rpc: vi.fn().mockResolvedValue(answer), from: vi.fn(() => chain) };
  };

  it("goes through its function with the key", async () => {
    const client = clientWith({ data: { id: "first" }, error: null });
    expect(await save(client, fields, "key-1")).toEqual({ id: "first" });
    expect(client.rpc.mock.calls).toEqual([[rpcName, { ...args, p_operation_id: "key-1" }]]);
    expect(client.from).not.toHaveBeenCalled();
    // A name the database does not have would be "unknown function", and the save
    // would silently go without its key again.
    expect(Object.keys(client.rpc.mock.calls[0][1]).sort()).toEqual(parametersOf(rpcName));
  });

  // The New document form leaves the status to the save: a new document is a draft.
  it.runIf(rpcName === "add_chapter_document")("is a draft when no status is given", async () => {
    const client = clientWith({ data: { id: "first" }, error: null });
    await save(client, { ...fields, status: undefined }, "key-1");
    expect(client.rpc.mock.calls).toEqual([[rpcName, { ...args, p_operation_id: "key-1" }]]);
  });

  it("is the plain insert without a key, or while the database does not know the function", async () => {
    const plain = clientWith(null);
    await save(plain, fields);
    expect(plain.rpc).not.toHaveBeenCalled();
    expect(plain.insert).toHaveBeenCalledWith(row);
    const older = clientWith({ data: null, error: { code: "PGRST202", message: "Could not find the function" }, status: 404 });
    expect(await save(older, fields, "key-1")).toEqual({ id: "plain" });
    expect(older.from).toHaveBeenCalledWith(table);
    if (table === "member_intake_reports") {
      for (const client of [plain, older]) {
        expect(client.select).toHaveBeenCalledWith("id,chapter_id,reporter_id,category,title,details,status,assigned_to,thread_id,task_id,created_at,updated_at");
      }
    }
  });

  it.each([
    ["a refusal", { data: null, error: { code: "42501", message: "refused" }, status: 403 }],
    ["a key that was used for something else", { data: null, error: { code: "22023", message: "save retry does not match the original save" }, status: 400 }],
    ["a lost answer", { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 }],
  ])("is not inserted a second way after %s", async (_kind, answer) => {
    const client = clientWith(answer);
    await expect(save(client, fields, "key-1")).rejects.toBeTruthy();
    expect(client.from).not.toHaveBeenCalled();
  });
});

it("the phones send a report with the parameters the database has", () => {
  const source = readFileSync("apps/mobile/src/services/beHeard.ts", "utf8");
  const sent = source.match(/rpc\('send_member_intake_report', \{([^}]*)\}/)[1];
  expect([...sent.matchAll(/\b(p_\w+):/g)].map(([, name]) => name).sort()).toEqual(parametersOf("send_member_intake_report"));
});

describe("the hub's forms", () => {
  const data = {
    member: { id: "user-1", initials: "SA", fullName: "Steward A" }, roles: ["steward", "admin"], conversations: [], broadcasts: [],
    product: { spaces: [], documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [] },
  };
  it.each([
    ["report", "Be heard", "Report or ask", "onCreateIntake", { Title: "Heat", Details: "95 degrees" }],
    ["document", "Library", "New document", "onCreateDocument", { Title: "Bylaws", Content: "Text" }],
    ["data request", "Data rights", "New data request", "onCreateGovernance", { Details: "My name" }],
  ])("send a %s again under its first key", async (_name, tab, open, handler, fields) => {
    const save = vi.fn().mockRejectedValueOnce(lost()).mockResolvedValueOnce({ id: "row" }).mockRejectedValueOnce(lost());
    en(<ProductHubView data={data} {...{ [handler]: save }} />);
    fireEvent.click(screen.getByRole("button", { name: tab }));
    const write = async () => {
      fireEvent.click(await screen.findByRole("button", { name: open }));
      change(within(screen.getByRole("dialog")), fields);
    };
    const send = async (count) => {
      fireEvent.submit(screen.getByRole("dialog").querySelector("form"));
      await waitFor(() => expect(save).toHaveBeenCalledTimes(count));
    };
    await write();
    await send(1);
    await screen.findByRole("alert");
    await send(2);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await write();
    await send(3);
    expectKeys(save.mock.calls.map((call) => call[1]));
    if (_name === "report") {
      await screen.findByRole("alert");
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Close/ }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await write();
      await send(4);
      expect(save.mock.calls[3][1]).not.toBe(save.mock.calls[2][1]);
    }
  });
});

// What the person reads after a lost answer, and the repeat that really is one.
it.each([
  ["en", "Report or ask", "onCreateIntake", "hub.tab.voice", { "hub.titleField": "Heat", "hub.details": "95 degrees" }],
  ["es", "Reportar o preguntar", "onCreateIntake", "hub.tab.voice", { "hub.titleField": "Calor", "hub.details": "35 grados" }],
  ["en", "New document", "onCreateDocument", "hub.tab.library", { "hub.titleField": "Bylaws", "hub.body": "Text" }],
  ["es", "Nuevo documento", "onCreateDocument", "hub.tab.library", { "hub.titleField": "Estatutos", "hub.body": "Texto" }],
  ["en", "New data request", "onCreateGovernance", "hub.tab.governance", { "hub.details": "My name" }],
  ["es", "Nueva solicitud de datos", "onCreateGovernance", "hub.tab.governance", { "hub.details": "Mi nombre" }],
])("says in %s that %s can be pressed again, and keeps the words", async (lang, open, handler, tab, fields) => {
  const save = vi.fn().mockRejectedValue(lost());
  const data = {
    member: { id: "user-1", initials: "SA", fullName: "Steward A" }, roles: ["steward", "admin"], conversations: [], broadcasts: [],
    product: { spaces: [], documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [] },
  };
  render(<LanguageProvider lang={lang}><ProductHubView data={data} {...{ [handler]: save }} /></LanguageProvider>);
  fireEvent.click(screen.getByRole("button", { name: translate(lang, tab) }));
  fireEvent.click(await screen.findByRole("button", { name: open }));
  const dialog = within(screen.getByRole("dialog"));
  const words = Object.entries(fields).map(([key, value]) => [translate(lang, key), value]);
  change(dialog, Object.fromEntries(words));
  fireEvent.submit(screen.getByRole("dialog").querySelector("form"));
  expect(await dialog.findByRole("alert")).toHaveTextContent(translate(lang, "offline.unconfirmedSave"));
  for (const [label, value] of words) expect(dialog.getByLabelText(label)).toHaveValue(value);
});

describe("a hub form whose text was emptied", () => {
  const data = {
    member: { id: "user-1", initials: "SA", fullName: "Steward A" }, roles: ["steward", "admin"], conversations: [], broadcasts: [],
    product: { spaces: [], documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [] },
  };
  it.each([
    ["report", "Be heard", "Report or ask", "onCreateIntake", { Title: "Heat", Details: "95 degrees" }, "Title"],
    ["document", "Library", "New document", "onCreateDocument", { Title: "Bylaws", Content: "Text" }, "Title"],
    ["data request", "Data rights", "New data request", "onCreateGovernance", { Details: "My name" }, "Details"],
  ])("sends the same %s as a new one", async (_name, tab, open, handler, fields, emptied) => {
    const save = vi.fn().mockRejectedValue(lost());
    en(<ProductHubView data={data} {...{ [handler]: save }} />);
    fireEvent.click(screen.getByRole("button", { name: tab }));
    fireEvent.click(await screen.findByRole("button", { name: open }));
    const dialog = within(screen.getByRole("dialog"));
    const type = (label, value) => fireEvent.input(dialog.getByLabelText(label), { target: { value } });
    for (const [label, value] of Object.entries(fields)) type(label, value);
    fireEvent.submit(screen.getByRole("dialog").querySelector("form"));
    expect(await dialog.findByRole("alert")).toHaveTextContent(/not saved twice/);
    type(emptied, ""); type(emptied, fields[emptied]);
    expect(dialog.getByRole("alert")).not.toHaveTextContent(/not saved twice/);
    fireEvent.submit(screen.getByRole("dialog").querySelector("form"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][1]).not.toBe(save.mock.calls[0][1]);
  });
});

describe("the records panel", () => {
  const workspace = { chapterId: "chapter", organizationId: "org", timeZone: "America/New_York", canManageUnscoped: false, records: [], contacts: [], members: [], exports: [],
    recordScopes: [{ role: "secretary", unitId: "u", name: "Garage", records: true }] };
  const panel = (answers, props = {}) => {
    const client = { from: vi.fn(), rpc: vi.fn(async (name, args) => {
      if (name === "get_institutional_records_workspace") return { data: { ...workspace, records: [...workspace.records] }, error: null };
      return answers(name, args) ?? { data: null, error: null };
    }) };
    function Desk() {
      const keeper = useKeeper("chapter");
      return <KeptDraftsProvider keeper={keeper}><InstitutionalRecordsPanel client={client} canStaff onNotice={vi.fn()} timeZone="America/New_York" {...props} /></KeptDraftsProvider>;
    }
    en(<Desk />);
    return (name) => client.rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args);
  };
  const minutes = { Title: "Garage minutes", Record: "Meeting record", "Date and time": "2026-10-31T12:00" };
  const published = { id: "minutes-1", version: 2, title: minutes.Title, body: minutes.Record, location: "Union hall", visibility: "chapter", lifecycle_status: "published",
    access_unit_id: "u", record_type: "minutes", occurred_at: zonedDateTimeInputToIso(minutes["Date and time"], "America/New_York"), attendance: [] };
  afterEach(() => { workspace.records = []; });
  const publish = () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Publish" }));

  it("discards the pending key under the type the editor opened with, even after a type change", async () => {
    const calls = panel(() => ({ data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 }));
    const attempt = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "New minutes" }));
      change(within(screen.getByRole("dialog")), { "Record type": "decision", ...minutes });
      publish();
      await screen.findByRole("alert");
      return calls("save_scoped_institutional_record").at(-1).p_operation_id;
    };
    const first = await attempt();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Close/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await attempt()).not.toBe(first);
  });

  it("saves new minutes again under their first key", async () => {
    let sends = 0;
    const calls = panel((name) => (name === "save_scoped_institutional_record"
      ? (sends += 1) === 2 ? { data: { id: "minutes-1", version: 1 } } : { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 } : null));
    const write = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "New minutes" }));
      change(within(screen.getByRole("dialog")), minutes);
    };
    await write();
    publish();
    await screen.findByRole("alert");
    publish();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await write();
    publish();
    await waitFor(() => expect(sends).toBe(3));
    expectKeys(calls("save_scoped_institutional_record").map((args) => args.p_operation_id));
  });

  it("promises nothing for a record changed while it was on its way", async () => {
    let fail;
    panel((name) => (name === "save_scoped_institutional_record" ? new Promise((resolve) => { fail = () => resolve({ data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 }); }) : null));
    fireEvent.click(await screen.findByRole("button", { name: "New minutes" }));
    const dialog = within(screen.getByRole("dialog"));
    change(dialog, minutes);
    publish();
    await waitFor(() => expect(fail).toBeTypeOf("function"));
    change(dialog, { Title: "Other minutes" });
    fail();
    expect(await dialog.findByRole("alert")).toHaveTextContent(/Check the record list before trying again/);
    change(dialog, { Title: minutes.Title });
    expect(dialog.getByRole("alert")).toHaveTextContent(/not saved twice/);
  });

  // A database from before the file refuses the call with a key; the save without
  // one is lost. Nothing may promise that a second press is not a second record.
  it.each([["records", {}], ["minutes with a place", { Location: "Union hall" }]])("promises nothing for %s that went without their key", async (_name, more) => {
    workspace.canManageUnscoped = true;
    const calls = panel((name, args) => {
      if (!name.startsWith("save_")) return null;
      if (!args.p_operation_id) return { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };
      const signature = Object.keys(args).sort().join(", ");
      return { data: null, status: 404, error: { code: "PGRST202", message: `Could not find the function public.${name}(${signature}) in the schema cache`,
        details: `Searched for the function public.${name} with parameters ${signature} or with a single unnamed json/jsonb parameter, but no matches were found in the schema cache.` } };
    });
    fireEvent.click(await screen.findByRole("button", { name: "New minutes" }));
    change(within(screen.getByRole("dialog")), { ...minutes, ...more });
    publish();
    expect(await screen.findByRole("alert")).toHaveTextContent(/Check/);
    expect(screen.getByRole("alert")).not.toHaveTextContent(/not saved twice/);
    expect([...calls("save_scoped_institutional_record"), ...calls("save_chapter_minutes")].map((args) => Boolean(args.p_operation_id))).toEqual([true, false]);
    // The form gave the function all it asks for; what is undefined is never sent.
    const name = more.Location ? "save_chapter_minutes" : "save_scoped_institutional_record";
    expect(Object.keys(JSON.parse(JSON.stringify(calls(name)[0]))).sort()).toEqual(parametersOf(name));
    workspace.canManageUnscoped = false;
  });

  // Minutes with a place in a unit are saved in two steps. Sent again, the first
  // step answers with the record as it is stored now.
  it.each([
    ["finishes the second step when only the first was stored", { version: 1, title: minutes.Title, body: minutes.Record, location: null, visibility: "chapter", lifecycle_status: "draft" }, 2],
    ["does not repeat the second step when both were stored", published, 1],
  ])("%s", async (_name, stored, steps) => {
    const calls = panel((name) => {
      if (name === "save_scoped_institutional_record") return { data: { id: "minutes-1", ...(calls(name).length > 1 ? stored : { version: 1 }) } };
      if (name !== "save_chapter_minutes") return null;
      return calls(name).length > 1 ? { data: { id: "minutes-1", version: 2 } } : { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };
    });
    fireEvent.click(await screen.findByRole("button", { name: "New minutes" }));
    change(within(screen.getByRole("dialog")), { ...minutes, Location: "Union hall" });
    publish();
    await screen.findByRole("alert");
    workspace.records = [stored];
    publish();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const [first, again] = calls("save_scoped_institutional_record");
    expect(again).toEqual(first);
    expect(calls("save_chapter_minutes").map((args) => [args.p_record_id, args.p_expected_version])).toEqual(Array.from({ length: steps }, () => ["minutes-1", 1]));
  });

  // A typed date is on the campaign's clock; the comparison is of moments, so
  // neither that zone nor the way the database writes a moment matters to it.
  it.each(["Pacific/Honolulu", "America/New_York", "Asia/Tokyo"])("knows its own lost save when the campaign's clock is %s", async (timeZone) => {
    const calls = panel((name) => {
      if (name === "save_scoped_institutional_record") return { data: workspace.records[0] ?? { id: published.id, version: 1 } };
      return { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };
    }, { timeZone });
    fireEvent.click(await screen.findByRole("button", { name: "New minutes" }));
    change(within(screen.getByRole("dialog")), { ...minutes, Location: "Union hall" });
    publish();
    await screen.findByRole("alert");
    workspace.records = [{ ...published, occurred_at: zonedDateTimeInputToIso(minutes["Date and time"], timeZone).replace(".000Z", "+00:00") }];
    publish();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls("save_chapter_minutes")).toHaveLength(1);
  });

  it("says a colleague saved a newer version, and keeps the words that were typed", async () => {
    workspace.records = [{ ...published, version: 3, record_type: "decision", location: null }];
    const calls = panel((name) => (name === "save_scoped_institutional_record"
      ? { data: null, error: { code: "PT409", message: "record changed; reload before saving" }, status: 409 } : null));
    fireEvent.click(await screen.findByRole("button", { name: "Timeline" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Edit/ }));
    change(within(screen.getByRole("dialog")), { Title: "My older copy" });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/This record changed while you were editing it/);
    expect(screen.getByLabelText("Title")).toHaveValue("My older copy");
    expect(calls("save_scoped_institutional_record").map((args) => args.p_expected_version)).toEqual([3]);
  });

  it.each([{ version: 3 }, { access_unit_id: "other" }, { occurred_at: "2026-10-31T17:00:00Z" },
    { attendance: [{ userId: "someone", status: "present" }] }, { pinned_at: "2026-10-31" }, { gap_note: "Changed" }])(
    "does not claim a colleague's minutes as the lost save: %j", async (changeByOther) => {
      const calls = panel((name) => {
        if (name === "save_scoped_institutional_record") return { data: workspace.records[0] ?? { id: published.id, version: 1 } };
        return { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };
      });
      fireEvent.click(await screen.findByRole("button", { name: "New minutes" }));
      change(within(screen.getByRole("dialog")), { ...minutes, Location: "Union hall" });
      publish();
      await screen.findByRole("alert");
      workspace.records = [{ ...published, ...changeByOther }];
      publish();
      await screen.findByText(/This record changed while you were editing it/);
      expect(screen.getByLabelText("Title")).toHaveValue(minutes.Title);
      expect(calls("save_chapter_minutes")).toHaveLength(1);
    });
});

it("an office document's key goes with its save", async () => {
  const { createChapterAccessApi } = await vi.importActual("../src/lib/chapterAccessApi.js");
  const rpc = vi.fn().mockResolvedValue({ data: { id: "d" }, error: null });
  await createChapterAccessApi({ rpc }).saveDocument(undefined, { chapterId: "ch", title: "New minutes", summary: "", body: "Recorded", accessScope: "unit:u" }, "save", "key-1");
  expect(rpc.mock.calls).toEqual([["create_chapter_office_document", expect.objectContaining({ p_title: "New minutes", p_operation_id: "key-1" })]]);
});

it("an office document is saved again under its first key", async () => {
  const office = { chapterId: "ch", documents: true, notices: false, unscopedDocuments: true, scopes: [{ role: "secretary", name: "Garage", unitId: "u", documents: true }] };
  const api = { office: vi.fn(async () => office), publishNotice: vi.fn(),
    documents: vi.fn(async () => [{ id: "d", title: "Minutes", summary: "", body: "Meeting record", status: "draft" }]),
    saveDocument: vi.fn().mockRejectedValueOnce(lost()).mockResolvedValueOnce(undefined).mockRejectedValueOnce(lost()).mockResolvedValue(undefined) };
  en(<ChapterOfficePanel client={{ access: api }} chapterId="ch" />);
  const write = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "New document" }));
    change(screen, { Title: "New minutes", "Document text": "Recorded" });
  };
  const submit = async (count) => {
    fireEvent.submit(screen.getByLabelText("Title").closest("form"));
    await waitFor(() => expect(api.saveDocument).toHaveBeenCalledTimes(count));
  };
  await write();
  await submit(1);
  await screen.findByText(/You can press the same button again/);
  await submit(2);
  await waitFor(() => expect(screen.queryByLabelText("Title")).toBeNull());
  await write();
  await submit(3);
  expectKeys(api.saveDocument.mock.calls.map((call) => call[3]));
  await screen.findByText(/You can press the same button again/);
  fireEvent.click(screen.getByRole("button", { name: /Cancel/ }));
  await write();
  await submit(4);
  expect(api.saveDocument.mock.calls[3][3]).not.toBe(api.saveDocument.mock.calls[2][3]);
});

it("promises nothing for an office document changed while it was on its way", async () => {
  let fail;
  const office = { chapterId: "ch", documents: true, notices: false, unscopedDocuments: true, scopes: [] };
  const api = { office: vi.fn(async () => office), publishNotice: vi.fn(), documents: vi.fn(async () => []),
    saveDocument: vi.fn(() => new Promise((_resolve, reject) => { fail = () => reject(lost()); })) };
  en(<ChapterOfficePanel client={{ access: api }} chapterId="ch" />);
  fireEvent.click(await screen.findByRole("button", { name: "New document" }));
  change(screen, { Title: "New minutes", "Document text": "Recorded" });
  fireEvent.submit(screen.getByLabelText("Title").closest("form"));
  await waitFor(() => expect(fail).toBeTypeOf("function"));
  change(screen, { Title: "Other minutes" });
  fail();
  expect(await screen.findByRole("alert")).toHaveTextContent("Check whether it went through before you try again.");
  fireEvent.input(screen.getByLabelText("Title"), { target: { value: "New minutes" } });
  expect(screen.getByRole("alert")).toHaveTextContent(/not saved twice/);
});

it("a reply beside a message is sent again under its first key, and a new one after the box was emptied", async () => {
  const message = { id: "m1", body: "Shift change", reactions: [] };
  const messageAction = vi.fn(async (_kind, _id, action) => {
    if (action !== "reply") return { canEdit: true, saved: false, reminders: [], reactions: [] };
    throw lost();
  });
  en(<SharedMessageActions sourceKind="private" message={message} actorId="me" api={{ messageAction }} onNotice={vi.fn()} onReply={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Reply" }));
  const box = screen.getByRole("textbox");
  const replies = () => messageAction.mock.calls.filter((call) => call[2] === "reply");
  const send = async (count) => {
    fireEvent.change(box, { target: { value: "I can cover" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(replies()).toHaveLength(count));
    await screen.findByRole("alert");
    await waitFor(() => expect(screen.getByRole("button", { name: "Send reply" })).not.toHaveAttribute("aria-busy", "true"));
  };
  await send(1);
  await send(2);
  fireEvent.change(box, { target: { value: "" } });
  await send(3);
  expectKeys(replies().map((call) => call[4]));
});
