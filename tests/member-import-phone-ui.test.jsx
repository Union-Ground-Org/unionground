// REQ-UG-MEMBER-IMPORT-CARRIES-PHONE-20261218 (#14662): the member
// import preview shows each row's phone and sharing choice, names a refused
// phone with its reason in English and Spanish, and uploads the phone columns.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { MemberOperations } from "../src/features/memberOperations/MemberOperations.jsx";
import { MEMBER_IMPORT_FIELDS, GRIEVANCE_IMPORT_FIELDS } from "../src/features/memberOperations/contract.js";
import { memberImportPhonePreview, validateMemberOperationsMapping } from "../src/features/memberOperations/csv.js";

const actor = {
  userId: "11111111-1111-4111-8111-111111111111",
  selectedOrganizationId: "22222222-2222-4222-8222-222222222222",
  membershipStatus: "active", selectedHat: "admin", organizationRoles: ["admin"], mfaSatisfied: true,
};

function workspace(imports = []) {
  return {
    state: "ready", organizationId: actor.selectedOrganizationId,
    directory: { items: [], nextCursor: null }, campaigns: [], imports, deliveryConfigured: false,
  };
}

async function openImports(lang, client, onNotice) {
  const t = (key, vars) => translate(lang, key, vars);
  const view = render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={onNotice} /></LanguageProvider>);
  await screen.findByRole("heading", { name: t("memberOperations.directory.title") });
  fireEvent.click(screen.getByRole("button", { name: t("memberOperations.tab.imports") }));
  const input = view.container.querySelector('input[type="file"]');
  const upload = (source) => {
    const file = new File([source], "members.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: vi.fn().mockResolvedValue(source) });
    fireEvent.change(input, { target: { files: [file] } });
  };
  return { t, upload, view };
}

describe("member import phones (#14662)", () => {
  it("takes phone and phone sharing on member imports only", () => {
    expect(MEMBER_IMPORT_FIELDS).toEqual(expect.arrayContaining(["phone", "phone_sharing"]));
    expect(GRIEVANCE_IMPORT_FIELDS).not.toContain("phone");
    expect(validateMemberOperationsMapping("member", { email: "email", phone: "phone", sharing: "phone_sharing" }).valid).toBe(true);
    expect(validateMemberOperationsMapping("grievance", {
      member_email: "member_email", chapter_id: "chapter_id", reference: "reference", title: "title", phone: "phone",
    }).errors).toEqual([{ code: "unsupportedField" }]);
  });

  it("applies the server's phone rule and private default to each row", () => {
    expect(memberImportPhonePreview([
      { email: "a@example.test", phone: " (503) 555-0100 ", phone_sharing: "" },
      { email: "b@example.test", phone: "+1 503.555.0101", phone_sharing: "Shared" },
      { email: "c@example.test", phone: "", phone_sharing: "" },
      { email: "d@example.test", phone: "call me", phone_sharing: "private" },
      { email: "e@example.test", phone: "12345", phone_sharing: "" },
      { member_id: "33333333-3333-4333-8333-333333333333", phone: "5035550102", phone_sharing: "everyone" },
      { email: "g@example.test", phone: "1".repeat(41), phone_sharing: "admins" },
      { email: "h@example.test", phone: "503-555-0103\u00a0", phone_sharing: "" },
      { email: "i@example.test", phone: "503-555-0104", phone_sharing: "shared\t" },
    ])).toEqual([
      { rowNumber: 1, member: "a@example.test", phone: "(503) 555-0100", sharing: "private", problem: null },
      { rowNumber: 2, member: "b@example.test", phone: "+1 503.555.0101", sharing: "shared", problem: null },
      { rowNumber: 4, member: "d@example.test", phone: "call me", sharing: "private", problem: "invalid_phone" },
      { rowNumber: 5, member: "e@example.test", phone: "12345", sharing: "private", problem: "invalid_phone" },
      { rowNumber: 6, member: "33333333-3333-4333-8333-333333333333", phone: "5035550102", sharing: null, problem: "invalid_phone_sharing" },
      { rowNumber: 7, member: "g@example.test", phone: "1".repeat(41), sharing: "shared", problem: "invalid_phone" },
      // The server's btrim removes ASCII spaces only, so a no-break space or a tab is refused, not trimmed.
      { rowNumber: 8, member: "h@example.test", phone: "503-555-0103\u00a0", sharing: "private", problem: "invalid_phone" },
      { rowNumber: 9, member: "i@example.test", phone: "503-555-0104", sharing: null, problem: "invalid_phone_sharing" },
    ]);
  });

  it.each([
    ["en", "private", "Private", "Not used: this row has no phone.", "Ready", "No phone",
      "1 row has a sharing choice but no phone. The choice is not used, and nothing changes for a number that is already saved. To send the choice, add the phone to the row and choose the file again.",
      "2 rows have a sharing choice but no phone. These choices are not used, and nothing changes for numbers that are already saved. To send them, add the phone to each row and choose the file again."],
    ["es", "privado", "Privado", "No se usa: esta fila no tiene teléfono.", "Lista", "Sin teléfono",
      "1 fila indica cómo compartir el teléfono, pero no trae ninguno. La indicación no se usa y nada cambia para un número ya guardado. Para enviarla, agrega el teléfono a la fila y vuelve a elegir el archivo.",
      "2 filas indican cómo compartir el teléfono, pero no traen ninguno. Estas indicaciones no se usan y nada cambia para los números ya guardados. Para enviarlas, agrega el teléfono a cada fila y vuelve a elegir el archivo."],
  ])("says before the upload that a sharing choice without a phone is not used, and still lets the file go (%s, #15979)", async (lang, word, choice, notUsed, ready, noPhone, one, many) => {
    const { t, upload } = await openImports(lang, { rpc: async () => ({ data: workspace(), error: null }) });
    upload(`email,phone,phone_sharing\nfull@example.test,503-555-0100,${word}\nbare@example.test,,${word}\nempty@example.test,,`);
    // A new file builds the preview anew, so it is looked up each time.
    const preview = () => within(screen.getByRole("region", { name: t("memberOperations.imports.phonePreview.title") }));
    expect(await screen.findByText(one)).toHaveAttribute("role", "status");
    const rows = () => preview().getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));
    expect(rows()).toEqual([
      ["1", "full@example.test", "503-555-0100", choice, ready],
      ["2", "bare@example.test", noPhone, choice, notUsed],
    ]);
    expect(screen.getByRole("button", { name: t("memberOperations.imports.stage.many", { count: 3 }) })).toBeEnabled();

    // A word the server does not know is still a row to fix, with or without a phone, and comes first.
    upload(`email,phone,phone_sharing\nbare@example.test,,${word}\nodd@example.test,,everyone`);
    expect(await screen.findByText(t("memberOperations.imports.phonePreview.problemsOne"))).toBeInTheDocument();
    expect(rows().map(([row, , , , check]) => [row, check])).toEqual([["2", t("memberOperations.imports.error.invalid_phone_sharing")], ["1", notUsed]]);

    // The list holds 50 rows: the phones to check stay in it, however many rows have none.
    upload(`email,phone,phone_sharing\n${Array.from({ length: 60 }, (_, n) => `bare${n}@example.test,,${word}`).join("\n")}\nlast@example.test,503-555-0109,${word}`);
    await waitFor(() => expect(rows()).toHaveLength(50));
    expect(rows()[0]).toEqual(["61", "last@example.test", "503-555-0109", choice, ready]);

    upload(`email,phone_sharing\na@example.test,${word}\nb@example.test,${word}`);
    expect(await screen.findByText(many)).toHaveAttribute("role", "status");
    expect(screen.queryByText(one)).not.toBeInTheDocument();
  });

  it("refuses two rows that give one member different phones or sharing, and accepts an exact repeat", () => {
    expect(memberImportPhonePreview([
      { email: "Same@example.test", phone: "503-555-0100", phone_sharing: "" },
      { email: "same@example.test", phone: "503-555-0100", phone_sharing: "private" },
      { email: "two@example.test", phone: "503-555-0101", phone_sharing: "" },
      { email: "two@example.test", phone: "503-555-0102", phone_sharing: "" },
      { email: "share@example.test", phone: "503-555-0103", phone_sharing: "" },
      { email: "share@example.test", phone: "503-555-0103", phone_sharing: "shared" },
    ]).map(({ rowNumber, problem }) => [rowNumber, problem])).toEqual([
      [1, null], [2, null], [3, "duplicate_member_phone"], [4, "duplicate_member_phone"], [5, "duplicate_member_phone"], [6, "duplicate_member_phone"],
    ]);
  });

  it.each(["en", "es"])("previews phones and sharing per row, refused rows first, and uploads the phone columns (%s)", async (lang) => {
    const client = { rpc: vi.fn(async (name) => {
      if (name === "stage_member_operations_import") return { data: { id: "batch-1", state: "uploaded", rowCount: 3 }, error: null };
      return { data: workspace(), error: null };
    }) };
    const { t, upload } = await openImports(lang, client);
    expect(screen.getByText(t("memberOperations.imports.phoneFormat"))).toBeInTheDocument();
    upload("email,phone,phone_sharing\nok@example.test,503-555-0100,\nshared@example.test,(503) 555-0101,shared\nbad@example.test,call me,");
    const preview = await screen.findByRole("region", { name: t("memberOperations.imports.phonePreview.title") });
    expect(within(preview).getByText(t("memberOperations.imports.phonePreview.problemsOne"))).toHaveAttribute("role", "status");
    const rows = within(preview).getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));
    expect(rows).toEqual([
      ["3", "bad@example.test", "call me", t("memberOperations.imports.phonePreview.sharing.private"), t("memberOperations.imports.error.invalid_phone")],
      ["1", "ok@example.test", "503-555-0100", t("memberOperations.imports.phonePreview.sharing.private"), t("memberOperations.imports.phonePreview.ready")],
      ["2", "shared@example.test", "(503) 555-0101", t("memberOperations.imports.phonePreview.sharing.shared"), t("memberOperations.imports.phonePreview.ready")],
    ]);
    expect(within(preview).getByRole("columnheader", { name: t("memberOperations.imports.field.phone_sharing") })).toBeInTheDocument();

    // #14868: a file whose preview lists a refused row is not uploaded, and the status says why.
    const blocked = screen.getByRole("button", { name: t("memberOperations.imports.stage.many", { count: 3 }) });
    expect(blocked).toBeDisabled();
    expect(screen.getByText(t("memberOperations.imports.phonePreview.uploadBlockedOne"))).toHaveAttribute("id", "member-operations-import-feedback");
    fireEvent.click(blocked);
    expect(client.rpc.mock.calls.some(([name]) => name === "stage_member_operations_import")).toBe(false);

    // The fixed file uploads with its phone columns.
    upload("email,phone,phone_sharing\nok@example.test,503-555-0100,\nshared@example.test,(503) 555-0101,shared\nfixed@example.test,503-555-0102,");
    const upload3 = await screen.findByRole("button", { name: t("memberOperations.imports.stage.many", { count: 3 }) });
    await waitFor(() => expect(upload3).toBeEnabled());
    fireEvent.click(upload3);
    await waitFor(() => expect(client.rpc.mock.calls.some(([name]) => name === "stage_member_operations_import")).toBe(true));
    const [, args] = client.rpc.mock.calls.find(([name]) => name === "stage_member_operations_import");
    expect(args.p_mapping).toEqual({ email: "email", phone: "phone", phone_sharing: "phone_sharing" });
    expect(args.p_rows[2]).toEqual({ email: "fixed@example.test", phone: "503-555-0102" });
  });

  it.each([
    ["en", "shared", "Request to share with Admins and campaign officers", "A private phone stays private until the worker shares it."],
    ["es", "compartido", "Solicitud para compartir con Administradores/as y dirigentes de la campaña", "Un teléfono privado sigue siendo privado hasta que el trabajador lo comparta."],
  ])("shows sharing requests, not saved visibility, even with several requests (%s, #16623)", async (lang, value, request, rule) => {
    const { t, upload } = await openImports(lang, { rpc: async () => ({ data: workspace(), error: null }) });
    upload(`email,phone,phone_sharing\na@example.test,503-555-0100,${value}\nb@example.test,503-555-0101,admins`);
    const preview = within(await screen.findByRole("region", { name: t("memberOperations.imports.phonePreview.title") }));
    expect(preview.getAllByRole("cell", { name: request })).toHaveLength(2);
    expect(preview.getByText(rule).compareDocumentPosition(preview.getByRole("table")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ["en", "Without a phone sharing column, numbers this import adds, corrects or repeats from an earlier import become private. Only the worker can share them again. A number the worker shared themselves stays as they chose."],
    ["es", "Sin una columna para compartir el teléfono, los números que esta importación agregue, corrija o repita de una importación anterior quedarán privados. Solo el trabajador puede volver a compartirlos. Si el propio trabajador compartió su número, se respeta su elección."],
  ])("warns that a repeated imported number becomes private too, but not one the member shared, as the server does (%s, #16623)", async (lang, warning) => {
    const { t, upload } = await openImports(lang, { rpc: async () => ({ data: workspace(), error: null }) });
    upload("email,phone\na@example.test,503-555-0100");
    const preview = within(await screen.findByRole("region", { name: t("memberOperations.imports.phonePreview.title") }));
    expect(preview.getByText(warning)).toBeInTheDocument();
  });

  it.each([
    ["en", "Without a phone sharing column, numbers this import adds, corrects or repeats from an earlier import become private. Only the worker can share them again. A number the worker shared themselves stays as they chose."],
    ["es", "Sin una columna para compartir el teléfono, los números que esta importación agregue, corrija o repita de una importación anterior quedarán privados. Solo el trabajador puede volver a compartirlos. Si el propio trabajador compartió su número, se respeta su elección."],
  ])("warns once above the rows only when no sharing column is mapped (%s, #16623)", async (lang, warning) => {
    const { t, upload } = await openImports(lang, { rpc: async () => ({ data: workspace(), error: null }) });
    upload("email,phone,extra\na@example.test,503-555-0100,\nb@example.test,503-555-0101,");
    const preview = within(await screen.findByRole("region", { name: t("memberOperations.imports.phonePreview.title") }));
    expect(screen.getByText(warning).compareDocumentPosition(preview.getByRole("table")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const column = screen.getByRole("combobox", { name: "extra" });
    fireEvent.change(column, { target: { value: "phone_sharing" } });
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    expect(preview.getAllByRole("cell", { name: t("memberOperations.imports.phonePreview.sharing.private") })).toHaveLength(2);
    fireEvent.change(column, { target: { value: "" } });
    expect(preview.getByText(warning)).toBeInTheDocument();
  });

  it("groups duplicate phones by the member ID before the email, as the server resolves rows (#14876)", () => {
    const one = "33333333-3333-4333-8333-333333333333", two = "44444444-4444-4444-8444-444444444444";
    expect(memberImportPhonePreview([
      // Two members who share an email cell but carry their own IDs are two members.
      { email: "shared@example.test", member_id: one, phone: "503-555-0100" },
      { email: "shared@example.test", member_id: two, phone: "503-555-0101" },
      // One member ID with two different phones is one member, whatever the email says.
      { email: "a@example.test", member_id: one.toUpperCase(), phone: "503-555-0102" },
    ]).map(({ rowNumber, problem }) => [rowNumber, problem])).toEqual([[1, "duplicate_member_phone"], [2, null], [3, "duplicate_member_phone"]]);
  });

  it("states how many phone rows block the upload and that the list shows them first, up to 50", () => {
    expect(translate("en", "memberOperations.imports.phonePreview.uploadBlocked", { count: "120" })).toContain("up to 50 rows");
    expect(translate("es", "memberOperations.imports.phonePreview.uploadBlocked", { count: "120" })).toContain("hasta 50 filas");
  });

  it("blocks a file whose duplicate member phones fall in different 500-row upload batches", async () => {
    const client = { rpc: vi.fn(async () => ({ data: workspace(), error: null })) };
    const { t, upload } = await openImports("en", client);
    const lines = Array.from({ length: 600 }, (_, index) => `m${index}@example.test,503-555-${String(1000 + index)}`);
    lines[550] = "m0@example.test,503-555-9999";
    upload(["email,phone", ...lines].join("\n"));
    await screen.findByText(t("memberOperations.imports.phonePreview.uploadBlocked", { count: "2" }));
    expect(screen.getByRole("button", { name: t("memberOperations.imports.stage.many", { count: "600" }) })).toBeDisabled();
  });

  it("shows no phone preview for a file without phones or for grievances", async () => {
    const client = { rpc: vi.fn(async () => ({ data: workspace(), error: null })) };
    const { t, upload } = await openImports("en", client);
    upload("email,department\nmember@example.test,Finance");
    await screen.findByText(t("memberOperations.imports.rowsReady.one", { count: 1 }));
    expect(screen.queryByRole("region", { name: t("memberOperations.imports.phonePreview.title") })).not.toBeInTheDocument();
  });

  it("caps a long preview and says how many rows it holds", async () => {
    const client = { rpc: vi.fn(async () => ({ data: workspace(), error: null })) };
    const { t, upload } = await openImports("en", client);
    const lines = Array.from({ length: 60 }, (_, index) => `m${index}@example.test,503-555-${String(1000 + index)}`);
    upload(["email,phone", ...lines].join("\n"));
    const preview = await screen.findByRole("region", { name: t("memberOperations.imports.phonePreview.title") });
    expect(within(preview).getAllByRole("row")).toHaveLength(51);
    expect(within(preview).getByText(t("memberOperations.imports.phonePreview.limited", { shown: "50", total: "60" }))).toHaveTextContent("Showing 50 of 60 rows with a phone or a sharing choice.");
  });

  it.each([
    ["en", "Row 2, Phone: Another row gives this worker a different phone or sharing. Keep one row for the worker’s phone.", "Row 3, Phone sharing: Write shared or private, or leave the cell blank to keep the phone private."],
    ["es", "Fila 2, Teléfono: Otra fila le da a este trabajador otro teléfono u otra forma de compartirlo. Deja una sola fila para el teléfono del trabajador.", "Fila 3, Compartir teléfono: Escribe compartido o privado, o deja la celda vacía para mantener el teléfono privado."],
  ])("names a phone the server refused, with its reason (%s)", async (lang, duplicatePhone, badSharing) => {
    const imports = [{
      id: "import-1", filename: "roster.csv", kind: "member", state: "validated", validCount: 1, errorCount: 2,
      errors: [
        { rowNumber: 2, field: "phone", code: "duplicate_member_phone", message: "Another row gives this member a different phone or sharing choice" },
        { rowNumber: 3, field: "phone_sharing", code: "invalid_phone_sharing", message: "Phone sharing must be private or shared" },
      ],
    }];
    const client = { rpc: vi.fn(async () => ({ data: workspace(imports), error: null })) };
    const { t } = await openImports(lang, client);
    expect(await screen.findByText(duplicatePhone)).toBeInTheDocument();
    expect(screen.getByText(badSharing)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("memberOperations.imports.commit") })).not.toBeInTheDocument();
  });

  // UX-UG-MEMBER-IMPORT-KEPT-PHONES-NOT-SAID-20261224: the import
  // fills an empty phone, corrects one an earlier import put there (#15822) and
  // never says whose was kept, so the page says it in general for
  // every member import.
  async function commitImport(lang, kind) {
    const batch = (state) => ({ id: "import-1", filename: "phones.csv", kind, state, validCount: 1, errorCount: 0, errors: [] });
    let committed = false;
    const client = { rpc: vi.fn(async (name) => {
      if (name === "commit_member_operations_import") {
        committed = true;
        return { data: { id: "import-1", state: "committed", importedCount: 1 }, error: null };
      }
      return { data: workspace([batch(committed ? "committed" : "validated")]), error: null };
    }) };
    const onNotice = vi.fn();
    const { t } = await openImports(lang, client, onNotice);
    fireEvent.click(await screen.findByRole("button", { name: t("memberOperations.imports.commit") }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    return { notice: onNotice.mock.calls[0][0], card: screen.getByRole("heading", { name: "phones.csv" }).closest("article") };
  }

  it.each([
    ["en", "Import complete. Imports keep numbers that workers saved or changed and never share private numbers.", "ask the worker to correct it on the website, in Settings, under Work and contact details."],
    ["es", "Importación completada. Las importaciones conservan los números que los trabajadores guardaron o cambiaron y nunca comparten números privados.", "pide al trabajador que lo corrija en el sitio web, en Ajustes, en Datos de trabajo y contacto."],
  ])("says after a member import that saved phones were kept and what the Admin can do (%s)", async (lang, said, instead) => {
    const { notice, card } = await commitImport(lang, "member");
    expect(notice).toBe(said);
    const kept = within(card).getByText(translate(lang, "memberOperations.imports.keptPhones"));
    expect(kept).toHaveTextContent(lang === "en" ? "Only the worker can share a private number." : "Solo el trabajador puede compartir un número privado.");
    expect(kept).toHaveTextContent(instead);
    // The page the sentence sends the member to is called that.
    expect(instead).toContain(translate(lang, "settings.profileDetailsTitle"));
    expect(instead).toContain(translate(lang, "nav.settings"));
  });

  // UX-UG-MEMBER-IMPORT-EARLIER-CARD-LOSES-GUIDANCE-20261229
  it.each(["en", "es"])("keeps the phone sentence on every member file imported here (%s)", async (lang) => {
    const kinds = { "first.csv": "member", "cases.csv": "grievance", "second.csv": "member", "waiting.csv": "member" };
    const done = new Set();
    const client = { rpc: vi.fn(async (name, args) => {
      if (name === "commit_member_operations_import") {
        const id = Object.values(args).find((value) => kinds[value]);
        done.add(id);
        return { data: { id, state: "committed", importedCount: 1 }, error: null };
      }
      return { data: workspace(Object.entries(kinds).map(([id, kind]) => ({
        id, filename: id, kind, state: done.has(id) ? "committed" : "validated", validCount: 1, errorCount: 0, errors: [],
      }))), error: null };
    }) };
    const onNotice = vi.fn();
    const { t } = await openImports(lang, client, onNotice);
    const card = (file) => within(screen.getByRole("heading", { name: file }).closest("article"));
    const said = () => Object.keys(kinds).filter((file) => card(file).queryByText(t("memberOperations.imports.keptPhones")));
    await screen.findByRole("heading", { name: "first.csv" });
    expect(said()).toEqual([]);
    for (const [index, [file, expected]] of [
      ["first.csv", ["first.csv"]], ["cases.csv", ["first.csv"]], ["second.csv", ["first.csv", "second.csv"]],
    ].entries()) {
      fireEvent.click(card(file).getByRole("button", { name: t("memberOperations.imports.commit") }));
      await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(index + 1));
      expect(said()).toEqual(expected);
    }
  });

  it("says nothing about phones after a grievance import, which carries none", async () => {
    const { notice, card } = await commitImport("en", "grievance");
    expect(notice).toBe("All rows imported.");
    expect(card).not.toHaveTextContent(/phone number/i);
  });
});
