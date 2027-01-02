import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { Dialog } from "../src/components/Dialog.jsx";
import { ActionToast, useActionNotice } from "../src/App.jsx";
import { TOAST_LEAVE_MS, TOAST_LIFETIME_MS } from "../src/lib/useToastLifetime.js";

function setup() {
  let notify;
  const run = vi.fn();
  function Harness() {
    const { notice, noticeAction, noticeId, setNotice } = useActionNotice();
    notify = setNotice;
    return <ActionToast notice={notice} noticeId={noticeId} action={noticeAction}
      onDismiss={() => setNotice("")} onAction={run} />;
  }
  render(<Harness />);
  return { notify: (...args) => act(() => notify(...args)), run };
}

function advance(ms) {
  act(() => vi.advanceTimersByTime(ms));
}

describe("repeated action notices", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  // The prototype's toast clock (core.js
  // UG.toast): 4.2 s, then a .3s fade and removal at 320 ms.
  it("keeps an identical confirmation for 4.2 seconds after the latest save, then fades it out", () => {
    const { notify } = setup();
    notify("Availability saved");
    advance(2500);
    notify("Availability saved");
    advance(TOAST_LIFETIME_MS - 1);
    expect(screen.getByRole("status")).toHaveTextContent("Availability saved");
    expect(screen.getByRole("status")).not.toHaveAttribute("data-leaving");
    advance(1);
    expect(screen.getByRole("status")).toHaveAttribute("data-leaving", "true");
    advance(TOAST_LEAVE_MS);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect([TOAST_LIFETIME_MS, TOAST_LEAVE_MS]).toEqual([4200, 320]);
  });

  it("replaces the announcement text inside the existing live region on a repeat", () => {
    const { notify } = setup();
    notify("Availability saved");
    const region = screen.getByRole("status");
    const firstText = region.textContent;
    const firstAnnouncement = screen.getByText("Availability saved");
    notify("Availability saved");
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).not.toBe(firstText);
    expect(region.querySelector(".sr-only")).not.toHaveAttribute("aria-hidden");
    expect(firstAnnouncement).not.toBeInTheDocument();
    expect(screen.getByText("Availability saved")).toBeInTheDocument();
  });

  it.each(["focus", "hover"])("preserves the action and its %s pause across identical notices", (pause) => {
    const { notify, run } = setup();
    const action = { label: "Undo" };
    notify("Task removed", action);
    const button = screen.getByRole("button", { name: "Undo" });
    if (pause === "focus") act(() => button.focus());
    else fireEvent.mouseEnter(screen.getByRole("status"));
    advance(2500);
    notify("Task removed", action);
    advance(10_000);
    expect(screen.getByRole("button", { name: "Undo" })).toBe(button);
    if (pause === "focus") {
      expect(button).toHaveFocus();
      act(() => button.blur());
    } else fireEvent.mouseLeave(screen.getByRole("status"));
    advance(TOAST_LIFETIME_MS - 1);
    fireEvent.click(button);
    expect(run).toHaveBeenCalledOnce();
    advance(1);
    advance(TOAST_LEAVE_MS);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("clears an old action when the same message is issued without one", () => {
    const { notify } = setup();
    notify("Saved", { label: "Undo" });
    notify("Saved");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    advance(TOAST_LIFETIME_MS);
    advance(TOAST_LEAVE_MS);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});


describe("classic workspace save feedback", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function Workspace({ work = false }) {
    const { notice, noticeId, noticeOptions, setNotice } = useActionNotice();
    const [open, setOpen] = useState(false);
    return <div className={work ? "sg-app sg-app--tasks" : "sg-app"}>
      <main id="main-content" tabIndex={-1}>
        <ActionToast workspace notice={notice} noticeId={noticeId} {...noticeOptions}
          onDismiss={() => setNotice("")} />
        <button type="button" onClick={() => setOpen(true)}>Edit</button>
        <button type="button" onClick={() => setNotice("Saved")}>Save page</button>
      </main>
      {open && <Dialog title="Edit availability" onClose={() => setOpen(false)}>
        <button type="button" onClick={() => setNotice("Save refused", null, { failure: true })}>Save changes</button>
        <button type="button" onClick={() => setNotice("Saved")}>Retry save</button>
        <button type="button" onClick={() => setNotice("Save refused", null, { failure: true, inline: true })}>Report inline</button>
        <button type="button" onClick={() => setOpen(false)}>Done editing</button>
      </Dialog>}
    </div>;
  }

  it("announces a refused save inside the active dialog until dismissed", () => {
    render(<Workspace />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = within(screen.getByRole("dialog"));
    const save = dialog.getByRole("button", { name: "Save changes" });
    act(() => save.focus());
    fireEvent.click(save);
    const alert = dialog.getByRole("alert");
    expect(alert).toHaveTextContent("Save refused");
    advance(2 * (TOAST_LIFETIME_MS + TOAST_LEAVE_MS));
    expect(alert).toBeVisible();
    const dismiss = dialog.getByRole("button", { name: "Dismiss message" });
    act(() => dismiss.focus());
    fireEvent.keyDown(dismiss, { key: "Tab" });
    expect(dialog.getByRole("button", { name: "Close" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: "Tab", shiftKey: true });
    expect(dismiss).toHaveFocus();
    act(() => save.focus());
    act(() => dismiss.focus());
    fireEvent.click(dismiss);
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    expect(save).toHaveFocus();
  });

  it("replaces a refusal with a timed confirmation that follows the user out of a dialog", async () => {
    render(<Workspace />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Save changes" }));
    fireEvent.click(dialog.getByRole("button", { name: "Retry save" }));
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    const confirmation = dialog.getByRole("status");
    expect(confirmation).toHaveTextContent("Saved");
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Done editing" })));
    expect(within(screen.getByRole("main")).getByRole("status")).toBe(confirmation);
    advance(TOAST_LIFETIME_MS);
    advance(TOAST_LEAVE_MS);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("leaves an inline dialog result to its owner and shows the fallback after dismissal", async () => {
    render(<Workspace />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Report inline" }));
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Done editing" })));
    expect(within(screen.getByRole("main")).getByRole("alert")).toHaveTextContent("Save refused");
  });

  it("uses the visible viewport when the top of main is scrolled out of sight", () => {
    render(<Workspace />);
    const bounds = vi.spyOn(Element.prototype, "getBoundingClientRect");
    try {
      bounds.mockReturnValue({ top: -400 });
      fireEvent.click(screen.getByRole("button", { name: "Save page" }));
      expect(screen.getByRole("status")).toHaveClass("toast--viewport");
      bounds.mockReturnValue({ top: 20 });
      fireEvent.scroll(window);
      expect(screen.getByRole("status")).not.toHaveClass("toast--viewport");
    } finally {
      bounds.mockRestore();
    }
  });

  it("keeps the Work toast in its usual position while scrolling", () => {
    render(<Workspace work />);
    const bounds = vi.spyOn(Element.prototype, "getBoundingClientRect");
    try {
      bounds.mockReturnValue({ top: 20 });
      fireEvent.click(screen.getByRole("button", { name: "Save page" }));
      const confirmation = screen.getByRole("status");
      expect(confirmation).toHaveTextContent("Saved");
      expect(confirmation).not.toHaveClass("toast--viewport");

      bounds.mockReturnValue({ top: -400 });
      fireEvent.scroll(window);
      expect(screen.getByRole("status")).toBe(confirmation);
      expect(confirmation).not.toHaveClass("toast--viewport");

      bounds.mockReturnValue({ top: 20 });
      fireEvent.scroll(window);
      expect(confirmation).not.toHaveClass("toast--viewport");
    } finally {
      bounds.mockRestore();
    }
  });
});
