// @vitest-environment jsdom
import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CaseBulkActions, CaseSelectBox } from "../src/components/CaseBulkActions.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { MemberApiError } from "../src/lib/memberApiError.js";

const rows = ["A", "B", "C"].map((id) => ({ id, reference: id, status: "active" }));

function Desk({ api, onDone, canWrite }) {
  const { t } = useLang();
  const [selection, onSelectionChange] = useState(["A", "B"]);
  const props = { selection, onSelectionChange };
  return <>
    {rows.map(({ id }) => <CaseSelectBox key={id} id={id} label={id} {...props} />)}
    <CaseBulkActions rows={rows} {...props} api={api} t={t} onDone={onDone} canWrite={canWrite} />
  </>;
}

function click(name) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function tick(id) {
  fireEvent.click(screen.getByLabelText(id));
}

function expectCleanSelection(...ids) {
  expect({
    selected: rows.filter(({ id }) => screen.getByLabelText(id).checked).map(({ id }) => id),
    receipt: screen.queryByRole("status")?.textContent,
    warning: screen.queryByRole("alert")?.textContent,
  }).toEqual({ selected: ids, receipt: undefined, warning: undefined });
}

describe.each(["en", "es"])("bulk status selection in %s", (lang) => {
  const es = lang === "es";
  const clear = es ? "Borrar la selección" : "Clear selection";
  const status = es ? "Cambiar el estado" : "Set status";

  it.each([
    ["assign", "read first"], ["assign", "write first"],
    ["macros", "read first"], ["macros", "write first"],
  ])("keeps the status refusal after leaving %s (%s)", async (panel, order) => {
    const read = Promise.withResolvers();
    const write = Promise.withResolvers();
    const onDone = vi.fn();
    const pending = vi.fn(() => read.promise);
    const api = {
      bulkUpdateCases: vi.fn(() => write.promise),
      assignCase: vi.fn(), loadAssignmentCandidates: pending,
      applyMacro: vi.fn(), listMacros: pending,
    };
    render(<LanguageProvider lang={lang}><Desk api={api} onDone={onDone} canWrite /></LanguageProvider>);
    click(panel === "macros" ? "Macros" : es ? "Asignar" : "Assign");
    expect(pending).toHaveBeenCalled();
    click(status);
    click(es ? "Aplicar a 2" : "Apply to 2");
    expect(api.bulkUpdateCases).toHaveBeenCalledOnce();
    const failRead = () => act(async () => read.reject(new Error("offline")));
    if (order === "read first") {
      await failRead();
      expect.soft(screen.queryByRole("alert")?.textContent).toBeUndefined();
    }
    const refusal = new MemberApiError("Bulk update cases", { code: "PT409", message: "case status changed" });
    await act(async () => write.reject(refusal));
    if (order === "write first") await failRead();
    expect(screen.getByRole("alert")).toHaveTextContent(es
      ? "Cambió el estado de un asunto seleccionado." : "A selected issue’s status changed.");
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByLabelText("A")).toBeChecked();
    expect(screen.getByLabelText("B")).toBeChecked();
  });

  function submit(onDone = vi.fn()) {
    const write = Promise.withResolvers();
    const api = { bulkUpdateCases: vi.fn(() => write.promise) };
    const desk = (canWrite) => <LanguageProvider lang={lang}>
      <Desk api={api} onDone={onDone} canWrite={canWrite} />
    </LanguageProvider>;
    const view = render(desk(true));
    click(status);
    click(es ? "Aplicar a 2" : "Apply to 2");
    expect(api.bulkUpdateCases).toHaveBeenCalledExactlyOnceWith(["A", "B"], "active", { status: "resolved" });
    return { write, onDone, setAccess: (value) => view.rerender(desk(value)), unmount: view.unmount };
  }

  it("discards the reply after Clear, before C is selected", async () => {
    const { write, onDone } = submit();
    click(clear);
    await act(async () => write.resolve(2));
    expect(onDone).toHaveBeenCalledOnce();
    expect.soft(screen.queryByRole("status")?.textContent).toBeUndefined();
    tick("C");
    expectCleanSelection("C");
  });

  it("keeps C selected when the reply follows Clear and selection of C", async () => {
    const { write, onDone } = submit();
    click(clear);
    tick("C");
    await act(async () => write.resolve(2));
    expect(onDone).toHaveBeenCalledOnce();
    expectCleanSelection("C");
    expect(screen.getByRole("button", { name: status })).toBeEnabled();
  });

  it("treats the same cases selected again as a new selection", async () => {
    const { write, onDone } = submit();
    click(clear);
    tick("A");
    tick("B");
    await act(async () => write.resolve(2));
    expect(onDone).toHaveBeenCalledOnce();
    expectCleanSelection("A", "B");
  });

  it("drops a late refusal without refreshing", async () => {
    const { write, onDone } = submit();
    click(clear);
    tick("C");
    await act(async () => write.reject(new Error("offline")));
    expect(onDone).not.toHaveBeenCalled();
    expectCleanSelection("C");
  });

  it("keeps a failed refresh off the next selection after automatic clear", async () => {
    const refresh = Promise.withResolvers();
    const { write, onDone } = submit(vi.fn(() => refresh.promise));
    await act(async () => write.resolve(2));
    expect(onDone).toHaveBeenCalledOnce();
    expect(screen.getByRole("status")).toHaveTextContent(es ? "Se actualizaron 2 de 2 asuntos." : "2 of 2 issues updated.");
    tick("C");
    await act(async () => refresh.reject(new Error("offline")));
    expectCleanSelection("C");
  });

  it("keeps a delayed refresh warning with its receipt only until C is selected", async () => {
    const refresh = Promise.withResolvers();
    const { write } = submit(vi.fn(() => refresh.promise));
    await act(async () => write.resolve(2));
    await act(async () => refresh.reject(new Error("offline")));
    expect(screen.getByRole("alert")).toHaveTextContent(es ? "Se guardaron los estados" : "The statuses were saved");
    tick("C");
    expectCleanSelection("C");
  });

  it("refreshes after Clear without showing a failed refresh on C", async () => {
    const { write, onDone } = submit(vi.fn().mockRejectedValue(new Error("offline")));
    click(clear);
    tick("C");
    await act(async () => write.resolve(2));
    expect(onDone).toHaveBeenCalledOnce();
    expectCleanSelection("C");
  });

  it("does not refresh or clear after write access is lost and restored", async () => {
    const { write, onDone, setAccess } = submit();
    setAccess(false);
    setAccess(true);
    await act(async () => write.resolve(2));
    expect(onDone).not.toHaveBeenCalled();
    expectCleanSelection("A", "B");
  });

  it("does not refresh a departed desk", async () => {
    const { write, onDone, unmount } = submit();
    unmount();
    await act(async () => write.resolve(2));
    expect(onDone).not.toHaveBeenCalled();
  });
});
