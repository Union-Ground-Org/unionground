// REQ-UG-WEEKLY-QUESTION-PRIORITY-AND-WEIGHTED-DRAW-20261001 and
// REQ-UG-LIVE-POLL-SCHEDULED-OPEN-CLOSE-20261001: the staff controls say
// what the server will do — the selection rule, the priority slot, the draw
// seed, and whether a scheduled poll opens and closes on its own.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";

afterEach(cleanup);

const AUTO = "features.engagement_voice.live_poll_auto_open_close";
const scheduledPoll = {
  id: "poll-scheduled", title: "Contract vote", state: "scheduled", voteCount: 0,
  opensAt: "2026-10-05T14:00:00Z", closesAt: "2026-10-05T16:00:00Z", attendance: {}, results: [],
};

function client({ switches = {}, weekly = {}, configError = null, publishError = null, poll = scheduledPoll, transitionError = null } = {}) {
  return {
    rpc: vi.fn(async (name) => {
      if (name === "get_staff_engagement_snapshot") return { data: { surveys: [], livePolls: [poll], pulsePrompts: [], channels: [], members: [], presence: { online: 0 }, delivery: {} }, error: null };
      if (name === "transition_organization_live_poll") {
        if (transitionError instanceof Error || transitionError instanceof DOMException) throw transitionError;
        return { data: null, error: transitionError };
      }
      if (name === "get_member_organization_configuration") return configError ? { data: null, error: configError } : { data: { switches }, error: null };
      if (name === "get_weekly_question_selection_workspace") return { data: { policy: {}, items: [], ...weekly }, error: null };
      if (name === "publish_weekly_poll_question") {
        if (publishError instanceof Error) throw publishError;
        return { data: null, error: publishError };
      }
      return { data: {}, error: null };
    }),
  };
}

describe("live poll schedule line", () => {
  it("states when a scheduled poll opens and closes on its own", async () => {
    render(<StaffEngagement client={client({ switches: { [AUTO]: true } })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Live polls" }));
    expect(await screen.findByText(/Opens automatically .* Closes automatically/)).toBeInTheDocument();
  });

  it("says the poll is manual when the organization turned scheduling off", async () => {
    render(<StaffEngagement client={client({ switches: { [AUTO]: false } })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Live polls" }));
    expect(await screen.findByText(catalogue.en["engagement.pollScheduleManual"])).toBeInTheDocument();
    expect(screen.queryByText(/Opens automatically/)).toBeNull();
  });

  it("keeps the registered default (on) when the configuration cannot be read", async () => {
    render(<StaffEngagement client={client({ configError: { code: "42501", message: "denied" } })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Live polls" }));
    expect(await screen.findByText(/Opens automatically/)).toBeInTheDocument();
  });
});

describe.each(["en", "es"])("live poll action feedback (%s)", (lang) => {
  const copy = catalogue[lang];
  const stateRefusal = lang === "en"
    ? "This action isn’t available for the poll’s current status. Reload the page to see your options."
    : "Esta acción no está disponible para el estado actual de la votación. Recarga la página para ver tus opciones.";
  const unavailable = lang === "en"
    ? "This poll is unavailable. Reload the page to see the current polls."
    : "Esta votación no está disponible. Recarga la página para ver las votaciones actuales.";
  const unconfirmed = lang === "en"
    ? "We couldn’t confirm the poll update. Reload the page and check its status before trying again."
    : "No pudimos confirmar la actualización de la votación. Recarga la página y comprueba su estado antes de volver a intentarlo.";
  const access = lang === "en"
    ? "You don’t have access to update this poll. Check your sign-in and access before trying again."
    : "No tienes acceso para actualizar esta votación. Comprueba tu sesión y tus permisos antes de volver a intentarlo.";

  it.each([
    ["draft", "schedule", { code: "55000", message: "poll is not a draft" }, stateRefusal],
    ["scheduled", "open", { code: "55000", message: "poll cannot be opened" }, stateRefusal],
    ["open", "close", { code: "55000", message: "poll is not open" }, stateRefusal],
    ["scheduled", "cancel", { code: "55000", message: "poll cannot be cancelled" }, stateRefusal],
    ["scheduled", "open", { code: "P0002", message: "not found" }, unavailable],
    ["scheduled", "open", { code: "", message: "TypeError: Failed to fetch" }, unconfirmed],
    ["scheduled", "open", new DOMException("Request timed out", "TimeoutError"), unconfirmed],
    ["scheduled", "open", { code: "42501", message: "not authorized" }, access],
    ["scheduled", "open", { code: "42501", message: "active organization membership required" }, access],
    ["scheduled", "open", { code: "42501", message: "mfa required" }, copy["coordination.noticeMfaRequired"]],
    ["scheduled", "open", { code: "PT429", message: "too many requests" }, copy["engagement.pollUpdateFailed"]],
    ["scheduled", "open", { code: "XX000", message: "internal error" }, copy["engagement.pollUpdateFailed"]],
  ])("reports the result of %s / %s (%#) on the poll card", async (state, action, transitionError, expected) => {
    const api = client({ poll: { ...scheduledPoll, state }, transitionError });
    render(<LanguageProvider lang={lang}><StaffEngagement client={api} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: copy["engagement.livePolls"] }));
    const heading = await screen.findByRole("heading", { name: scheduledPoll.title });
    const card = within(heading.closest("article"));
    fireEvent.click(card.getByRole("button", { name: copy[`engagement.action.${action}`] }));
    expect(await card.findByRole("alert")).toHaveTextContent(expected);
    expect(card.queryByText(copy[`engagement.notice.${action}`])).not.toBeInTheDocument();
    expect(api.rpc).toHaveBeenCalledWith("transition_organization_live_poll", { p_poll_id: scheduledPoll.id, p_action: action });
  });
});

describe("weekly selection rule and priority slot", () => {
  it("shows the priority slot state and the recorded draw seed", async () => {
    render(<StaffEngagement client={client({ weekly: {
      prioritySlot: false,
      policy: { enabled: true, priority_rule: "weighted_random", last_result: { selectedCount: 1, poolCount: 4, rule: "weighted_random", seed: "seed-1234" } },
    } })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Weekly pool" }));
    expect(await screen.findByText(/Draw seed seed-1234/)).toBeInTheDocument();
    expect(screen.getByText(catalogue.en["engagement.prioritySlotOff"])).toBeInTheDocument();
    expect(screen.getByLabelText("Selection rule")).toHaveValue("weighted_random");
  });

  it("loads a saved support ranking and explains it", async () => {
    render(<StaffEngagement client={client({ weekly: { prioritySlot: true, policy: { enabled: true, priority_rule: "support_then_oldest" } } })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Weekly pool" }));
    expect(await screen.findByLabelText("Selection rule")).toHaveValue("support_then_oldest");
    expect(screen.getByText(catalogue.en["engagement.priorityHelp"])).toBeInTheDocument();
    expect(screen.getByText(catalogue.en["engagement.prioritySlotOn"])).toBeInTheDocument();
  });
});

describe.each(["en", "es"])("weekly question publication (%s)", (lang) => {
  const labels = catalogue[lang];
  const range = labels["engagement.privacyFloorRange"].replace("{min}", "3").replace("{max}", "50");
  const question = {
    id: "weekly-fixture", body: "Which meeting time works for our chapter?",
    options: ["Morning", "Evening"], editorialState: "submitted", weekStart: "2026-11-23", score: 4,
  };
  const publishRpc = "publish_weekly_poll_question";

  async function openWeekly(publishError) {
    const api = client({ weekly: { items: [question] }, publishError });
    render(<LanguageProvider lang={lang}><StaffEngagement client={api} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: labels["engagement.weeklyPool"] }));
    const heading = await screen.findByRole("heading", { name: question.body });
    const card = within(heading.closest("article"));
    return {
      card, api,
      floor: card.getByRole("spinbutton", { name: labels["engagement.publicationPrivacy"] }),
      note: card.getByRole("textbox", { name: labels["engagement.editorialNoteOptional"] }),
      publish: card.getByRole("button", { name: labels["engagement.publish"] }),
    };
  }

  // #9530: the week start is a stored calendar day. It reads in the app's one
  // date style with its year, not the browser's numeric 11/23/2026.
  it("names the week in the shared date style with its year", async () => {
    const { card } = await openWeekly();
    const week = { en: "Week of Nov 23, 2026 · 4 supports", es: "Semana del 23 nov 2026 · 4 apoyos" }[lang];
    expect(card.getByText(week)).toHaveClass("eng-kicker");
  });

  it("states the range first and retains an invalid privacy draft without sending", async () => {
    const { card, api, floor, note, publish } = await openWeekly();
    expect.soft(floor).toHaveAccessibleDescription(range);
    fireEvent.change(note, { target: { value: "Fictional editorial draft" } });
    for (const value of ["51", "0", "3.5", ""]) {
      fireEvent.change(floor, { target: { value } });
      fireEvent.click(publish);
      expect.soft(card.queryByRole("alert")).toHaveTextContent(range);
      expect.soft(floor).toHaveAttribute("aria-invalid", "true");
      expect.soft(floor.value).toBe(value);
      expect.soft(note).toHaveValue("Fictional editorial draft");
      expect.soft(api.rpc).not.toHaveBeenCalledWith(publishRpc, expect.anything());
    }
  });

  it("sends the unchanged publish arguments for both valid endpoints", async () => {
    const { card, api, floor, publish } = await openWeekly();
    for (const value of [3, 50]) {
      fireEvent.change(floor, { target: { value: String(value) } });
      fireEvent.click(publish);
      await waitFor(() => expect(api.rpc).toHaveBeenCalledWith(publishRpc, {
        p_question_id: question.id, p_privacy_min_responses: value,
      }));
      await waitFor(() => expect(publish).toBeEnabled());
      expect(card.queryByRole("alert")).not.toBeInTheDocument();
    }
  });

  it.each([
    ["privacy floor", { code: "22023", message: "privacy floor must be between 3 and 50" }, range],
    ["two-step verification", { code: "42501", message: "authentication required" }, labels["rpcError.authenticationRequired"]],
    ["lost reply", new TypeError("Failed to fetch"), labels["offline.unconfirmed"]],
    ["unknown refusal", { code: "P0001", message: "internal table error" }, labels["engagement.weeklyUpdateFailed"]],
  ])("shows the %s failure on its card and retains the draft", async (_case, error, message) => {
    const { card, floor, note, publish } = await openWeekly(error);
    fireEvent.change(floor, { target: { value: "7" } });
    fireEvent.change(note, { target: { value: "Fictional editorial draft" } });
    fireEvent.click(publish);
    expect(await card.findByRole("alert")).toHaveTextContent(message);
    expect(note).toHaveValue("Fictional editorial draft");
    expect(floor).toHaveValue(7);
    expect(screen.queryByText("internal table error")).not.toBeInTheDocument();
  });
});
