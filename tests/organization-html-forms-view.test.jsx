// REQ-UG-ORG-RESOURCE-HTML-FORMS-20261030: the viewer's frame
// handshake and toolbar, the member list and the administrator import.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { EvidenceUploadPracticeContext } from "../src/lib/evidenceUploadPractice.js";
import { t } from "../src/lib/i18n.js";
import { OrganizationFormViewer } from "../src/components/OrganizationFormViewer.jsx";
import { OrganizationHtmlForms } from "../src/components/OrganizationHtmlForms.jsx";
import { AdminOrganizationHtmlForms } from "../src/components/AdminOrganizationHtmlForms.jsx";
import { createOrganizationFormDocumentsApi } from "../src/lib/organizationFormDocumentsApi.js";
import { prepareBlankOrganizationForm } from "../src/lib/organizationHtmlForms.js";
import { FILLED_SAMPLE_FORM } from "./fixtures/organization-html-form.js";
import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";
import { expectRefusedEveryWay } from "./helpers/blockedPress.js";
import { demoDocumentPracticeCases } from "./helpers/demoDocumentPractice.js";

const BLANK = prepareBlankOrganizationForm(FILLED_SAMPLE_FORM).html;
const SAVED = BLANK.replace('<html lang="en">', '<html lang="en" data-ug-form-instance="completed">');
const withLang = (node, lang = "en") => <LanguageProvider lang={lang}>{node}</LanguageProvider>;

it.each(demoDocumentPracticeCases)("practices adding an organization HTML form in %s", async (lang, notice) => {
  const client = { rpc: vi.fn(async () => ({ data: [], error: null })) };
  const api = createOrganizationFormDocumentsApi(client);
  const { container } = render(withLang(<EvidenceUploadPracticeContext.Provider value="visitor:admin">
    <AdminOrganizationHtmlForms api={api} />
  </EvidenceUploadPracticeContext.Provider>, lang));
  const file = new File([FILLED_SAMPLE_FORM], "example.html", { type: "text/html" });
  const picker = container.querySelector('input[type="file"]');
  fireEvent.change(picker, { target: { files: [file] } });
  const submit = await screen.findByRole("button", { name: t(lang, "orgForms.admin.accept") });
  fireEvent.click(screen.getByRole("button", { name: t(lang, "orgForms.admin.preview") }));
  expect(container.querySelector("iframe")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox"));
  submit.focus();
  fireEvent.click(submit);
  expect(await screen.findByText(notice)).toHaveAttribute("role", "status");
  expect(submit).not.toBeInTheDocument();
  expect(container.querySelector("iframe")).not.toBeInTheDocument();
  expect(picker).toHaveFocus();
  expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(["list_organization_form_documents"]);
});

it("dismisses the prepared HTML review after a practice-only refusal", async () => {
  const client = { rpc: vi.fn(async (name) => name === "accept_organization_form_document"
    ? { data: null, error: { code: "42501", hint: "shared-demo-practice-only" } }
    : { data: [], error: null }) };
  const { container } = render(withLang(<AdminOrganizationHtmlForms api={createOrganizationFormDocumentsApi(client)} />));
  const picker = container.querySelector('input[type="file"]');
  const file = new File([FILLED_SAMPLE_FORM], "example.html", { type: "text/html" });
  fireEvent.change(picker, { target: { files: [file] } });
  const submit = await screen.findByRole("button", { name: t("en", "orgForms.admin.accept") });
  fireEvent.click(screen.getByRole("checkbox"));
  submit.focus();
  fireEvent.click(submit);
  expect(await screen.findByText(t("en", "evidenceUpload.stage.practiced"))).toHaveAttribute("role", "status");
  expect(submit).not.toBeInTheDocument();
  expect(picker).toHaveFocus();
  expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(["list_organization_form_documents", "accept_organization_form_document"]);
});

function frameOf(container) {
  const frame = container.querySelector("iframe");
  const posted = [];
  frame.contentWindow.postMessage = vi.fn((message) => posted.push(message));
  const send = (data, source = frame.contentWindow) => act(() => {
    window.dispatchEvent(new MessageEvent("message", { data, source }));
  });
  return { frame, posted, send };
}

describe("OrganizationFormViewer", () => {
  it("loads the form into an opaque-origin frame and keeps the toolbar off until it is ready", () => {
    const { container } = render(withLang(<OrganizationFormViewer html={BLANK} title="Example form" onClose={() => {}} />));
    const { frame, posted, send } = frameOf(container);
    expect(frame.getAttribute("src")).toBe("/org-form-frame.html");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-downloads allow-forms allow-modals");
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame.getAttribute("title")).toBe("Example form form");
    expect(screen.getByRole("button", { name: "Save HTML" }).disabled).toBe(true);
    send({ type: "ug-org-form:frame-ready" }, window);
    expect(posted).toEqual([]);
    send({ type: "ug-org-form:frame-ready" });
    expect(posted[0].type).toBe("ug-org-form:load");
    expect(posted[0].html).toContain('data-ug-form-frame="embedded"');
    expect(posted[0].html).toContain('id="ug-org-form-kit"');
    expect(posted[0].html).not.toContain('"catalogForm"');
    send({ type: "ug-org-form:ready" });
    expect(screen.getByRole("button", { name: "Save HTML" }).disabled).toBe(false);
  });

  it("names the box whose answer does not fit in its own line, whatever else is said, until it fits", () => {
    const { container } = render(withLang(<OrganizationFormViewer html={BLANK} title="Example form" onClose={() => {}} />));
    const { posted, send } = frameOf(container);
    const status = container.querySelector(".ohf-status");
    const line = container.querySelector(".ohf-cut");
    send({ type: "ug-org-form:frame-ready" });
    expect(posted[0].html).toContain("Only part shows here. The whole answer prints on an added page.");
    // The count is filled in by the form itself.
    expect(posted[0].html).toContain("and {n} more");
    send({ type: "ug-org-form:ready" });
    send({ type: "ug-org-form:answers-cut", labels: ["12. Issue(s), line 1"] }, window);
    expect(line.textContent).toBe("");
    send({ type: "ug-org-form:answers-cut", labels: ["12. Issue(s), line 1", ""] });
    expect(line).toHaveAttribute("aria-live", "polite");
    expect(line.textContent).toBe("Prints whole with an added page: 12. Issue(s), line 1");
    send({ type: "ug-org-form:answers-cut", labels: ["12. Issue(s), line 1", 7, "Remedy"] });
    expect(line.textContent).toBe("Prints whole with an added page: 12. Issue(s), line 1 and 2 more");
    for (const name of ["Save HTML", "Email HTML", "Print"]) expect(screen.getByRole("button", { name })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Print" }));
    expect(status.textContent).toBe("Opening print with the form's own layout.");
    expect(line.textContent).toContain("12. Issue(s), line 1 and 2 more");
    send({ type: "ug-org-form:answers-cut", labels: ["Remedy"], lined: ["Describe grievance fully", "Comments"] });
    expect(line.textContent).toBe("Prints whole with an added page: Remedy. Prints whole on the empty lines under it: Describe grievance fully and 1 more");
    send({ type: "ug-org-form:answers-cut", labels: [] });
    expect(line.textContent).toBe("");
  });

  it("saves, emails and prints the worker's own snapshot", async () => {
    const download = vi.fn(() => ({ name: "Example-form.html" }));
    const share = vi.fn(async () => ({ outcome: "downloaded_with_draft", name: "Example-form.html" }));
    const onClose = vi.fn();
    const { container } = render(withLang(<OrganizationFormViewer html={BLANK} title="Example form" onClose={onClose} download={download} share={share} />));
    const { posted, send } = frameOf(container);
    send({ type: "ug-org-form:ready" });

    fireEvent.click(screen.getByRole("button", { name: "Save HTML" }));
    const saveRequest = posted.find((message) => message.type === "ug-org-form:snapshot");
    send({ type: "ug-org-form:snapshot-result", requestId: "unknown", html: "<x>" });
    send({ type: "ug-org-form:snapshot-result", requestId: saveRequest.requestId, html: SAVED });
    await waitFor(() => expect(download).toHaveBeenCalledWith(SAVED, "Example form"));
    expect(screen.getByRole("status").textContent).toMatch(/^Saved Example-form\.html/);

    fireEvent.click(screen.getByRole("button", { name: "Email HTML" }));
    const emailRequest = posted.filter((message) => message.type === "ug-org-form:snapshot")[1];
    send({ type: "ug-org-form:snapshot-result", requestId: emailRequest.requestId, html: SAVED });
    await waitFor(() => expect(share).toHaveBeenCalledWith(SAVED, "Example form", { draftBody: "Attach the downloaded file before sending:" }));
    expect(screen.getByRole("status").textContent).toMatch(/Attach the file to the email yourself before sending; nothing was attached or sent/);

    fireEvent.click(screen.getByRole("button", { name: "Print" }));
    expect(posted.at(-1)).toEqual({ type: "ug-org-form:print" });
    fireEvent.click(screen.getByRole("button", { name: "Close form" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("points to Print or the saved file when the form's own page-capture PDF cannot run in the frame", () => {
    const { container } = render(withLang(<OrganizationFormViewer html={BLANK} title="Example form" onClose={() => {}} />));
    const { send } = frameOf(container);
    send({ type: "ug-org-form:ready" });
    send({ type: "ug-org-form:pdf-unavailable" });
    expect(screen.getByRole("status").textContent).toBe("The form's own PDF button works in the saved file. Choose Save HTML, open that file, and use its PDF button there. Or choose Print and then Save as PDF.");
  });

  it("says so when the frame cannot produce a snapshot", async () => {
    const download = vi.fn();
    const { container } = render(withLang(<OrganizationFormViewer html={BLANK} title="Example form" onClose={() => {}} download={download} />));
    const { posted, send } = frameOf(container);
    send({ type: "ug-org-form:ready" });
    fireEvent.click(screen.getByRole("button", { name: "Save HTML" }));
    send({ type: "ug-org-form:snapshot-result", requestId: posted[0].requestId, error: "snapshot_failed" });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("The form couldn't be saved. Nothing was lost; try again."));
    expect(download).not.toHaveBeenCalled();
  });

  // #9890 (W3b-16 of #9459): a frame that never reported ready left
  // "Loading the form…" and greyed buttons on screen forever.
  it("says the form could not load after 15 seconds and offers Try again with a fresh frame", async () => {
    vi.useFakeTimers();
    try {
      const { container } = render(withLang(<OrganizationFormViewer html={BLANK} title="Example form" onClose={() => {}} />));
      const first = container.querySelector("iframe");
      expect(screen.getByRole("status").textContent).toBe("Loading the form…");
      await act(async () => { vi.advanceTimersByTime(14_999); });
      expect(screen.queryByRole("alert")).toBeNull();
      await act(async () => { vi.advanceTimersByTime(2); });
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("This form could not load.");
      expect(screen.getByRole("status").textContent).toBe("");
      for (const name of ["Save HTML", "Email HTML", "Print"]) expect(screen.getByRole("button", { name }).disabled).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("status").textContent).toBe("Loading the form…");
      expect(container.querySelector("iframe")).not.toBe(first);
      const { posted, send } = frameOf(container);
      send({ type: "ug-org-form:frame-ready" });
      expect(posted[0].type).toBe("ug-org-form:load");
      send({ type: "ug-org-form:ready" });
      await act(async () => { vi.advanceTimersByTime(20_000); });
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("button", { name: "Save HTML" }).disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  // #9890: the kit can take typing before it posts ready, and Try again
  // replaces the frame; until ready the frame takes no input or focus.
  it("keeps the frame inert until the form reports ready", () => {
    const { container } = render(withLang(<OrganizationFormViewer html={BLANK} title="Example form" onClose={() => {}} />));
    const { frame, send } = frameOf(container);
    expect(frame.hasAttribute("inert")).toBe(true);
    send({ type: "ug-org-form:frame-ready" });
    expect(frame.hasAttribute("inert")).toBe(true);
    send({ type: "ug-org-form:ready" });
    expect(frame.hasAttribute("inert")).toBe(false);
  });

  it("says the form could not load in Spanish", async () => {
    vi.useFakeTimers();
    try {
      render(withLang(<OrganizationFormViewer html={BLANK} title="Ejemplo" onClose={() => {}} />, "es"));
      await act(async () => { vi.advanceTimersByTime(15_001); });
      expect(screen.getByRole("alert")).toHaveTextContent("No se pudo cargar este formulario.");
      expect(screen.getByRole("button", { name: "Intentar de nuevo" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("times out a snapshot the frame never answers", async () => {
    vi.useFakeTimers();
    try {
      const { container } = render(withLang(<OrganizationFormViewer html={BLANK} title="Example form" onClose={() => {}} />));
      const { send } = frameOf(container);
      send({ type: "ug-org-form:ready" });
      fireEvent.click(screen.getByRole("button", { name: "Save HTML" }));
      await act(async () => { vi.advanceTimersByTime(15_001); });
      expect(screen.getByRole("status").textContent).toBe("The form couldn't be saved. Nothing was lost; try again.");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("OrganizationHtmlForms (worker)", () => {
  const published = () => ({
    listOrganizationFormDocuments: vi.fn(async () => [{ id: "doc-1", title: "Example form", version: 1 }]),
    getOrganizationFormDocument: vi.fn(async () => ({ id: "doc-1", title: "Example form", html: BLANK })),
  });

  it("shows only text when the saved template has changed and leaves the picker available", async () => {
    const api = published();
    const autofillApi = { load: vi.fn() };
    const { container } = render(withLang(<OrganizationHtmlForms api={api} autofillApi={autofillApi} />));
    await screen.findByText("Version 1");
    const picker = container.querySelector("input[type=file]");
    const hash = "a".repeat(64);
    api.listOrganizationFormDocuments.mockResolvedValue([{ id: "doc-1", title: "Example form", version: 1, documentSha256: hash }]);
    const changed = SAVED.replace("<html", `<html data-ug-template-sha256="${hash}"`).replace("official layout", "old layout").replace('id="name" value=""', 'id="name" value="Sam Sample"');
    fireEvent.change(picker, { target: { files: [new File([changed], "saved.html")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("This file does not match a form your organization publishes, so it opens read-only");
    expect(screen.getByText(/Sam Sample/)).toBeVisible();
    expect(container.querySelector("iframe, #official, #name")).toBeNull();
    expect(autofillApi.load).not.toHaveBeenCalled();
    expect(picker).toBeEnabled();
    fireEvent.change(picker, { target: { files: [new File([SAVED], "saved.html")] } });
    await screen.findByText(/You're continuing a saved form/);
    expect(screen.queryByText(/Sam Sample/)).toBeNull();
  });

  it("rechecks publication and opens retired forms as text in Spanish", async () => {
    const api = published();
    const { container } = render(withLang(<OrganizationHtmlForms api={api} />, "es"));
    await screen.findByText("Example form");
    api.listOrganizationFormDocuments.mockResolvedValue([]);
    fireEvent.change(container.querySelector("input[type=file]"), { target: { files: [new File([SAVED], "saved.html")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/solo lectura/);
    expect(container.querySelector("iframe")).toBeNull();
    expect(api.getOrganizationFormDocument).not.toHaveBeenCalled();
  });

  it("keeps answers readable when publication cannot be checked", async () => {
    const api = published();
    api.getOrganizationFormDocument.mockRejectedValue(new Error("unavailable"));
    const { container } = render(withLang(<OrganizationHtmlForms api={api} />));
    await screen.findByText("Version 1");
    const saved = SAVED.replace("</textarea>", "Saved statement</textarea>");
    fireEvent.change(container.querySelector("input[type=file]"), { target: { files: [new File([saved], "saved.html")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/opens read-only.*retry/);
    expect(screen.getByText(/Saved statement/)).toBeVisible();
    expect(container.querySelector("iframe")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close form" }));
    expect(screen.queryByText(/Saved statement/)).toBeNull();
  });

  it("lists the organization's forms and opens one blank", async () => {
    const api = {
      listOrganizationFormDocuments: vi.fn(async () => [{ id: "doc-1", title: "Example form", version: 2 }]),
      getOrganizationFormDocument: vi.fn(async () => ({ id: "doc-1", title: "Example form", html: BLANK })),
    };
    const { container } = render(withLang(<OrganizationHtmlForms api={api} />));
    expect(await screen.findByText("Version 2")).toBeTruthy();
    expect(screen.getByText(/Filled-in forms stay on your device/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open a blank Example form" }));
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    expect(api.getOrganizationFormDocument).toHaveBeenCalledWith("doc-1");
    expect(screen.getByText(/This form starts blank/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close form" }));
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("shows the empty and unavailable states honestly", async () => {
    const empty = { listOrganizationFormDocuments: vi.fn(async () => []), getOrganizationFormDocument: vi.fn() };
    const { unmount } = render(withLang(<OrganizationHtmlForms api={empty} />));
    expect(await screen.findByText("Your organization hasn't added any forms yet.")).toBeTruthy();
    unmount();
    const failing = { listOrganizationFormDocuments: vi.fn().mockRejectedValueOnce(new Error("missing")).mockResolvedValueOnce([]), getOrganizationFormDocument: vi.fn() };
    render(withLang(<OrganizationHtmlForms api={failing} />));
    expect(await screen.findByText("Your organization's forms can't be loaded right now.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Your organization hasn't added any forms yet.")).toBeTruthy();
  });

  it("reports a form that fails to open", async () => {
    const api = {
      listOrganizationFormDocuments: vi.fn(async () => [{ id: "doc-1", title: "Example form", version: 1 }]),
      getOrganizationFormDocument: vi.fn(async () => { throw new Error("gone"); }),
    };
    render(withLang(<OrganizationHtmlForms api={api} />));
    fireEvent.click(await screen.findByRole("button", { name: "Open a blank Example form" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "That form couldn't be opened. Try again.");
  });

  it("continues a saved form from the worker's device and refuses other files", async () => {
    const api = published();
    const { container } = render(withLang(<OrganizationHtmlForms api={api} />));
    await screen.findByText("Version 1");
    const input = container.querySelector("input[type=file]");
    fireEvent.change(input, { target: { files: [new File([FILLED_SAMPLE_FORM], "blank.html", { type: "text/html" })] } });
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "That file isn't a form saved from Union Ground. Open your organization's form from the list instead.");
    fireEvent.change(input, { target: { files: [new File([SAVED], "saved.html", { type: "text/html" })] } });
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    expect(screen.getByText(/You're continuing a saved form/)).toBeTruthy();
    expect(api.getOrganizationFormDocument).toHaveBeenCalledWith("doc-1");
  });

  it("refuses an oversized saved file before reading it", async () => {
    const api = { listOrganizationFormDocuments: vi.fn(async () => []), getOrganizationFormDocument: vi.fn() };
    const { container } = render(withLang(<OrganizationHtmlForms api={api} />));
    await screen.findByText("Your organization hasn't added any forms yet.");
    const big = new File(["x"], "big.html", { type: "text/html" });
    Object.defineProperty(big, "size", { value: 17 * 1024 * 1024 });
    fireEvent.change(container.querySelector("input[type=file]"), { target: { files: [big] } });
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "That saved form is larger than 16 MB.");
  });

  // PR 6599 review r4428121073: a saved file is the template plus the kit,
  // answers and signatures, so it may exceed the 4 MiB template limit.
  it("continues a saved form larger than the template limit", async () => {
    const api = published();
    const { container } = render(withLang(<OrganizationHtmlForms api={api} />));
    await screen.findByText("Version 1");
    const large = SAVED.replace("</textarea>", `${"x".repeat(4 * 1024 * 1024 + 1024)}</textarea>`);
    fireEvent.change(container.querySelector("input[type=file]"), { target: { files: [new File([large], "large.html", { type: "text/html" })] } });
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("AdminOrganizationHtmlForms", () => {
  function adminApi(overrides = {}) {
    return {
      listOrganizationFormDocuments: vi.fn(async () => []),
      acceptOrganizationFormDocument: vi.fn(async () => ({ id: "doc-9", version: 1 })),
      retireOrganizationFormDocument: vi.fn(async () => ({ active: false })),
      ...overrides,
    };
  }

  it("offers no import in the demo", () => {
    const { container } = render(withLang(<AdminOrganizationHtmlForms api={adminApi()} demo />));
    expect(screen.getByText("Organization HTML forms are added in a live organization.")).toBeTruthy();
    expect(container.querySelector("input[type=file]")).toBeNull();
  });

  it.each([
    ["en", "Choose an HTML form", "Add for workers", "HTML file, up to 4 MB.", "Confirm the statement before adding the form."],
    ["es", "Elegir un formulario HTML", "Agregar para los trabajadores", "Archivo HTML de hasta 4 MB.", "Confirma la declaración antes de agregar el formulario."],
  ])("explains the upload limit and missing attestation in %s", async (lang, chooseLabel, addLabel, sizeHint, reason) => {
    const api = adminApi();
    render(withLang(<AdminOrganizationHtmlForms api={api} />, lang));
    const file = screen.getByLabelText(chooseLabel);
    expect(file).toHaveAccessibleDescription(sizeHint);
    expect(screen.getByText(sizeHint)).toBeVisible();
    fireEvent.change(file, { target: { files: [new File([FILLED_SAMPLE_FORM], "step-one.html", { type: "text/html" })] } });
    const button = await screen.findByRole("button", { name: addLabel });
    const attestation = screen.getByRole("checkbox");
    expect(attestation).not.toHaveAttribute("aria-invalid");
    expect(button).toHaveAccessibleDescription(reason);
    expect(button.nextElementSibling).toBeVisible();
    expectRefusedEveryWay(button, reason, () => api.acceptOrganizationFormDocument.mock.calls.length > 0);
    expect(attestation).toHaveAttribute("aria-invalid", "true");
    const previous = button.nextElementSibling;
    fireEvent.submit(button.form);
    expect(button.nextElementSibling).not.toBe(previous);
    expect(button.nextElementSibling).toHaveAttribute("role", "alert");
    expect(api.acceptOrganizationFormDocument).not.toHaveBeenCalled();
    fireEvent.click(attestation);
    expect(attestation).not.toHaveAttribute("aria-invalid");
    fireEvent.click(button);
    await waitFor(() => expect(api.acceptOrganizationFormDocument).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ attested: true, html: BLANK })));
  });

  it("blanks the chosen file, shows what was removed and imports it only after attestation", async () => {
    const api = adminApi();
    const { container } = render(withLang(<AdminOrganizationHtmlForms api={api} />));
    await screen.findByText("No HTML forms yet. Workers see only the forms you add here.");
    fireEvent.change(container.querySelector("input[type=file]"), { target: { files: [new File([FILLED_SAMPLE_FORM], "step-one.html", { type: "text/html" })] } });
    expect(await screen.findByText(/Removed filled-in values from 8 fields/)).toBeTruthy();
    expect(screen.getByText(/name, unit, phone, agree, step, statement, dept, mirror/)).toBeTruthy();
    expect(screen.queryByText(/Pat Example/)).toBeNull();
    expect(screen.getByDisplayValue("Example Step One Grievance")).toBeTruthy();
    const add = screen.getByRole("button", { name: "Add for workers" });
    expect(add).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Try the blank form" }));
    expect(container.querySelector("iframe")).not.toBeNull();
    fireEvent.change(screen.getByLabelText(/^Matching form key/), { target: { value: "Bad Key" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.submit(add.closest("form"));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Use lowercase letters, numbers and underscores for the form key.");
    fireEvent.change(screen.getByLabelText(/^Matching form key/), { target: { value: "grievance" } });
    api.listOrganizationFormDocuments.mockResolvedValueOnce([{ id: "doc-9", title: "Example Step One Grievance", version: 1, formKey: "grievance", clearedFieldCount: 8 }]);
    fireEvent.click(add);
    await waitFor(() => expect(api.acceptOrganizationFormDocument).toHaveBeenCalledOnce());
    const fields = api.acceptOrganizationFormDocument.mock.calls[0][0];
    expect(fields).toMatchObject({ title: "Example Step One Grievance", formKey: "grievance", clearedFieldCount: 8, attested: true });
    expect(fields.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(fields.html).toBe(BLANK);
    expect(await screen.findByText("Added Example Step One Grievance (version 1). Workers can open it now.")).toBeTruthy();
    expect(await screen.findByText("Version 1 · 8 values removed on import")).toBeTruthy();
    // UX-UG-DEVELOPER-AND-MACHINE-TEXT-SHOWN-TO-PEOPLE-20261122: the key sits behind a details control.
    const card = screen.getByRole("heading", { name: "Example Step One Grievance" }).closest(".ftm-card");
    expect(card.querySelector(".ftm-card__key").tagName).toBe("DETAILS");
    const key = screen.getByText("Matching form key: grievance");
    expect(key).not.toBeVisible();
    const control = screen.getByText("Technical details");
    expect(control).toHaveAttribute("aria-label", "Technical details for Example Step One Grievance");
    fireEvent.click(control);
    expect(key).toBeVisible();
  });

  it("refuses a completed form and reports a failed import", async () => {
    const api = adminApi({ acceptOrganizationFormDocument: vi.fn(async () => { throw new Error("denied"); }) });
    const { container } = render(withLang(<AdminOrganizationHtmlForms api={api} />));
    await screen.findByText("No HTML forms yet. Workers see only the forms you add here.");
    const input = container.querySelector("input[type=file]");
    fireEvent.change(input, { target: { files: [new File([SAVED], "filled.html", { type: "text/html" })] } });
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "That file is a filled-in form. Import your organization's blank form instead.");
    fireEvent.change(input, { target: { files: [new File([BLANK], "blank.html", { type: "text/html" })] } });
    expect(await screen.findByText("No filled-in values were found. The form is already blank.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Form title workers see"), { target: { value: " " } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.submit(screen.getByRole("button", { name: "Add for workers" }).closest("form"));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Give the form a title.");
    fireEvent.change(screen.getByLabelText("Form title workers see"), { target: { value: "Blank" } });
    fireEvent.click(screen.getByRole("button", { name: "Add for workers" }));
    expect(await screen.findByText(/The form couldn't be added/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Add for workers" })).toBeNull();
  });

  it("stops offering a form after confirmation", async () => {
    const api = adminApi({
      listOrganizationFormDocuments: vi.fn()
        .mockResolvedValueOnce([{ id: "doc-1", title: "Example form", version: 3, clearedFieldCount: 0 }])
        .mockResolvedValueOnce([]),
    });
    render(withLang(<AdminOrganizationHtmlForms api={api} />));
    fireEvent.click(await screen.findByRole("button", { name: "Stop offering Example form" }));
    expect(screen.getByText(/Workers will no longer see Example form/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Stop offering" }).at(-1));
    await waitFor(() => expect(api.retireOrganizationFormDocument).toHaveBeenCalledWith("doc-1"));
    expect(await screen.findByText("Example form is no longer offered. It's in Archived forms if you need it back.")).toBeTruthy();
  });

  const ARCHIVED = { id: "doc-1", title: "Example form", version: 2, clearedFieldCount: 0, archivedAt: "2026-12-06T09:00:00Z", titleInUse: false };

  it("lists archived forms and restores the same version", async () => {
    const api = adminApi({
      listArchivedOrganizationFormDocuments: vi.fn()
        .mockResolvedValueOnce({ items: [ARCHIVED], nextCursor: null })
        .mockResolvedValueOnce({ items: [], nextCursor: null }),
      restoreOrganizationFormDocument: vi.fn(async () => ({ id: "doc-1", version: 2, active: true })),
    });
    render(withLang(<AdminOrganizationHtmlForms api={api} />));
    const toggle = await screen.findByRole("button", { name: "Show archived forms" });
    fireEvent.click(toggle);
    expect(await screen.findByRole("heading", { name: "Example form" })).toBeTruthy();
    expect(screen.getByText(/Version 2 · archived/u)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hide archived forms" }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Restore Example form, version 2" }));
    await waitFor(() => expect(api.restoreOrganizationFormDocument).toHaveBeenCalledWith("doc-1"));
    expect(await screen.findByText("Example form (version 2) is offered again.")).toBeTruthy();
    expect(await screen.findByText("No archived forms.")).toBeTruthy();
    expect(api.listOrganizationFormDocuments).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["23505", "Example form wasn't restored: another form with that name is offered now. Stop offering it first."],
    ["42501", "Example form wasn't restored: only your organization's Admins, signed in with two-step verification, can restore forms."],
    ["XX000", "Example form couldn't be restored right now. Try again."],
  ])("says why a restore was refused (%s)", async (code, message) => {
    const api = adminApi({
      listArchivedOrganizationFormDocuments: vi.fn(async () => ({ items: [ARCHIVED], nextCursor: null })),
      restoreOrganizationFormDocument: vi.fn(async () => { throw Object.assign(new Error("refused"), { code }); }),
    });
    render(withLang(<AdminOrganizationHtmlForms api={api} />));
    fireEvent.click(await screen.findByRole("button", { name: "Show archived forms" }));
    fireEvent.click(await screen.findByRole("button", { name: "Restore Example form, version 2" }));
    expect((await screen.findByRole("alert")).textContent).toBe(message);
  });

  // #12599.
  it("reloads the archive after a title-in-use refusal so the item shows why", async () => {
    const api = adminApi({
      listArchivedOrganizationFormDocuments: vi.fn()
        .mockResolvedValueOnce({ items: [ARCHIVED], nextCursor: null })
        .mockResolvedValueOnce({ items: [{ ...ARCHIVED, titleInUse: true }], nextCursor: null }),
      restoreOrganizationFormDocument: vi.fn(async () => { throw Object.assign(new Error("in use"), { code: "23505" }); }),
    });
    render(withLang(<AdminOrganizationHtmlForms api={api} />));
    fireEvent.click(await screen.findByRole("button", { name: "Show archived forms" }));
    fireEvent.click(await screen.findByRole("button", { name: "Restore Example form, version 2" }));
    await waitFor(() => expect(api.listArchivedOrganizationFormDocuments).toHaveBeenCalledTimes(2));
    expect((await screen.findAllByText("Another form named Example form is offered now. Stop offering it first to restore this one.")).length).toBeGreaterThan(0);
  });

  it("keeps the archive hidden when it is closed while loading", async () => {
    let answer;
    const api = adminApi({ listArchivedOrganizationFormDocuments: vi.fn(() => new Promise((resolve) => { answer = resolve; })) });
    render(withLang(<AdminOrganizationHtmlForms api={api} />));
    fireEvent.click(await screen.findByRole("button", { name: "Show archived forms" }));
    fireEvent.click(screen.getByRole("button", { name: "Hide archived forms" }));
    await act(async () => { answer({ items: [ARCHIVED], nextCursor: null }); });
    expect(screen.getByRole("button", { name: "Show archived forms" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("heading", { name: "Archived forms" })).toBeNull();
  });

  it("blocks a restore with its reason while another form with that title is offered", async () => {
    const api = adminApi({
      listArchivedOrganizationFormDocuments: vi.fn(async () => ({ items: [{ ...ARCHIVED, titleInUse: true }], nextCursor: null })),
      restoreOrganizationFormDocument: vi.fn(),
    });
    render(withLang(<AdminOrganizationHtmlForms api={api} />));
    fireEvent.click(await screen.findByRole("button", { name: "Show archived forms" }));
    const restore = await screen.findByRole("button", { name: "Restore Example form, version 2" });
    fireEvent.click(restore);
    expect(api.restoreOrganizationFormDocument).not.toHaveBeenCalled();
    expect(screen.getAllByText("Another form named Example form is offered now. Stop offering it first to restore this one.").length).toBeGreaterThan(0);
  });

  it.each([
    ["42501", "Only your organization's Admins, signed in with two-step verification, can see archived forms.", false],
    ["XX000", "Archived forms can't be loaded right now.", true],
  ])("never shows a refused or failed archive list as empty (%s)", async (code, message, retry) => {
    const api = adminApi({ listArchivedOrganizationFormDocuments: vi.fn(async () => { throw Object.assign(new Error("no"), { code }); }) });
    render(withLang(<AdminOrganizationHtmlForms api={api} />));
    fireEvent.click(await screen.findByRole("button", { name: "Show archived forms" }));
    expect((await screen.findByRole("alert")).textContent).toContain(message);
    expect(screen.queryByText("No archived forms.")).toBeNull();
    expect(Boolean(screen.queryByRole("button", { name: "Try again" }))).toBe(retry);
  });

  it("pages the archive with the server's cursor", async () => {
    const cursor = { afterArchivedAt: "2026-12-06T09:00:00Z", afterId: "doc-1" };
    const api = adminApi({
      listArchivedOrganizationFormDocuments: vi.fn()
        .mockResolvedValueOnce({ items: [ARCHIVED], nextCursor: cursor })
        .mockResolvedValueOnce({ items: [{ ...ARCHIVED, id: "doc-2", title: "Older form", version: 1 }], nextCursor: null }),
    });
    render(withLang(<AdminOrganizationHtmlForms api={api} />));
    fireEvent.click(await screen.findByRole("button", { name: "Show archived forms" }));
    fireEvent.click(await screen.findByRole("button", { name: "Show more archived forms" }));
    expect(await screen.findByRole("heading", { name: "Older form" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Example form" })).toBeTruthy();
    expect(api.listArchivedOrganizationFormDocuments).toHaveBeenLastCalledWith(cursor);
    expect(screen.queryByRole("button", { name: "Show more archived forms" })).toBeNull();
  });

  it("shows the archive in Spanish", async () => {
    const api = adminApi({ listArchivedOrganizationFormDocuments: vi.fn(async () => ({ items: [ARCHIVED], nextCursor: null })) });
    render(withLang(<AdminOrganizationHtmlForms api={api} />, "es"));
    fireEvent.click(await screen.findByRole("button", { name: "Mostrar formularios archivados" }));
    expect(await screen.findByRole("heading", { name: "Formularios archivados" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restaurar Example form, versión 2" })).toBeTruthy();
  });

  // Ledger 1140: hiding the archive while a restore runs kept it hidden only
  // until the restore finished, which re-read the list and opened it again.
  it("keeps the archive hidden when it is closed while a restore runs", async () => {
    let finish;
    const api = adminApi({
      listArchivedOrganizationFormDocuments: vi.fn(async () => ({ items: [ARCHIVED], nextCursor: null })),
      restoreOrganizationFormDocument: vi.fn(() => new Promise((resolve) => { finish = resolve; })),
    });
    render(withLang(<AdminOrganizationHtmlForms api={api} />));
    fireEvent.click(await screen.findByRole("button", { name: "Show archived forms" }));
    fireEvent.click(await screen.findByRole("button", { name: "Restore Example form, version 2" }));
    await waitFor(() => expect(api.restoreOrganizationFormDocument).toHaveBeenCalledWith("doc-1"));
    fireEvent.click(screen.getByRole("button", { name: "Hide archived forms" }));
    await act(async () => { finish({ id: "doc-1", version: 2, active: true }); });
    expect(await screen.findByText("Example form (version 2) is offered again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show archived forms" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("heading", { name: "Example form" })).toBeNull();
    expect(api.listArchivedOrganizationFormDocuments).toHaveBeenCalledTimes(1);
  });


  it("shows Spanish copy", async () => {
    render(withLang(<AdminOrganizationHtmlForms api={adminApi()} />, "es"));
    expect(await screen.findByText("Formularios HTML de tu organización")).toBeTruthy();
  });
});

describe("createOrganizationFormDocumentsApi", () => {
  it("calls only the role-gated functions and surfaces their errors", async () => {
    expect(createOrganizationFormDocumentsApi(null)).toBeNull();
    const rpc = vi.fn(async (name) => (name === "retire_organization_form_document" ? { data: null, error: { message: "nope", code: "42501" } } : { data: [name], error: null }));
    const api = createOrganizationFormDocumentsApi({ rpc });
    expect(await api.listOrganizationFormDocuments()).toEqual(["list_organization_form_documents"]);
    await api.getOrganizationFormDocument("doc-1");
    await api.acceptOrganizationFormDocument({ title: "T", html: "<input>", attested: true });
    await expect(api.retireOrganizationFormDocument("doc-1")).rejects.toMatchObject({ code: "42501" });
    expect(rpc.mock.calls.map((call) => call[0])).toEqual([
      "list_organization_form_documents", "get_organization_form_document",
      "accept_organization_form_document", "retire_organization_form_document",
    ]);
    expect(rpc.mock.calls[2][1]).toEqual({ p_title: "T", p_form_key: null, p_document_html: "<input>", p_source_sha256: null, p_cleared_field_count: 0, p_attested: true });
    await api.listArchivedOrganizationFormDocuments();
    await api.listArchivedOrganizationFormDocuments({ afterArchivedAt: "2026-12-06T09:00:00Z", afterId: "doc-1" });
    await api.restoreOrganizationFormDocument("doc-1");
    expect(rpc.mock.calls.slice(4)).toEqual([
      ["list_archived_organization_form_documents", { p_after_archived_at: null, p_after_id: null, p_limit: 50 }],
      ["list_archived_organization_form_documents", { p_after_archived_at: "2026-12-06T09:00:00Z", p_after_id: "doc-1", p_limit: 50 }],
      ["restore_organization_form_document", { p_id: "doc-1" }],
    ]);
  });
});

describe("organization form controls keep focus while their writes run (#8435)", () => {
  it("keeps Open a blank form focused while the form is fetched, and fetches it once", async () => {
    const api = {
      listOrganizationFormDocuments: vi.fn(async () => [{ id: "doc-1", title: "Example form", version: 2 }]),
      getOrganizationFormDocument: vi.fn(async () => ({ id: "doc-1", title: "Example form", html: BLANK })),
    };
    render(withLang(<OrganizationHtmlForms api={api} />));
    await expectHeldWriteFocus(api.getOrganizationFormDocument, await screen.findByRole("button", { name: "Open a blank Example form" }));
    expect(api.getOrganizationFormDocument).toHaveBeenCalledTimes(1);
  });

  it("keeps the confirming Stop offering focused while the form is retired, and retires it once", async () => {
    const api = {
      listOrganizationFormDocuments: vi.fn(async () => [{ id: "doc-1", title: "Example form", version: 3, clearedFieldCount: 0 }]),
      acceptOrganizationFormDocument: vi.fn(async () => ({ id: "doc-9", version: 1 })),
      retireOrganizationFormDocument: vi.fn(async () => ({ active: false })),
    };
    render(withLang(<AdminOrganizationHtmlForms api={api} />));
    fireEvent.click(await screen.findByRole("button", { name: "Stop offering Example form" }));
    await expectHeldWriteFocus(api.retireOrganizationFormDocument, screen.getAllByRole("button", { name: "Stop offering" }).at(-1));
    expect(api.retireOrganizationFormDocument).toHaveBeenCalledTimes(1);
  });
});
