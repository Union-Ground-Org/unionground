import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { WhatMattersNowCard } from "../src/features/memberHome/WhatMattersNowCard.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadMemberApp } from "../src/lib/memberApi.js";
import { createMemberBackendHarness } from "./helpers/memberBackendHarness.js";

const badges = "rpc:get_steward_badge_counts";

it.each([
  ["en", "Committee requests and forms could not be loaded.", "Try again", "You're caught up", /1 committee member request or form is waiting/],
  ["es", "No se pudieron cargar las solicitudes y los formularios del comité.", "Reintentar", "Estás al día", /1 solicitud o formulario para el comité/],
])("reports a failed steward queue read and restores the count on retry (%s)", async (lang, message, retryText, caughtUp, ready) => {
  const { state, user, scopedClient } = createMemberBackendHarness();
  const viewer = user("steward-1");
  const client = scopedClient(viewer, () => null);
  state.rows["table:member_roles"] = [{ role: "steward" }];
  state.rows[badges] = { openRequests: 0, formsInbox: 0 };
  const read = () => loadMemberApp(client, viewer);
  const retry = vi.fn(async () => {
    state.fail = null;
    state.rows[badges].openRequests = 1;
    view.rerender(ui(await read()));
  });
  const ui = (data) => <LanguageProvider lang={lang}><WhatMattersNowCard data={data} retrySnapshot={retry} /></LanguageProvider>;
  const empty = await read();
  const view = render(ui(empty));
  expect(screen.getByText(caughtUp)).toBeInTheDocument();

  state.fail = badges;
  view.rerender(ui(await read()));
  expect(screen.getByText(message)).toHaveAttribute("role", "alert");
  expect(screen.queryByText(caughtUp)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: retryText }));
  expect(retry).toHaveBeenCalledWith(badges);
  expect(await screen.findByText(ready)).toBeInTheDocument();
  expect(screen.queryByText(message)).not.toBeInTheDocument();
});
