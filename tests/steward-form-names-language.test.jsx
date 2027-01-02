// BUG-UG-SPANISH-DEMO-SHOWS-ENGLISH-LOADED-CONTENT-20261202 (#11607):
// the steward Forms review named every form in English for a Spanish reader
// ("Information request to management" under "Revisión de formularios"),
// because loadStewardDesk read the form registry with the English name only.
// The registry rows the desk loads now carry both names, and the review list
// and dialog name each form in the language on screen.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadStewardDesk } from "../src/lib/memberApi.js";
import { StewardView } from "../src/views/StewardView.jsx";

const registryRow = {
  key: "information_request",
  version: 3,
  label_en: "Information request to management",
  label_es: "Solicitud de información a la gerencia",
  field_schema: { steps: [{ title: { en: "Records needed", es: "Registros necesarios" }, fields: [] }] },
};

function recordingChain(result, log) {
  const proxy = new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === "then") return (...args) => Promise.resolve(result).then(...args);
      return (...args) => {
        log.push([prop, args]);
        return proxy;
      };
    },
  });
  return proxy;
}

function deskClient({ tables = {}, logs = {} } = {}) {
  return {
    auth: { getSession: async () => ({ data: { session: { user: { id: "steward-1" } } } }) },
    from: (table) => {
      logs[table] = logs[table] || [];
      return recordingChain(tables[table] ?? { data: [], error: null }, logs[table]);
    },
    rpc: () => Promise.resolve({ data: [], error: null }),
  };
}

const form = {
  id: "form-inbox-9", userId: "member-9", memberInitials: "RD", memberName: "Robert Duffy",
  templateKey: "information_request", templateVersion: 3, status: "in_review",
  submittedAt: "2026-10-29T14:57:00Z", answers: {},
};

function api(formTemplateVersions) {
  const desk = {
    queue: [], threads: [], broadcasts: [], kpis: {},
    formsInbox: [form], formTemplateVersions,
  };
  return {
    loadDesk: vi.fn().mockResolvedValue(desk),
    startFormReview: vi.fn().mockResolvedValue({}),
    formFilingStatus: vi.fn().mockResolvedValue({ filerSigned: true, attachments: [] }),
  };
}

describe("steward Forms review names forms in the language on screen (#11607)", () => {
  it("reads both form names from the registry", async () => {
    const logs = {};
    const desk = await loadStewardDesk(deskClient({ tables: { form_template_registry: { data: [registryRow], error: null } }, logs }));
    const select = logs.form_template_registry.find(([method]) => method === "select");
    expect(select[1][0].split(",")).toEqual(expect.arrayContaining(["label_en", "label_es"]));
    expect(desk.formTemplateVersions[0]).toMatchObject({ label_en: registryRow.label_en, label_es: registryRow.label_es });
  });

  it.each([
    ["es", "Solicitud de información a la gerencia", "Information request to management"],
    ["en", "Information request to management", "Solicitud de información a la gerencia"],
  ])("names the form in the review list and dialog (%s)", async (lang, shown, hidden) => {
    render(
      <LanguageProvider lang={lang}>
        <StewardView data={{ member: { initials: "SO" } }} api={api([registryRow])} onNotice={vi.fn()} />
      </LanguageProvider>,
    );
    const row = await screen.findByRole("button", { name: /Robert Duffy/ });
    expect(row).toHaveTextContent(`Robert Duffy · ${shown}`);
    expect(row).not.toHaveTextContent(hidden);
    fireEvent.click(row);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByText(`Robert Duffy — ${shown}`).length).toBeGreaterThan(0);
    expect(dialog).not.toHaveTextContent(hidden);
  });

  it("keeps an English-only registry name as written in Spanish", async () => {
    const { label_es: _spanish, ...englishOnly } = registryRow;
    render(
      <LanguageProvider lang="es">
        <StewardView data={{ member: { initials: "SO" } }} api={api([englishOnly])} onNotice={vi.fn()} />
      </LanguageProvider>,
    );
    const row = await screen.findByRole("button", { name: /Robert Duffy/ });
    expect(row).toHaveTextContent("Robert Duffy · Information request to management");
  });
});
