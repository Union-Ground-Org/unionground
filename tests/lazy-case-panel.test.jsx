import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { expect, it, vi } from "vitest";
import { Dialog } from "../src/components/Dialog.jsx";
import { lazyPanel } from "../src/components/lazyPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

it("keeps the open draft and fetches again after the automatic retry fails", async () => {
  const load = vi.fn().mockRejectedValue(new Error("Failed to fetch dynamically imported module"));
  const Files = lazyPanel(load, "Files");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    render(<LanguageProvider lang="es"><textarea aria-label="Nota" /><Files /></LanguageProvider>);
    const note = screen.getByRole("textbox");
    fireEvent.change(note, { target: { value: "Turno de noche" } });
    expect(await screen.findByRole("alert", {}, { timeout: 3000 })).toHaveTextContent("Una parte de la aplicación no se cargó");
    expect(load).toHaveBeenCalledTimes(2);
    load.mockResolvedValue({ Files: () => <p>Documentos</p> });
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Documentos")).toBeVisible();
    expect(load).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("textbox")).toBe(note);
    expect(screen.getByRole("textbox")).toHaveValue("Turno de noche");
  } finally {
    errors.mockRestore();
  }
});

it("shares a fresh preload with a reopened panel and the original panel's retry", async () => {
  const load = vi.fn().mockRejectedValue(new Error("Failed to fetch dynamically imported module"));
  const Files = lazyPanel(load, "Files");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const page = (second) => <LanguageProvider lang="en">
      <Files id="case-1" />
      {second && <Files id="case-2" />}
    </LanguageProvider>;
    const { rerender } = render(page(false));
    await screen.findByRole("alert", {}, { timeout: 3000 });
    load.mockResolvedValue({ Files: ({ id }) => <p>{id}</p> });
    expect(await Files.preload()).toBe(true);
    rerender(page(true));
    const sibling = screen.getByText("case-2");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("case-1")).toBeVisible();
    expect(screen.getByText("case-2")).toBe(sibling);
    expect(load).toHaveBeenCalledTimes(3);
  } finally {
    errors.mockRestore();
  }
});

it("warms the code without starting a read and uses the current case on open", async () => {
  const read = vi.fn();
  const load = vi.fn(async () => ({ Files: ({ id }) => <button onClick={() => read(id)}>Files</button> }));
  const Files = lazyPanel(load, "Files");
  await Files.preload();
  expect(read).not.toHaveBeenCalled();
  render(<LanguageProvider lang="en"><Files id="case-2" /></LanguageProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Files" }));
  expect(read).toHaveBeenCalledExactlyOnceWith("case-2");
  expect(load).toHaveBeenCalledTimes(1);
});

it.each([["en", "Try again", "Open this page in a new tab"], ["es", "Reintentar", "Abrir esta página en otra pestaña"]])(
  "offers a fresh document without replacing the draft after repeated failure (%s)", async (lang, retry, open) => {
    const load = vi.fn().mockRejectedValue(new TypeError("Failed to fetch dynamically imported module"));
    const Files = lazyPanel(load, "Files");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const navigate = vi.fn();
      render(<LanguageProvider lang={lang}><div onClick={navigate}><textarea /><Files /></div></LanguageProvider>);
      const note = screen.getByRole("textbox");
      fireEvent.change(note, { target: { value: "Turno de noche" } });
      fireEvent.click(await screen.findByRole("button", { name: retry }, { timeout: 3000 }));
      const link = await screen.findByRole("link", { name: open }, { timeout: 3000 });
      expect(load).toHaveBeenCalledTimes(4);
      expect(link.href).toBe(window.location.href);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link.rel).toContain("noopener");
      expect(screen.getByRole("alert")).toHaveTextContent(/unsaved|sin guardar/i);
      navigate.mockClear();
      expect(fireEvent.click(link)).toBe(true);
      expect(navigate).not.toHaveBeenCalled();
      expect(note).toBeInTheDocument();
      expect(note).toHaveValue("Turno de noche");
    } finally {
      errors.mockRestore();
    }
  },
);

const failure = () => new TypeError("Failed to fetch dynamically imported module");
const words = [
  { lang: "en", retry: "Try again", failed: "Part of the app didn't load", loading: "Loading…" },
  { lang: "es", retry: "Reintentar", failed: "Una parte de la aplicación no se cargó", loading: "Cargando…" },
];

// #16695: Try again leaves with the message it stands in. Focus used to fall
// out of the case window onto the page body.
it.each(words)("keeps focus in the case window from Try again to the panel's first control ($lang)", async ({ lang, retry, loading }) => {
  const load = vi.fn().mockRejectedValue(failure());
  const Files = lazyPanel(load, "Files");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    render(<LanguageProvider lang={lang}><Dialog title="GR-A" onClose={() => {}}><textarea /><Files /></Dialog></LanguageProvider>);
    const note = screen.getByRole("textbox");
    fireEvent.change(note, { target: { value: "Turno de noche" } });
    const again = await screen.findByRole("button", { name: retry }, { timeout: 3000 });
    // A second failure brings a new button: focus is on it, not on the page.
    again.focus();
    fireEvent.click(again);
    expect(screen.getByText(loading)).toHaveFocus();
    const second = await screen.findByRole("button", { name: retry }, { timeout: 3000 });
    expect(second).not.toBe(again);
    await waitFor(() => expect(second).toHaveFocus());
    // This panel shows its own reading line before it has a control.
    const rows = Promise.withResolvers();
    load.mockResolvedValue({ Files: function Files() {
      const [ready, setReady] = useState(false);
      useEffect(() => { rows.promise.then(() => setReady(true)); }, []);
      return <section data-testid="files">{ready ? <button type="button">PDF</button> : <p>…</p>}</section>;
    } });
    fireEvent.click(second);
    await waitFor(() => expect(screen.getByTestId("files")).toHaveFocus());
    await act(async () => { rows.resolve(); });
    await waitFor(() => expect(screen.getByRole("button", { name: "PDF" })).toHaveFocus());
    expect(note).toBeInTheDocument();
    expect(note).toHaveValue("Turno de noche");
  } finally {
    errors.mockRestore();
  }
});

// #16695: a panel that shows its reading line, or nothing, before its first control.
const slowPanel = (rows, reading) => ({ Files: function Files() {
  const [ready, setReady] = useState(false);
  useEffect(() => { rows.promise.then(() => setReady(true)); }, []);
  return ready ? <section data-testid="files"><p>…</p><button type="button">PDF</button></section> : reading;
} });
const tryAgain = async (Files, load, panel) => {
  render(<LanguageProvider lang="en"><section><h2>Your issues</h2><Files /></section></LanguageProvider>);
  const again = await screen.findByRole("button", { name: "Try again" }, { timeout: 3000 });
  again.focus();
  load.mockResolvedValue(panel);
  fireEvent.click(again);
};
const wait = (ms) => act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); });

it.each([["at once", 100, true], ["after more than a second", 1300, false]])("moves focus to a panel's first control when that comes %s", async (_when, ms, moves) => {
  const load = vi.fn().mockRejectedValue(failure());
  const Files = lazyPanel(load, "Files");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const rows = Promise.withResolvers();
    await tryAgain(Files, load, { Files: function Files() {
      const [ready, setReady] = useState(false);
      useEffect(() => { rows.promise.then(() => setReady(true)); }, []);
      return <section data-testid="files"><p>…</p>{ready && <button type="button">PDF</button>}</section>;
    } });
    await waitFor(() => expect(screen.getByTestId("files")).toHaveFocus());
    await wait(ms);
    await act(async () => { rows.resolve(); });
    const control = await screen.findByRole("button", { name: "PDF" });
    await wait(20);
    expect(moves ? control : screen.getByTestId("files")).toHaveFocus();
  } finally {
    errors.mockRestore();
  }
});

it("never leaves focus on the page body when the reading line gives way after more than a second", async () => {
  const load = vi.fn().mockRejectedValue(failure());
  const Files = lazyPanel(load, "Files");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const rows = Promise.withResolvers();
    await tryAgain(Files, load, slowPanel(rows, <p key="reading">Reading your files</p>));
    await waitFor(() => expect(screen.getByText("Reading your files")).toHaveFocus());
    await wait(1300);
    await act(async () => { rows.resolve(); });
    await waitFor(() => expect(screen.getByRole("button", { name: "PDF" })).toHaveFocus());
  } finally {
    errors.mockRestore();
  }
});

it.each([["within a second", 100, true], ["later", 1300, false]])("waits on the name around a panel that is empty while it reads, for a control that comes %s", async (_when, ms, moves) => {
  const load = vi.fn().mockRejectedValue(failure());
  const Files = lazyPanel(load, "Files");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const rows = Promise.withResolvers();
    await tryAgain(Files, load, slowPanel(rows, null));
    const name = screen.getByRole("heading", { name: "Your issues" });
    await waitFor(() => expect(name).toHaveFocus());
    await wait(ms);
    await act(async () => { rows.resolve(); });
    const control = await screen.findByRole("button", { name: "PDF" });
    await wait(20);
    expect(moves ? control : name).toHaveFocus();
  } finally {
    errors.mockRestore();
  }
});

it("leaves focus where the person moved it while the panel loads again", async () => {
  const load = vi.fn().mockRejectedValue(failure());
  const Files = lazyPanel(load, "Files");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    render(<LanguageProvider lang="en"><textarea /><Files /></LanguageProvider>);
    const again = await screen.findByRole("button", { name: "Try again" }, { timeout: 3000 });
    const module = Promise.withResolvers();
    load.mockReturnValue(module.promise);
    fireEvent.click(again);
    screen.getByRole("textbox").focus();
    await act(async () => { module.resolve({ Files: () => <button type="button">PDF</button> }); });
    expect(await screen.findByRole("button", { name: "PDF" })).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveFocus();
  } finally {
    errors.mockRestore();
  }
});

it("puts focus on the name of the part around a panel that has nothing to show", async () => {
  const load = vi.fn().mockRejectedValue(failure());
  const Files = lazyPanel(load, "Files");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    render(<LanguageProvider lang="en"><section><h2>Your issues</h2><Files /></section></LanguageProvider>);
    const again = await screen.findByRole("button", { name: "Try again" }, { timeout: 3000 });
    load.mockResolvedValue({ Files: () => null });
    fireEvent.click(again);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Your issues" })).toHaveFocus());
  } finally {
    errors.mockRestore();
  }
});

it.each(words)("says once that a list's tools did not load, and one press brings every row's back ($lang)", async ({ lang, retry, failed, loading }) => {
  const first = Promise.withResolvers();
  const load = vi.fn(() => first.promise);
  const Bar = lazyPanel(load, "Bar");
  const Box = Bar.part("Box");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    render(<LanguageProvider lang={lang}><Bar /><ul>{["a", "b", "c"].map((id) => <li key={id}><Box id={id} /></li>)}</ul></LanguageProvider>);
    expect(screen.getAllByText(loading)).toHaveLength(1);
    load.mockRejectedValue(failure());
    await act(async () => { first.reject(failure()); });
    expect(await screen.findByRole("alert", {}, { timeout: 3000 })).toHaveTextContent(failed);
    expect(within(screen.getByRole("list")).queryByRole("button")).toBeNull();
    load.mockResolvedValue({ Bar: () => <p>Bar</p>, Box: ({ id }) => <input type="checkbox" aria-label={id} /> });
    fireEvent.click(screen.getByRole("button", { name: retry }));
    expect(await screen.findAllByRole("checkbox")).toHaveLength(3);
    expect(screen.queryByRole("alert")).toBeNull();
  } finally {
    errors.mockRestore();
  }
});

it.each([["within a second", 100], ["later", 1300]])("follows the name around an empty panel when it is drawn anew %s (#16843)", async (_when, ms) => {
  const load = vi.fn().mockRejectedValue(failure());
  const Files = lazyPanel(load, "Files");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const page = (drawn) => <LanguageProvider lang="en"><section><header><h2 key={drawn}>Your issues</h2></header><Files /></section></LanguageProvider>;
    const { rerender } = render(page(1));
    const again = await screen.findByRole("button", { name: "Try again" }, { timeout: 3000 });
    again.focus();
    load.mockResolvedValue({ Files: () => null });
    fireEvent.click(again);
    const first = screen.getByRole("heading", { name: "Your issues" });
    await waitFor(() => expect(first).toHaveFocus());
    await wait(ms);
    rerender(page(2));
    expect(first).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Your issues" })).toHaveFocus());
  } finally {
    errors.mockRestore();
  }
});

it("goes to the name around a panel whose first element cannot take focus (#16843)", async () => {
  const load = vi.fn().mockRejectedValue(failure());
  const Files = lazyPanel(load, "Files");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    // jsdom focuses anything; a browser does not focus an element without a box.
    await tryAgain(Files, load, { Files: () => <div style={{ display: "contents" }} ref={(node) => { if (node) node.focus = () => {}; }}>Reading</div> });
    await waitFor(() => expect(screen.getByText("Reading")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("heading", { name: "Your issues" })).toHaveFocus());
  } finally {
    errors.mockRestore();
  }
});

it.each(words)("keeps the message at the newest row when earlier ones are loaded and fail too, and leaves loaded rows alone ($lang)", async ({ lang, retry, failed }) => {
  const load = vi.fn().mockRejectedValue(failure());
  const Actions = lazyPanel(load, "Actions", { quiet: true });
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const page = (ids) => <LanguageProvider lang={lang}><ul>{ids.map((id) => <li key={id} aria-label={id}><Actions id={id} panelList="messages" panelNewest /></li>)}</ul></LanguageProvider>;
    const says = (id) => within(screen.getByRole("listitem", { name: id })).queryByRole("alert");
    const { rerender } = render(page(["m2", "m3"]));
    await waitFor(() => expect(says("m3")).toHaveTextContent(failed), { timeout: 3000 });
    rerender(page(["m0", "m1", "m2", "m3"]));
    await waitFor(() => expect(load.mock.calls.length).toBeGreaterThan(3), { timeout: 3000 });
    await wait(1500);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(says("m3")).toHaveTextContent(failed);
    // One row's own second piece fails after all have loaded.
    const piece = { fails: null };
    load.mockResolvedValue({ Actions: function Actions({ id }) {
      const [broken, setBroken] = useState(false);
      useEffect(() => { if (id === "m1") piece.fails = () => setBroken(true); }, [id]);
      if (broken) throw failure();
      return <input aria-label={`Note ${id}`} />;
    } });
    fireEvent.click(within(says("m3")).getByRole("button", { name: retry }));
    const note = await screen.findByRole("textbox", { name: "Note m3" });
    fireEvent.change(note, { target: { value: "Night shift" } });
    await act(async () => { piece.fails(); });
    expect(says("m1")).toHaveTextContent(failed);
    fireEvent.click(within(says("m1")).getByRole("button", { name: retry }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Note m1" })).toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "Note m3" })).toBe(note);
    expect(note).toHaveValue("Night shift");
  } finally {
    errors.mockRestore();
  }
});

it.each(words)("says once for a list of records that their actions did not load, and one press brings all back ($lang)", async ({ lang, retry, failed }) => {
  const load = vi.fn().mockRejectedValue(failure());
  const Actions = lazyPanel(load, "Actions", { quiet: true });
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const page = (ids) => <LanguageProvider lang={lang}><ul>{ids.map((id) => <li key={id} aria-label={id}><Actions id={id} /></li>)}</ul></LanguageProvider>;
    const { rerender } = render(page(["a", "b", "c"]));
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1), { timeout: 3000 });
    expect(within(screen.getByRole("listitem", { name: "a" })).getByRole("alert")).toHaveTextContent(failed);
    // The record that says it leaves the list: the next one speaks.
    rerender(page(["b", "c"]));
    expect(within(screen.getByRole("listitem", { name: "b" })).getByRole("alert")).toHaveTextContent(failed);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    // A second failure is still said once, in the same place, with focus on it.
    const again = screen.getByRole("button", { name: retry });
    again.focus();
    fireEvent.click(again);
    await waitFor(() => expect(screen.getByRole("button", { name: retry })).not.toBe(again), { timeout: 3000 });
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    const second = within(screen.getByRole("listitem", { name: "b" })).getByRole("button", { name: retry });
    await waitFor(() => expect(second).toHaveFocus());
    load.mockResolvedValue({ Actions: ({ id }) => <button type="button">{`Actions ${id}`}</button> });
    fireEvent.click(second);
    expect(await screen.findByRole("button", { name: "Actions b" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actions c" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Actions b" })).toHaveFocus());
  } finally {
    errors.mockRestore();
  }
});

it.each(words)("says it at the newest message of a conversation, and in a window over another list ($lang)", async ({ lang, retry, failed }) => {
  const load = vi.fn().mockRejectedValue(failure());
  const Actions = lazyPanel(load, "Actions", { quiet: true });
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const list = (name, ids, rest) => <ul aria-label={name}>{ids.map((id) => <li key={id} aria-label={id}><Actions id={id} panelList={name} {...rest} /></li>)}</ul>;
    const page = (messages) => <LanguageProvider lang={lang}>{list("tasks", ["t1", "t2"])}{list("messages", messages, { panelNewest: true })}</LanguageProvider>;
    const { rerender } = render(page(["m1", "m2", "m3"]));
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2), { timeout: 3000 });
    const says = (id) => within(screen.getByRole("listitem", { name: id })).getByRole("alert");
    expect(says("t1")).toHaveTextContent(failed);
    expect(says("m3")).toHaveTextContent(failed);
    rerender(page(["m1", "m2"]));
    expect(says("m2")).toHaveTextContent(failed);
    // One press, in either list, brings back both.
    load.mockResolvedValue({ Actions: ({ id }) => <button type="button">{`Actions ${id}`}</button> });
    fireEvent.click(within(says("m2")).getByRole("button", { name: retry }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Actions/ })).toHaveLength(4));
    expect(screen.queryByRole("alert")).toBeNull();
  } finally {
    errors.mockRestore();
  }
});

it("draws nothing on each record while its actions load", async () => {
  const module = Promise.withResolvers();
  const Actions = lazyPanel(() => module.promise, "Actions", { quiet: true });
  render(<LanguageProvider lang="en"><ul><li><Actions /></li><li><Actions /></li></ul></LanguageProvider>);
  expect(screen.queryByRole("status")).toBeNull();
  for (const row of screen.getAllByRole("listitem")) expect(row).toBeEmptyDOMElement();
  await act(async () => { module.resolve({ Actions: () => <button type="button">Actions</button> }); });
  expect(await screen.findAllByRole("button", { name: "Actions" })).toHaveLength(2);
});
