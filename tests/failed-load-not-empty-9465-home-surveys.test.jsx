import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import AltNowPage from "../src/alt/AltNowPage.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadMemberApp } from "../src/lib/memberApi.js";
import { TodayView } from "../src/views/TodayView.jsx";
import { createMemberBackendHarness } from "./helpers/memberBackendHarness.js";

const resource = "rpc:get_member_engagement_snapshot";

it.each([
  ["en", TodayView, "Organization surveys could not be loaded.", "Try again", "You're caught up"],
  ["es", AltNowPage, "No se pudieron cargar las encuestas de la organización.", "Reintentar", "Estás al día"],
])("reports the Home surveys failure and can recover a survey (%s)", async (lang, Home, failed, tryAgain, caughtUp) => {
  const { state, scopedClient, user } = createMemberBackendHarness();
  const member = user("survey-member");
  const client = scopedClient(member, () => null);
  const read = () => loadMemberApp(client, member);
  state.fail = resource;
  state.rows[resource] = { surveys: [{ id: "survey-1", title: "Tamarack survey" }] };
  const retry = vi.fn(async () => { state.fail = null; view.rerender(ui(await read())); });
  const ui = (data) => <LanguageProvider lang={lang}><Home data={data} desktop retrySnapshot={retry} /></LanguageProvider>;
  const view = render(ui(await read()));
  expect(screen.getByText(failed, { selector: '[role="alert"]' })).toBeVisible();
  expect(screen.queryByText(caughtUp)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: tryAgain }));
  expect(retry).toHaveBeenCalledWith(resource);
  expect(await screen.findByText("Tamarack survey")).toBeVisible();
  expect(screen.queryByText(failed)).not.toBeInTheDocument();
});
