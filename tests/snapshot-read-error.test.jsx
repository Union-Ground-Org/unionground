import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import {
  BallotReceiptsReadError, EventsReadError, OrganizationSurveysReadError,
  RewardsBalanceReadError, UlpReadError,
} from "../src/components/SnapshotReadError.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

it.each([
  ["en", "Try again", "Trying again…"],
  ["es", "Reintentar", "Reintentando…"],
])("announces a pending retry and blocks a second click (%s)", async (lang, idle, busy) => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const retry = vi.fn(() => pending);
  render(<LanguageProvider lang={lang}><EventsReadError retrySnapshot={retry} /></LanguageProvider>);
  const button = screen.getByRole("button", { name: idle });
  expect(button).toHaveClass("dialog-secondary");
  expect(button).toHaveAccessibleDescription(screen.getByRole("alert").textContent);

  fireEvent.click(button);
  expect(screen.getByRole("button", { name: busy })).toBe(button);
  expect(button).toHaveAttribute("aria-busy", "true");
  expect(button).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(button);
  expect(retry).toHaveBeenCalledExactlyOnceWith("table:member_events");

  await act(async () => { finish(); });
  expect(screen.getByRole("button", { name: idle })).toBe(button);
  expect(button).not.toHaveAttribute("aria-busy");
  expect(button).not.toHaveAttribute("aria-disabled");
});

it.each([
  BallotReceiptsReadError, RewardsBalanceReadError, UlpReadError,
  EventsReadError, OrganizationSurveysReadError,
])("announces %s without offering an unwired retry", (ReadError) => {
  render(<LanguageProvider lang="en"><ReadError /></LanguageProvider>);
  expect(screen.getByRole("alert")).toHaveTextContent(/could not be loaded/i);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

// #16584: only a retry that worked may move focus. After one that failed, a
// dialog that closes with the notice still inside returns focus itself.
it.each([["answers false", async () => false], ["throws", async () => { throw new Error("down"); }]])(
  "leaves focus to the caller when the last retry %s", async (_name, answer) => {
  const failed = vi.fn(answer);
  const page = (open) => <LanguageProvider lang="en"><section><h2>Tasks</h2>
    {open && <div><EventsReadError retrySnapshot={(resource) => failed(resource).catch(() => false)} /></div>}</section></LanguageProvider>;
  const view = render(page(true));
  screen.getByRole("button", { name: "Try again" }).focus();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
  expect(failed).toHaveBeenCalledOnce();
  await act(async () => { view.rerender(page(false)); });
  expect(document.activeElement).toBe(document.body);
});

// The same while the retry is still out: a dialog that closes meanwhile hands
// focus back to its opener, not to a heading of the page behind it.
it("leaves focus to a dialog that closes before the retry answers", async () => {
  const page = (open) => <LanguageProvider lang="en"><section><h2>Tasks</h2>
    {open && <div role="dialog"><h3>Templates</h3><EventsReadError retrySnapshot={() => new Promise(() => {})} /></div>}</section></LanguageProvider>;
  const view = render(page(true));
  screen.getByRole("button", { name: "Try again" }).focus();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
  await act(async () => { view.rerender(page(false)); });
  expect(document.activeElement).toBe(document.body);
});
