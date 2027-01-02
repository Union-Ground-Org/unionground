// UX-UG-WEB-RELOAD-NOTICE-LIES-BEHIND-AN-OPEN-WINDOWS-SHADE-20261224
// (#15989): a page's notice stands in the window that is open, is read out
// once per failure, and hands the keyboard back when it goes.
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Dialog } from "../src/components/Dialog.jsx";
import { OpenWindowNotice } from "../src/components/OpenWindowNotice.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";

afterEach(cleanup);

let page;
function Page({ notices = 1 }) {
  const [state, setState] = useState({ failed: false, pending: false, open: false });
  page = (change) => act(async () => { setState((current) => ({ ...current, ...change })); });
  return <div className="sg-app">
    <main id="main-content" tabIndex={-1}>
      {state.failed && Array.from({ length: notices }, (_, index) => <OpenWindowNotice key={index} className="view-error" message={state.pending ? null : "Not reloaded"}>
        <button type="button">Try again</button>
      </OpenWindowNotice>)}
      <button type="button" onClick={() => setState((current) => ({ ...current, open: true }))}>Open case</button>
    </main>
    {state.open && <Dialog title="Case" onClose={() => setState((current) => ({ ...current, open: false }))}><textarea aria-label="Note" /></Dialog>}
  </div>;
}
const show = (props) => render(<LanguageProvider lang="en"><Page {...props} /></LanguageProvider>);
const main = () => document.getElementById("main-content");
const closeWindow = async () => {
  fireEvent.click(screen.getByRole("button", { name: catalogue.en["dialogs.close"] }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
};

it("stands in the open window as an alert, and on the page, silent, after the window closes", async () => {
  show();
  await page({ open: true });
  const note = screen.getByLabelText("Note");
  act(() => note.focus());
  await page({ failed: true });
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("alert")).toHaveTextContent("Not reloaded");
  expect(within(dialog).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  expect(main()).not.toHaveTextContent("Not reloaded");
  expect(note).toHaveFocus();
  await closeWindow();
  await waitFor(() => expect(main()).toHaveTextContent("Not reloaded"));
  expect(screen.getAllByText("Not reloaded")).toHaveLength(1);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("is read on the page and not a second time when a window opens over it", async () => {
  show();
  await page({ failed: true });
  expect(within(main()).getByRole("alert")).toHaveTextContent("Not reloaded");
  await page({ open: true });
  const dialog = screen.getByRole("dialog");
  await waitFor(() => expect(within(dialog).getByText("Not reloaded")).toBeInTheDocument());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("reads a new failure out again, also after it moved", async () => {
  show();
  await page({ failed: true });
  await page({ open: true });
  const dialog = screen.getByRole("dialog");
  await waitFor(() => expect(within(dialog).getByText("Not reloaded")).toBeInTheDocument());
  await page({ pending: true });
  expect(screen.queryByText("Not reloaded")).not.toBeInTheDocument();
  await page({ pending: false });
  expect(within(dialog).getByRole("alert")).toHaveTextContent("Not reloaded");
});

it("keeps Try again in the window's keyboard round and gives the focus back when the notice goes", async () => {
  show();
  await page({ open: true, failed: true });
  const dialog = screen.getByRole("dialog");
  const note = within(dialog).getByLabelText("Note");
  const again = await within(dialog).findByRole("button", { name: "Try again" });
  act(() => again.focus());
  fireEvent.keyDown(again, { key: "Tab" });
  expect(within(dialog).getByRole("button", { name: catalogue.en["dialogs.close"] })).toHaveFocus();
  act(() => note.focus());
  act(() => again.focus());
  await page({ failed: false });
  expect(note).toHaveFocus();
});

it("shows two failed reads with the same words once in the window", async () => {
  show({ notices: 2 });
  await page({ open: true, failed: true });
  const dialog = screen.getByRole("dialog");
  await waitFor(() => expect(within(dialog).getAllByText("Not reloaded")).toHaveLength(1));
  expect(within(main()).getAllByText("Not reloaded")).toHaveLength(1);
  await closeWindow();
  await waitFor(() => expect(within(main()).getAllByText("Not reloaded")).toHaveLength(2));
});
