// REQ-UNIONGROUND-CASE-TYPES-ADMIN-EDITOR-20261218 (#14667): the organization
// administrator's case types editor on the Labels page. It adds a type with a
// key, renames its English and Spanish names, retires and restores it, names
// the cause of a refused save and keeps what was typed.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { AdminCaseTypesCard, caseTypeFailureKey } from "../src/components/AdminCaseTypesCard.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { liveOrganizationCaseTypesApi } from "../src/lib/organizationSettingsAdmin.js";
import { CASE_TYPE_CATALOG_RESOURCE, caseTypeChoices, caseTypeLabel, normalizeCaseTypeCatalog } from "../src/lib/caseTypes.js";
import { saveOrganizationCaseType } from "../src/lib/memberApi.js";
import { adminStrings as en } from "../src/lib/i18n/locales/en/admin.js";
import { adminStrings as es } from "../src/lib/i18n/locales/es/admin.js";

const rows = [
  { type_key: "Discipline", label_en: "Discipline", label_es: "Disciplina", active: true },
  { type_key: "Pay", label_en: "Pay", label_es: "Salario", active: true },
  { type_key: "Telework", label_en: "Telework", label_es: "Teletrabajo", active: false },
];
const refusal = (code, message) => Object.assign(new Error(message), { code });

// The card reads the session's catalog; a save puts the server's list back
// into it, as the live API does in the app.
function Harness({ initial = rows, save, lang = "en", chapterScoped = false }) {
  const [catalog, setCatalog] = useState(() => normalizeCaseTypeCatalog(initial));
  const onNotice = vi.fn();
  const api = {
    saveOrganizationCaseType: async (...args) => {
      const result = await save(...args);
      setCatalog(normalizeCaseTypeCatalog(result.caseTypes));
      return result;
    },
  };
  return <LanguageProvider lang={lang} caseTypes={catalog}><AdminCaseTypesCard api={api} onNotice={onNotice} chapterScoped={chapterScoped} /></LanguageProvider>;
}
const card = () => within(document.getElementById("admin-case-types"));
const typeRow = (key) => within(document.querySelector(`[data-case-type-key="${key}"]`));

describe("organization case types editor", () => {
  it("lists every type with its key and state, retired included", () => {
    render(<Harness save={vi.fn()} />);
    expect(card().getByText(/Key: Telework · Retired/)).toBeInTheDocument();
    expect(card().getByText(/Key: Pay · Active/)).toBeInTheDocument();
    expect(typeRow("Telework").getByRole("button", { name: "Restore Telework" })).toBeInTheDocument();
    expect(typeRow("Pay").getByRole("button", { name: "Retire Pay" })).toBeInTheDocument();
  });

  it("adds a type with its key and both names, then clears the form", async () => {
    const save = vi.fn(async () => ({ caseType: {}, changed: true, caseTypes: [...rows, { type_key: "Workplace log", label_en: "Workplace log", label_es: "Registro del centro de trabajo", active: true }] }));
    render(<Harness save={save} />);
    const add = card().getByRole("button", { name: "Add issue type" });
    expect(add).toHaveAttribute("aria-disabled", "true");
    fireEvent.change(card().getByRole("textbox", { name: "Key" }), { target: { value: "  Workplace log " } });
    const names = card().getAllByRole("textbox", { name: /^(English|Spanish) name$/ });
    fireEvent.change(names[0], { target: { value: "Workplace log" } });
    fireEvent.change(names[1], { target: { value: "Registro del centro de trabajo" } });
    fireEvent.click(add);
    await waitFor(() => expect(save).toHaveBeenCalledWith("add", "Workplace log", "Workplace log", "Registro del centro de trabajo"));
    expect(await card().findByText(/Key: Workplace log · Active/)).toBeInTheDocument();
    await waitFor(() => expect(card().getByRole("textbox", { name: "Key" })).toHaveValue(""));
  });

  it("says why Add is blocked: a key already used, active or retired", () => {
    render(<Harness save={vi.fn()} />);
    fireEvent.change(card().getByRole("textbox", { name: "Key" }), { target: { value: "telework" } });
    const names = card().getAllByRole("textbox", { name: /^(English|Spanish) name$/ });
    fireEvent.change(names[0], { target: { value: "Remote work" } });
    fireEvent.change(names[1], { target: { value: "Trabajo remoto" } });
    expect(card().getByText(en["admin.caseTypes.keyTaken"])).toBeInTheDocument();
    expect(card().getByRole("button", { name: "Add issue type" })).toHaveAttribute("aria-disabled", "true");
  });

  it("renames a type's names under the same key", async () => {
    const save = vi.fn(async (_action, key, labelEn, labelEs) => ({ changed: true, caseTypes: rows.map((row) => row.type_key === key ? { ...row, label_en: labelEn, label_es: labelEs } : row) }));
    render(<Harness save={save} />);
    fireEvent.change(typeRow("Pay").getByRole("textbox", { name: "English name for Pay" }), { target: { value: "Pay and wages" } });
    fireEvent.click(typeRow("Pay").getByRole("button", { name: "Save names for Pay" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("relabel", "Pay", "Pay and wages", "Salario"));
    await waitFor(() => expect(typeRow("Pay").getByRole("textbox", { name: "English name for Pay" })).toHaveValue("Pay and wages"));
  });

  it("retires and restores a type, and never retires the last active one", async () => {
    const save = vi.fn(async (action, key) => ({ changed: true, caseTypes: rows.map((row) => row.type_key === key ? { ...row, active: action === "restore" } : row) }));
    render(<Harness save={save} />);
    fireEvent.click(typeRow("Pay").getByRole("button", { name: "Retire Pay" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("retire", "Pay", null, null));
    expect(await card().findByText(/Key: Pay · Retired/)).toBeInTheDocument();
    // Discipline is now the only active type: Retire says why it is blocked.
    expect(typeRow("Discipline").getByRole("button", { name: "Retire Discipline" })).toHaveAttribute("aria-disabled", "true");
    expect(typeRow("Discipline").getByText(en["admin.caseTypes.lastActive"])).toBeInTheDocument();
    fireEvent.click(typeRow("Pay").getByRole("button", { name: "Restore Pay" }));
    await waitFor(() => expect(save).toHaveBeenLastCalledWith("restore", "Pay", null, null));
    expect(await card().findByText(/Key: Pay · Active/)).toBeInTheDocument();
  });

  it("names the cause of a refused save beside it and keeps what was typed", async () => {
    const save = vi.fn(async () => { throw refusal("23505", "a case type with this key already exists"); });
    render(<Harness save={save} />);
    fireEvent.change(card().getByRole("textbox", { name: "Key" }), { target: { value: "Mandatory overtime" } });
    const names = card().getAllByRole("textbox", { name: /^(English|Spanish) name$/ });
    fireEvent.change(names[0], { target: { value: "Mandatory overtime" } });
    fireEvent.change(names[1], { target: { value: "Horas extra obligatorias" } });
    fireEvent.click(card().getByRole("button", { name: "Add issue type" }));
    expect(await card().findByRole("alert")).toHaveTextContent(en["admin.caseTypes.errorDuplicate"]);
    expect(card().getByRole("textbox", { name: "Key" })).toHaveValue("Mandatory overtime");
    expect(names[1]).toHaveValue("Horas extra obligatorias");
  });

  it("maps every server refusal to its own words", () => {
    expect(caseTypeFailureKey(refusal("23505"))).toBe("admin.caseTypes.errorDuplicate");
    expect(caseTypeFailureKey(refusal("23514"))).toBe("admin.caseTypes.errorLastActive");
    expect(caseTypeFailureKey(refusal("P0002"))).toBe("admin.caseTypes.errorNotFound");
    expect(caseTypeFailureKey(refusal("42501"))).toBe("admin.caseTypes.errorNotAllowed");
    expect(caseTypeFailureKey(refusal("22023", "case type key is required (100 characters max)"))).toBe("admin.caseTypes.errorKey");
    expect(caseTypeFailureKey(refusal("22023", "English and Spanish labels are required (100 characters max)"))).toBe("admin.caseTypes.errorLabels");
    // The reply was lost, so the type may have been saved (#15804).
    expect(caseTypeFailureKey(new TypeError("Failed to fetch"))).toBe("offline.unconfirmed");
    // #14800: a 22023 that is neither the key nor the names is a plain failure.
    expect(caseTypeFailureKey(refusal("22023", "unknown case type action"))).toBe("admin.caseTypes.errorFailed");
    // #14800: a held starter key the list hides is reserved, not "already listed".
    expect(caseTypeFailureKey(refusal("23505", "a case type with this key already exists"), { key: " legal THREAT " })).toBe("admin.caseTypes.errorReserved");
    expect(caseTypeFailureKey(refusal("23505", "a case type with this key already exists"), { key: "Workplace log" })).toBe("admin.caseTypes.errorDuplicate");
  });

  // #14800: while features.cases.shut_off_and_legal_threat is held the list
  // hides Account shut off and Legal threat; adding either key says it is a
  // reserved starter key, never that the organization lists a type with it.
  it.each([["en", "Account shut off", en], ["es", "legal threat", es]])("refuses a hidden held starter key as reserved (%s)", (lang, key, words) => {
    const save = vi.fn();
    render(<Harness save={save} lang={lang} />);
    const keyBox = card().getAllByRole("textbox").find((box) => box.getAttribute("aria-describedby"));
    fireEvent.change(keyBox, { target: { value: key } });
    const boxes = card().getAllByRole("textbox").filter((box) => !box.getAttribute("aria-describedby") && !box.getAttribute("aria-label"));
    fireEvent.change(boxes[0], { target: { value: "Reserved" } });
    fireEvent.change(boxes[1], { target: { value: "Reservado" } });
    expect(card().getByText(words["admin.caseTypes.keyReserved"])).toBeInTheDocument();
    expect(card().queryByText(words["admin.caseTypes.keyTaken"])).toBeNull();
    expect(keyBox).toHaveValue(key);
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps the taken-key wording when the held starter type is turned on and listed", () => {
    render(<Harness save={vi.fn()} initial={[...rows, { type_key: "Legal threat", label_en: "Legal threat", label_es: "Amenaza legal", active: true }]} />);
    fireEvent.change(card().getByRole("textbox", { name: "Key" }), { target: { value: "Legal threat" } });
    expect(card().getByText(en["admin.caseTypes.keyTaken"])).toBeInTheDocument();
    expect(card().queryByText(en["admin.caseTypes.keyReserved"])).toBeNull();
  });

  it("lists a key the way the server stores it, trimming ordinary spaces only", () => {
    const catalog = normalizeCaseTypeCatalog([{ type_key: "  Pay  ", label_en: "Pay", label_es: "Salario", active: true }, { type_key: "\u00a0Odd\u00a0", label_en: "Odd", label_es: "Raro", active: true }]);
    expect(catalog.map((row) => row.key)).toEqual(["Pay", "\u00a0Odd\u00a0"]);
    // The same key finds its own names, as stored (#14913).
    const translator = Object.assign((key) => key, { caseTypes: catalog, lang: "es" });
    expect(caseTypeLabel("\u00a0Odd\u00a0", translator)).toBe("Raro");
    expect(caseTypeLabel(" Pay ", translator)).toBe("Salario");
    expect(caseTypeChoices(catalog, { keep: "\u00a0Odd\u00a0" })).toEqual(["Pay", "\u00a0Odd\u00a0"]);
  });

  it("speaks Spanish and refuses a campaign-only administrator", () => {
    render(<Harness save={vi.fn()} lang="es" />);
    expect(card().getByRole("button", { name: "Agregar tipo de asunto" })).toBeInTheDocument();
    expect(card().getByText(/Clave: Telework · Retirado/)).toBeInTheDocument();
    expect(Object.keys(es).filter((key) => key.startsWith("admin.caseTypes.")).sort())
      .toEqual(Object.keys(en).filter((key) => key.startsWith("admin.caseTypes.")).sort());
  });

  it("shows no list when the catalog could not be read", () => {
    render(<LanguageProvider lang="en" caseTypes={null} caseTypesUnavailable><AdminCaseTypesCard api={{ saveOrganizationCaseType: vi.fn() }} /></LanguageProvider>);
    expect(screen.getByRole("alert")).toHaveTextContent(en["admin.caseTypes.unavailable"]);
    expect(screen.queryByRole("button", { name: "Add issue type" })).toBeNull();
  });
});

describe("case type save transport", () => {
  it("calls the one server function with the action, key and names", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { changed: true, caseTypes: [] }, error: null });
    await saveOrganizationCaseType({ rpc }, "relabel", "Pay", "Pay and wages", "Salario y pagos");
    expect(rpc).toHaveBeenCalledWith("save_organization_case_type", { p_action: "relabel", p_type_key: "Pay", p_label_en: "Pay and wages", p_label_es: "Salario y pagos" });
    rpc.mockResolvedValueOnce({ data: null, error: { code: "23505", message: "a case type with this key already exists" } });
    await expect(saveOrganizationCaseType({ rpc }, "add", "Pay", "Pay", "Salario")).rejects.toMatchObject({ code: "23505" });
  });

  it("puts the server's list into the session and drops the cached catalog read, unless the session moved on", async () => {
    let current = true;
    const guardRef = { current: { captureOperation: () => ({ isCurrent: () => current }) } };
    const loaderRef = { current: { invalidateResources: vi.fn() } };
    const setData = vi.fn();
    const save = vi.fn(async () => ({ changed: true, caseTypes: rows }));
    const api = liveOrganizationCaseTypesApi({ save, guardRef, loaderRef, setData });
    await api.saveOrganizationCaseType("retire", "Pay");
    expect(loaderRef.current.invalidateResources).toHaveBeenCalledWith([CASE_TYPE_CATALOG_RESOURCE]);
    const next = setData.mock.calls[0][0]({ member: {} });
    expect(next.organizationCaseTypes.map((row) => row.key)).toEqual(["Discipline", "Telework", "Pay"]);
    current = false;
    expect(await api.saveOrganizationCaseType("restore", "Pay")).toBeUndefined();
    expect(setData).toHaveBeenCalledTimes(1);
  });
});
