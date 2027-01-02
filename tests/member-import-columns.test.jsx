// UX-UG-MEMBER-IMPORT-FILE-COLUMNS-AND-WORDS-20261224: the member
// import matches the names people give their columns, names every column it
// leaves out, offers an example file, and speaks Spanish in the file too.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue, t as translate } from "../src/lib/i18n.js";
import { MemberOperations } from "../src/features/memberOperations/MemberOperations.jsx";
import { exampleMemberImportCsv } from "../src/features/memberOperations/exampleImport.js";
import { parseRosterInvitations } from "../src/features/memberOperations/rosterInvitations.js";
import { importFileRow, importRows, matchImportColumns, memberImportPhonePreview, parseMemberOperationsCsv, validateMemberOperationsMapping } from "../src/features/memberOperations/csv.js";

const actor = {
  userId: "11111111-1111-4111-8111-111111111111", selectedOrganizationId: "22222222-2222-4222-8222-222222222222",
  membershipStatus: "active", selectedHat: "admin", organizationRoles: ["admin"], mfaSatisfied: true,
};
const fieldsOf = (kind, headerLine) => {
  const { headers, names } = parseMemberOperationsCsv(`${headerLine}\nx`);
  const mapping = matchImportColumns(kind, headers);
  return headers.map((header) => [names[header], mapping[header]]);
};

async function openImports(lang, imports = []) {
  const client = { rpc: vi.fn(async (name) => (name === "stage_member_operations_import"
    ? { data: { id: "batch-1", state: "uploaded", rowCount: 1 }, error: null }
    : { data: { state: "ready", organizationId: actor.selectedOrganizationId, directory: { items: [], nextCursor: null }, campaigns: [], imports, deliveryConfigured: false }, error: null })) };
  const onNotice = vi.fn();
  const t = (key, vars) => translate(lang, key, vars);
  const view = render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} onNotice={onNotice} /></LanguageProvider>);
  fireEvent.click(await screen.findByRole("button", { name: t("memberOperations.tab.imports") }));
  const choose = (source) => {
    const file = new File([source], "people.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: vi.fn().mockResolvedValue(source) });
    fireEvent.change(view.container.querySelector('input[type="file"]'), { target: { files: [file] } });
  };
  return { client, onNotice, t, choose };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("matching the columns of a member file", () => {
  it("knows common names in English and Spanish, with or without accents", () => {
    expect(fieldsOf("member", "E-mail,Cell phone,Share phone,Dept.,Worksite,Date of hire,Membership type")).toEqual([
      ["E-mail", "email"], ["Cell phone", "phone"], ["Share phone", "phone_sharing"], ["Dept.", "department"],
      ["Worksite", "work_location"], ["Date of hire", "hire_date"], ["Membership type", "membership_class"],
    ]);
    expect(fieldsOf("member", "Correo electrónico,Teléfono celular,Compartir teléfono,Puesto,Departamento,Centro de trabajo,Fecha de contratación,Número de trabajador")).toEqual([
      ["Correo electrónico", "email"], ["Teléfono celular", "phone"], ["Compartir teléfono", "phone_sharing"], ["Puesto", "job_title"],
      ["Departamento", "department"], ["Centro de trabajo", "work_location"], ["Fecha de contratación", "hire_date"], ["Número de trabajador", "member_number"],
    ]);
    expect(fieldsOf("member", "Correo electronico,Telefono")).toEqual([["Correo electronico", "email"], ["Telefono", "phone"]]);
    expect(fieldsOf("grievance", "Correo,Referencia,Título,Plazo")).toEqual([["Correo", "member_email"], ["Referencia", "reference"], ["Título", "title"], ["Plazo", "deadline"]]);
  });

  it("gives a field to one column, its own name first, and leaves an unclear name to the Admin", () => {
    expect(fieldsOf("member", "Email,Cell phone,Phone,Mobile")).toEqual([["Email", "email"], ["Cell phone", ""], ["Phone", "phone"], ["Mobile", ""]]);
    expect(fieldsOf("member", "Email,Mobile,Cell phone")).toEqual([["Email", "email"], ["Mobile", "phone"], ["Cell phone", ""]]);
    // The union office, the day a person joined the union, a social security number, private notes.
    for (const name of ["Title", "Position", "Cargo", "Start date", "Fecha de ingreso", "Número de afiliación", "Notes", "Notas", "Home phone", "Work phone"]) {
      expect(fieldsOf("member", `Email,${name}`)[1], name).toEqual([name, ""]);
    }
    expect(matchImportColumns("toString", ["email"])).toEqual({ email: "" });
  });

  it.each(["en", "es"])("matches every column named as the form names its field (%s)", (lang) => {
    for (const field of ["member_id", "email", "member_number", "job_title", "department", "work_location", "hire_date", "membership_class", "preferred_language", "administrative_notes", "phone", "phone_sharing"]) {
      expect(fieldsOf("member", catalogue[lang][`memberOperations.imports.field.${field}`])[0][1], `${lang} ${field}`).toBe(field);
    }
  });
});

describe("two columns that fit one field (UX-UNIONGROUND-MEMBER-IMPORT-TAKES-AN-EMPTY-PHONE-COLUMN-FIRST-20261224)", () => {
  const mapped = (source) => { const { headers, rows } = parseMemberOperationsCsv(source); return matchImportColumns("member", headers, rows); };
  it("takes the one that holds values, also over the field's own name", () => {
    expect(mapped("Email,Mobile,Cell\na@example.org,,503-555-0100\nb@example.org,-,")).toEqual({ email: "email", mobile: "", cell: "phone" });
    expect(mapped("Email,Phone,Cell\na@example.org, ,503-555-0100")).toEqual({ email: "email", phone: "", cell: "phone" });
    expect(mapped("Email,E-mail,Dept,Department\n,a@example.org,Finance,N/A")).toEqual({ email: "", e_mail: "email", dept: "department", department: "" });
  });
  it("keeps the field's own name, then the first, when both or neither hold values", () => {
    expect(mapped("Email,Cell,Phone\na@example.org,503-555-0100,\nb@example.org,,503-555-0101")).toEqual({ email: "email", cell: "", phone: "phone" });
    expect(mapped("Email,Mobile,Cell\na@example.org,503-555-0100,\nb@example.org,,503-555-0101")).toEqual({ email: "email", mobile: "phone", cell: "" });
    expect(mapped("Email,Cell,Phone\na@example.org,,")).toEqual({ email: "email", cell: "", phone: "phone" });
  });
  it("passes over an empty language column for a filled one, and a filled one it cannot read for an empty one", () => {
    expect(mapped("Email,Language,Idioma\na@example.org,,Spanish")).toEqual({ email: "email", language: "", idioma: "preferred_language" });
    expect(mapped("Email,Language,Idioma\na@example.org,Portuguese,Spanish")).toEqual({ email: "email", language: "", idioma: "preferred_language" });
  });
});

describe("the separator when a heading holds both signs", () => {
  it("is the one that parts more names the import knows", () => {
    const read = (source) => parseMemberOperationsCsv(source);
    expect(read("Apellidos, nombre;Correo\nSol, Ana;a@example.org").rows).toEqual([{ apellidos_nombre: "Sol, Ana", correo: "a@example.org" }]);
    expect(read("Email,Languages (en; es; pt)\na@example.org,en; es").rows).toEqual([{ email: "a@example.org", languages_en_es_pt: "en; es" }]);
    expect(read('"Correo";"Apellidos; nombre";Área, turno, sede\na@example.org;"Sol; Ana";B').rows)
      .toEqual([{ correo: "a@example.org", apellidos_nombre: "Sol; Ana", area_turno_sede: "B" }]);
    // No known name either way: more names win, and the comma wins a tie.
    expect(read("Uno;Dos;Tres, cuatro\n1;2;3").headers).toEqual(["uno", "dos", "tres_cuatro"]);
    expect(read("Uno;Dos,Tres\n1,2").headers).toEqual(["uno_dos", "tres"]);
    expect(parseRosterInvitations("Email;Full name (first, middle, last);Full name\nana@example.org;x;Ana Sol")[0]).toMatchObject({ email: "ana@example.org", fullName: "Ana Sol", state: "ready" });
  });
});

describe("values the server would refuse a whole file for", () => {
  const read = (source) => { const { headers, rows } = parseMemberOperationsCsv(source); return { mapping: matchImportColumns("member", headers, rows), rows }; };
  it("reads the names of the two languages, and leaves a column with another one out", () => {
    const named = read("Email,Language\na@example.org,English\nb@example.org,español\nc@example.org,\nd@example.org,EN\ne@example.org,Inglés");
    expect(named.mapping).toEqual({ email: "email", language: "preferred_language" });
    expect(importRows("member", named.rows, named.mapping).map((row) => row.preferred_language)).toEqual(["en", "es", undefined, "en", "en"]);
    for (const heading of ["Language", "Preferred language"]) {
      expect(Object.values(read(`Email,${heading}\na@example.org,English\nb@example.org,Portuguese`).mapping), heading).toEqual(["email", ""]);
    }
  });

  it("leaves a member ID column out when no value is the app's own, and keeps it for one wrong value, so the server names that row", () => {
    const own = "33333333-3333-4333-8333-333333333333";
    for (const heading of ["Worker ID", "ID de trabajador"]) {
      expect(Object.values(read(`Email,${heading}\na@example.org,${own}\nb@example.org,`).mapping), heading).toEqual(["email", "member_id"]);
      expect(Object.values(read(`Email,${heading}\na@example.org,${own}\nb@example.org,1042`).mapping), heading).toEqual(["email", "member_id"]);
      expect(Object.values(read(`Email,${heading}\na@example.org,1041\nb@example.org,1042`).mapping), heading).toEqual(["email", ""]);
    }
  });

  it("reads a dash, N/A and invisible characters as a blank cell, in the upload and in the phone list", () => {
    const { mapping, rows } = read(["Email,Phone,Share phone,Job title,Department,Work location,Language,Admin notes",
      "a@example.org,-,—,-,N/A,n / a,-,\u200b", "b@example.org,\u00a0,\t,NA team,A-1,3,English,\u2212", "c@example.org,call me,,,,,,", "d@example.org,503-555-0100,\u2713,,,,,*"].join("\n"));
    expect(Object.values(mapping)).not.toContain("");
    const sent = importRows("member", rows, mapping);
    expect(sent).toEqual([{ email: "a@example.org" },
      { email: "b@example.org", job_title: "NA team", department: "A-1", work_location: "3", preferred_language: "en" },
      { email: "c@example.org", phone: "call me" },
      { email: "d@example.org", phone: "503-555-0100", phone_sharing: "\u2713", administrative_notes: "*" }]);
    expect(memberImportPhonePreview(sent).map((row) => [row.rowNumber, row.problem])).toEqual([[3, "invalid_phone"], [4, "invalid_phone_sharing"]]);
  });

  it("reads a file with semicolons, as Excel saves it in a Spanish region", () => {
    const { mapping, rows } = read('Correo;Teléfono;Puesto\r\na@example.org;503-555-0100;"Consejera; noches"\r\n');
    expect(importRows("member", rows, mapping)).toEqual([{ email: "a@example.org", phone: "503-555-0100", job_title: "Consejera; noches" }]);
    expect(parseMemberOperationsCsv("Email,Notes; other\na@example.org,x").names).toEqual({ email: "Email", notes_other: "Notes; other" });
    expect(Object.values(read('Apellidos, nombre;Correo;Teléfono\nSol, Ana;a@example.org;503-555-0100').mapping)).toEqual(["", "email", "phone"]);
    expect(Object.values(read('"Name; first; last",Email\nAna,a@example.org').mapping)).toEqual(["", "email"]);
  });

  it("does not count or upload a row that holds only spaces", () => {
    expect(read("Email,Job title\n , \na@example.org,Counselor\n\t,\n").rows).toEqual([{ email: "a@example.org", job_title: "Counselor" }]);
  });

  it("reads a roster invitation file with semicolons too", () => {
    expect(parseRosterInvitations("Email;Full name;Locale\r\nana@example.org;Ana Sol;es\r\n"))
      .toEqual([{ row: 2, email: "ana@example.org", fullName: "Ana Sol", locale: "es", state: "ready" }]);
  });
});

describe("the Imports form", () => {
  it.each([
    ["en", "The accents in this file cannot be read. Save it as CSV UTF-8, then choose the file again."],
    ["es", "No se pueden leer los acentos de este archivo. Guárdalo como CSV UTF-8 y vuelve a elegir el archivo."],
  ])("refuses a file whose accents were lost, instead of saving them so (%s)", async (lang, words) => {
    const { choose, t } = await openImports(lang);
    // "Email;Puesto / a@example.org;Técnica" as Excel writes it for older Windows programs.
    choose(new TextDecoder().decode(Uint8Array.from([..."Email;Puesto\na@example.org;T\u00e9cnica"].map((sign) => sign.charCodeAt(0)))));
    expect((await screen.findByText(words)).closest('[aria-live="polite"]')).not.toBeNull();
    expect(screen.queryByText(t("memberOperations.imports.mapColumns"))).toBeNull();
  });

  it.each(["en", "es"])("does not send a blank cell of a member file, which would empty the saved field, and says so (%s)", async (lang) => {
    const { choose, client, t } = await openImports(lang);
    expect(screen.getByText(lang === "en"
      ? "A blank cell, a dash or N/A keeps what is saved, except in the phone sharing column, where it means private for the phone in that row. A row without a phone changes no sharing. To empty a field other than the phone, open the worker under Directory, clear the field and save."
      : "Una celda vacía, un guion o N/A conserva lo guardado, excepto en la columna para compartir el teléfono, donde significa privado para el teléfono de esa fila. Una fila sin teléfono no cambia cómo se comparte. Para vaciar un campo que no sea el teléfono, abre al trabajador en Directorio, borra el campo y guarda. En la columna para compartir el teléfono también valen compartido y privado.")).toBeInTheDocument();
    choose("Email,Phone,Job title,Department,Work location\nana@example.org,503-555-0100,,  ,\nben@example.org,,Case manager,,Main office");
    const upload = await screen.findByRole("button", { name: t("memberOperations.imports.stage.many", { count: 2 }) });
    await waitFor(() => expect(upload).toBeEnabled());
    fireEvent.click(upload);
    await waitFor(() => expect(client.rpc.mock.calls.some(([name]) => name === "stage_member_operations_import")).toBe(true));
    expect(client.rpc.mock.calls.find(([name]) => name === "stage_member_operations_import")[1].p_rows).toEqual([
      { email: "ana@example.org", phone: "503-555-0100" },
      { email: "ben@example.org", job_title: "Case manager", work_location: "Main office" },
    ]);
    // A grievance file has no saved field to keep; its rows go as they are.
    expect(importRows("grievance", [{ title: "T", plazo: "" }], { title: "title", plazo: "deadline" })).toEqual([{ title: "T", deadline: "" }]);
  });

  it.each([
    ["en", "These columns are not imported: Home phone, Shoe size. To import one, choose what it holds under Map columns.", "This column is not imported: Shoe size. To import it, choose what it holds under Map columns."],
    ["es", "Estas columnas no se importan: Home phone, Shoe size. Para importar una, elige qué contiene en Asignar columnas.", "Esta columna no se importa: Shoe size. Para importarla, elige qué contiene en Asignar columnas."],
  ])("names the columns left out in the status, until the Admin matches them (%s)", async (lang, both, one) => {
    const { choose, client, t } = await openImports(lang);
    choose("E-mail,Home phone,Shoe size\nperson@example.org,503-555-0100,9");
    const said = await screen.findByText(both);
    const status = said.closest('[aria-live="polite"]');
    expect(status).toHaveTextContent(t("memberOperations.imports.rowsReady.one"));
    const upload = screen.getByRole("button", { name: t("memberOperations.imports.stage.one", { count: 1 }) });
    expect(upload).toHaveAccessibleDescription(expect.stringContaining(both));
    fireEvent.change(screen.getByRole("combobox", { name: "Home phone" }), { target: { value: "phone" } });
    expect(screen.getByText(one)).toBeInTheDocument();
    fireEvent.click(upload);
    await waitFor(() => expect(client.rpc.mock.calls.some(([name]) => name === "stage_member_operations_import")).toBe(true));
    expect(client.rpc.mock.calls.find(([name]) => name === "stage_member_operations_import")[1].p_rows).toEqual([{ email: "person@example.org", phone: "503-555-0100" }]);
  });

  it.each(["en", "es"])("names the empty column as left out and uploads the filled one (%s)", async (lang) => {
    const { choose, client, t } = await openImports(lang);
    choose("Email,Mobile,Cell\nperson@example.org,,503-555-0100");
    expect(await screen.findByText(t("memberOperations.imports.leftOut.one", { columns: "Mobile" }))).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Cell" })).toHaveValue("phone");
    fireEvent.click(screen.getByRole("button", { name: t("memberOperations.imports.stage.one", { count: 1 }) }));
    await waitFor(() => expect(client.rpc.mock.calls.some(([name]) => name === "stage_member_operations_import")).toBe(true));
    expect(client.rpc.mock.calls.find(([name]) => name === "stage_member_operations_import")[1].p_rows).toEqual([{ email: "person@example.org", phone: "503-555-0100" }]);
  });

  it.each([
    ["en", "Language is not imported, because this import knows only English and Spanish. Correct or empty these cells, then choose the file again: row 2 (Portuguese), row 3 (Polski).",
      "row 1 (xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx…), row 2 (pt), row 3 (pt), row 4 (pt), row 5 (pt) and 2 more."],
    ["es", "Language no se importa, porque esta importación solo conoce inglés y español. Corrige o vacía estas celdas y vuelve a elegir el archivo: fila 2 (Portuguese), fila 3 (Polski).",
      "fila 1 (xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx…), fila 2 (pt), fila 3 (pt), fila 4 (pt), fila 5 (pt) y 2 más."],
  ])("says why a language column is left out and which cells to correct (%s)", async (lang, words, many) => {
    const { choose, t } = await openImports(lang);
    choose("Email,Language,Shoe size\na@example.org,English,1\nb@example.org,Portuguese,2\nc@example.org,Polski,3\nd@example.org,-,4");
    const status = (await screen.findByText(words)).closest('[aria-live="polite"]');
    expect(status).toHaveTextContent(t("memberOperations.imports.rowsCounted"));
    // The other column keeps its own sentence, and the language is not named twice.
    expect(status).toHaveTextContent(t("memberOperations.imports.leftOut.one", { columns: "Shoe size" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: "administrative_notes" } });
    expect(screen.queryByText(words)).toBeNull();
    choose(`Email,Idioma\n${["x".repeat(60), "pt", "pt", "pt", "pt", "pt", "pt"].map((value, index) => `p${index}@example.org,${value}`).join("\n")}`);
    expect(await screen.findByText((text) => text.endsWith(many))).toBeInTheDocument();
  });

  it("uploads compartido and privado as the words the server knows", async () => {
    const { choose, client, t } = await openImports("es");
    choose("Correo,Teléfono,Compartir teléfono\nuna@example.org,503-555-0100,Compartido\ndos@example.org,503-555-0101,privado\ntres@example.org,503-555-0102,shared");
    const upload = await screen.findByRole("button", { name: t("memberOperations.imports.stage.many", { count: 3 }) });
    await waitFor(() => expect(upload).toBeEnabled());
    fireEvent.click(upload);
    await waitFor(() => expect(client.rpc.mock.calls.some(([name]) => name === "stage_member_operations_import")).toBe(true));
    const [, args] = client.rpc.mock.calls.find(([name]) => name === "stage_member_operations_import");
    expect(args.p_rows.map((row) => row.phone_sharing)).toEqual(["shared", "private", "shared"]);
    expect(memberImportPhonePreview([{ email: "x@example.org", phone: "5035550100", phone_sharing: "compartida" }, { email: "y@example.org", phone: "5035550101", phone_sharing: "todos" }]).map((row) => [row.sharing, row.problem]))
      .toEqual([["shared", null], [null, "invalid_phone_sharing"]]);
  });

  it.each(["en", "es"])("says how rows are counted, and counts a part of a large file from the whole file (%s)", async (lang) => {
    const error = { rowNumber: 1, field: "email", code: "member_not_found", message: "No member" };
    await openImports(lang, [
      { id: "a", filename: "people.csv [501-1000]", kind: "member", state: "failed", validCount: 0, errorCount: 1, errors: [error] },
      { id: "b", filename: "small.csv", kind: "member", state: "failed", validCount: 0, errorCount: 1, errors: [error] },
    ]);
    const card = (name) => within(screen.getByRole("heading", { name }).closest("article"));
    const row = lang === "en" ? "Row" : "Fila";
    expect(card("people.csv [501-1000]").getByText(new RegExp(`^${row} 501,`))).toBeInTheDocument();
    expect(card("small.csv").getByText(new RegExp(`^${row} 1,`))).toBeInTheDocument();
    expect(card("small.csv").getByText(lang === "en"
      ? "Row 1 is the first row under your column names, usually line 2 of the spreadsheet. Blank rows are not counted."
      : "La fila 1 es la primera debajo de los nombres de tus columnas, normalmente la línea 2 de la hoja de cálculo. Las filas en blanco no se cuentan.")).toBeInTheDocument();
    expect(importFileRow("report [2-9].csv", 3)).toBe(3);
  });

  it.each(["en", "es"])("offers an example file whose every column and row the import takes (%s)", async (lang) => {
    const { onNotice, t } = await openImports(lang);
    const press = () => fireEvent.click(screen.getByRole("button", { name: t("memberOperations.imports.example.download") }));
    vi.stubGlobal("URL", Object.assign(Object.create(URL), { createObjectURL: undefined }));
    press();
    expect(onNotice).toHaveBeenLastCalledWith(t("memberOperations.imports.example.failed"));
    vi.stubGlobal("URL", Object.assign(Object.create(URL), { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    press();
    expect(onNotice).toHaveBeenLastCalledWith(t("memberOperations.imports.example.saved"));
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
    const { headers, rows } = parseMemberOperationsCsv(exampleMemberImportCsv(t));
    const mapping = matchImportColumns("member", headers, rows);
    expect(Object.values(mapping)).not.toContain("");
    expect(validateMemberOperationsMapping("member", mapping).valid).toBe(true);
    const mapped = importRows("member", rows, mapping);
    expect(mapped.every((row) => Object.keys(row).length === 3)).toBe(true);
    expect(memberImportPhonePreview(mapped).map((row) => [row.sharing, row.problem])).toEqual([["shared", null], ["private", null]]);
    expect(rows).toHaveLength(2);
  });
});

describe("the words around an imported phone", () => {
  it("says who sees it, not that the member shared it", () => {
    expect(catalogue.en["admin.command.sharedDetails"]).toBe("Visible to Admins and campaign officers");
    expect(catalogue.es["admin.command.sharedDetails"]).toBe("Visible para Administradores/as y dirigentes de la campaña");
  });

  it("calls Member operations by one Spanish name", () => {
    expect(catalogue.es["memberOperations.title"]).toBe(catalogue.es["workspace.memberOperations"]);
    expect(Object.values(catalogue.es).filter((text) => /operaciones de membresía/i.test(text))).toEqual([]);
  });
});
