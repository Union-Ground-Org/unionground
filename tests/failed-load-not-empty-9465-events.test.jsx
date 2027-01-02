import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import AltNowPage from "../src/alt/AltNowPage.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadMemberApp } from "../src/lib/memberApi.js";
import { EventsView } from "../src/views/EventsView.jsx";
import { createMemberBackendHarness } from "./helpers/memberBackendHarness.js";

const resource = "table:member_events";

it.each([
  ["en", EventsView, "Campaign meetings could not be loaded.", "Try again", /No upcoming meetings right now/],
  ["es", AltNowPage, "No se pudieron cargar las reuniones de la campaña.", "Reintentar", /^No hay reuniones próximas$/],
])("announces a failed events read and only shows empty after a successful retry (%s)", async (lang, View, failed, tryAgain, empty) => {
  const { state, scopedClient, user } = createMemberBackendHarness();
  const member = user("events-member");
  const client = scopedClient(member, () => null);
  const read = () => loadMemberApp(client, member);
  state.fail = resource;
  const retry = vi.fn(async () => { state.fail = null; view.rerender(ui(await read())); });
  const ui = (data) => <LanguageProvider lang={lang}><View data={data} retrySnapshot={retry} /></LanguageProvider>;
  const view = render(ui(await read()));
  expect(screen.getByText(failed, { selector: '[role="alert"]' })).toBeVisible();
  expect(screen.queryByText(empty)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: tryAgain }));
  expect(retry).toHaveBeenCalledWith(resource);
  expect(await screen.findByText(empty)).toBeVisible();
  expect(screen.queryByText(failed, { selector: '[role="alert"]' })).not.toBeInTheDocument();
});
