// UX-UG-DEVELOPER-AND-MACHINE-TEXT-SHOWN-TO-PEOPLE-20261122 (#9529):
// Admin -> Member operations -> Imports says why a column mapping cannot be
// uploaded in the reader's language, naming fields as the mapping lists do
// ("Member ID", "ID de miembro"), never as stored keys ("member id").
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { MemberOperations } from "../src/features/memberOperations/MemberOperations.jsx";
import { validateMemberOperationsMapping } from "../src/features/memberOperations/csv.js";

const COPY = {
  en: {
    identity: "Map a column to Worker ID or Email so existing workers can be found.",
    duplicate: "Map each field to only one column.",
    grievance: "Map a column to each required issue field: Campaign ID, Reference, Title.",
    unsupportedField: "One or more columns are mapped to a field this import does not use.",
    unsupportedKind: "Choose a supported import type and map its columns.",
  },
  es: {
    identity: "Asigna una columna a ID de trabajador o Correo para encontrar a los trabajadores existentes.",
    duplicate: "Asigna cada campo a una sola columna.",
    grievance: "Asigna una columna a cada campo obligatorio del asunto: ID de campaña, Referencia, Título.",
    unsupportedField: "Una o más columnas están asignadas a un campo que esta importación no usa.",
    unsupportedKind: "Elige un tipo de importación admitido y asigna sus columnas.",
  },
};

const STORED = /member id|member email|chapter id|Map either|required grievance fields|unsupported fields|mapped only once/;

async function openImports(lang) {
  const t = (key, vars) => translate(lang, key, vars);
  const actor = {
    userId: "11111111-1111-4111-8111-111111111111",
    selectedOrganizationId: "22222222-2222-4222-8222-222222222222",
    membershipStatus: "active", selectedHat: "admin", organizationRoles: ["admin"], mfaSatisfied: true,
  };
  const client = { rpc: vi.fn(async () => ({ data: {
    state: "ready", organizationId: actor.selectedOrganizationId,
    directory: { items: [], nextCursor: null }, campaigns: [], imports: [], deliveryConfigured: false,
  }, error: null })) };
  const view = render(<LanguageProvider lang={lang}><MemberOperations actor={actor} client={client} /></LanguageProvider>);
  await screen.findByRole("heading", { name: t("memberOperations.directory.title") });
  fireEvent.click(screen.getByRole("button", { name: t("memberOperations.tab.imports") }));
  const upload = async (source) => {
    const file = new File([source], "import.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: vi.fn().mockResolvedValue(source) });
    fireEvent.change(view.container.querySelector('input[type="file"]'), { target: { files: [file] } });
    await screen.findByRole("heading", { name: t("memberOperations.imports.mapColumns") });
  };
  return { t, view, upload, feedback: () => view.container.querySelector("#member-operations-import-feedback") };
}

describe.each(["en", "es"])("Imports column-mapping messages (%s)", (lang) => {
  const copy = COPY[lang];

  it("names the identity fields when no column finds existing members", async () => {
    const { upload, feedback } = await openImports(lang);
    await upload("department\nFinance");
    expect(feedback()).toHaveTextContent(copy.identity);
    expect(feedback()).not.toHaveTextContent(STORED);
  });

  it("says a field may take one column when two columns share it", async () => {
    const { upload, feedback } = await openImports(lang);
    await upload("email,backup\nmember@example.test,member@example.test");
    fireEvent.change(screen.getByRole("combobox", { name: "backup" }), { target: { value: "email" } });
    expect(feedback()).toHaveTextContent(copy.duplicate);
    expect(feedback()).not.toHaveTextContent(STORED);
  });

  it("names the missing grievance fields", async () => {
    const { t, upload, feedback } = await openImports(lang);
    fireEvent.change(screen.getByRole("combobox", { name: t("memberOperations.imports.type") }), { target: { value: "grievance" } });
    await upload("member_email\nmember@example.test");
    expect(feedback()).toHaveTextContent(copy.grievance);
    expect(feedback()).not.toHaveTextContent(STORED);
  });

  // The page offers only the two supported types, each column only that type's
  // fields, and a type change clears the mapping, so these two reasons cannot
  // be reached from the page; the validator states them in the same words.
  it.each([
    ["unsupportedField", "grievance", { who: "member_email", chapter: "chapter_id", ref: "reference", title: "title", secret: "role" }],
    ["unsupportedKind", "payroll", { source: "email" }],
  ])("states %s in the reader's language", (name, kind, mapping) => {
    const t = (key, vars) => translate(lang, key, vars);
    expect(validateMemberOperationsMapping(kind, mapping).describe(t)).toBe(copy[name]);
  });
});
