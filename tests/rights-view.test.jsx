import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { RightsView } from "../src/views/RightsView.jsx";
import { expectHeldWriteFocus, expectOneWriteFromOneTick } from "./helpers/busyWriteFocus.js";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";

const saidNow = () => [...document.querySelectorAll('[aria-live="polite"][aria-atomic="true"]')].map((line) => line.textContent).filter((text) => text.startsWith("No committee member could be notified"));

// Record 12758 area 11: Fern and Proxy both draw the Fern layout. These tests
// keep the plain surface with no workspace theme until area 15 removes it.
const plainLook = ({ children }) => <WorkspaceThemeContext.Provider value={null}>{children}</WorkspaceThemeContext.Provider>;
const renderPlain = (ui, options = {}) => render(ui, { wrapper: plainLook, ...options });

// Role-map UB-RGT-03, member half: data.stewardRequests has carried the
// member's own {id, lesson_id, status, created_at} rows since the loader
// shipped — the own-row SELECT grant deliberately exposes status — but the
// rights card rendered only the Request button, so a member who asked for a
// steward saw one toast and then no trace of the request anywhere in the app.
//
// The open lesson is the canonical selected one (fallbackData.rights.selected
// = "Section 7" → lesson id "section-7"), so every case below keys on that.
const LESSON = "section-7";

function renderRights(stewardRequests, { desktop = true, alt = false, lang = "en", onMessageSteward } = {}) {
  return renderPlain(
    <LanguageProvider lang={lang}>
      <RightsView
        data={fallbackData}
        desktop={desktop}
        alt={alt}
        onMessageSteward={onMessageSteward}
        stewardRequests={stewardRequests}
        onAssistant={vi.fn()}
        onSaveProgress={vi.fn().mockResolvedValue(undefined)}
        onRequestSteward={vi.fn().mockResolvedValue(undefined)}
      />
    </LanguageProvider>,
  );
}

const requestButton = () => screen.queryByRole("button", { name: "Request" });

async function withClipboard(writeText, run) {
  const before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    await run();
  } finally {
    if (before) Object.defineProperty(navigator, "clipboard", before);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
}

describe("script copy feedback", () => {
  it.each([
    [false, "en", "Copy the script", "Copy is blocked here — select the script text to copy it.", "Script copied"],
    [true, "es", "Copiar el guion", "No se pudo copiar — selecciona el texto del guion para copiarlo.", "Guion copiado"],
  ])("keeps refusal and retry feedback in the script card (alternate=%s, %s)", async (alt, lang, label, refusal, receipt) => {
    const write = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValue(undefined);
    await withClipboard(write, async () => {
      vi.useFakeTimers();
      try {
        renderRights([], { alt, lang });
        const button = screen.getByRole("button", { name: label });
        const card = within(button.closest(alt ? ".ug-script" : ".learn-say"));
        button.focus();
        await act(async () => { fireEvent.click(button); });
        expect(card.getByRole("alert")).toHaveTextContent(refusal);
        expect(screen.getAllByText(refusal)).toHaveLength(1);
        expect(button).toHaveFocus();
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
        expect(card.getByRole("alert")).toHaveTextContent(refusal);

        await act(async () => { fireEvent.click(button); });
        expect(card.getByText(receipt)).toHaveAttribute("aria-live", "polite");
        expect(card.queryByRole("alert")).not.toBeInTheDocument();
        expect(screen.getAllByText(receipt)).toHaveLength(1);
        expect(button).toHaveFocus();
        expect(write.mock.calls).toEqual([[fallbackData.rights.script], [fallbackData.rights.script]]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("does not replace the latest copy result when an older attempt finishes late", async () => {
    let refuse;
    const write = vi.fn().mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }))
      .mockResolvedValue(undefined);
    await withClipboard(write, async () => {
      renderRights([]);
      const button = screen.getByRole("button", { name: "Copy the script" });
      fireEvent.click(button);
      await act(async () => { fireEvent.click(button); });
      expect(screen.getByText("Script copied")).toBeInTheDocument();
      await act(async () => { refuse(new Error("first attempt blocked")); });
      expect(screen.getByText("Script copied")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /^Cards & majority/ }));
      expect(screen.queryByText("Script copied")).not.toBeInTheDocument();
    });
  });
});

describe("rights card steward-request status", () => {
  it("selects a desktop guide from the article list", () => {
    renderRights([], { desktop: true });
    const supervisorGuide = screen.getByRole("button", { name: /Supervisor questionsIf a supervisor asks about organizing/ });

    fireEvent.click(screen.getByRole("button", { name: "Read the guide" }));
    expect(supervisorGuide).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(supervisorGuide);
    expect(supervisorGuide).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps the Request button when the member has no request for this lesson", () => {
    renderRights([]);
    expect(requestButton()).toBeInTheDocument();
    expect(screen.queryByText("Request saved.")).not.toBeInTheDocument();
    expect(screen.queryByText("A committee member is on it.")).not.toBeInTheDocument();
  });

  it("replaces the button with the sent status while the request is still open", () => {
    renderRights([{ id: "req-1", lesson_id: LESSON, status: "requested", created_at: "2026-08-08T10:00:00Z" }]);
    expect(screen.getByText("Request saved.")).toBeInTheDocument();
    // The button must go, not merely be disabled: a second identical row is
    // exactly what the table has no dedupe against.
    expect(requestButton()).not.toBeInTheDocument();
  });

  it("confirms the saved request in Spanish without claiming that a steward got an alert", () => {
    renderRights([{ id: "req-1", lesson_id: LESSON, status: "requested" }], { lang: "es" });
    expect(screen.getByText("Solicitud guardada.")).toBeInTheDocument();
    expect(screen.queryByText(/recibió el aviso/)).not.toBeInTheDocument();
  });

  it("says a steward is on it once the request is acknowledged", () => {
    renderRights([{ id: "req-1", lesson_id: LESSON, status: "acknowledged", created_at: "2026-08-08T10:00:00Z" }]);
    expect(screen.getByText("A committee member is on it.")).toBeInTheDocument();
    expect(requestButton()).not.toBeInTheDocument();
  });

  it.each([
    [false, "en", "Sent Aug 8, 2026, 6:00 AM EDT", "Open Messages"],
    [true, "es", "Enviada el 8 ago 2026, 6:00 a. m. EDT", "Abrir Mensajes"],
  ])("shows when the request was sent and where to follow up (alt=%s, %s)", (alt, lang, sentAt, openMessages) => {
    const onMessageSteward = vi.fn();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-08-09T10:00:00.123Z"));
      renderRights([{ id: "req-1", lesson_id: LESSON, status: "requested", created_at: "2026-08-08T05:00:00.123456-05:00" }], { alt, lang, onMessageSteward });
      expect(screen.getByText(sentAt)).toHaveAttribute("datetime", "2026-08-08T10:00:00.123Z");
      fireEvent.click(screen.getByRole("button", { name: openMessages }));
      expect(onMessageSteward).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a request with a missing timestamp visible without time or follow-up", () => {
    const view = renderRights([{ id: "req-1", lesson_id: LESSON, status: "requested" }], { onMessageSteward: vi.fn() });
    expect(screen.getByText("Request saved.")).toBeVisible();
    expect(view.container.querySelector("time")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open Messages" })).not.toBeInTheDocument();
  });

  it("shows a future timestamp without offering an early follow-up", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-08-09T10:00:00Z"));
      renderRights([{ id: "req-1", lesson_id: LESSON, status: "requested", created_at: "2026-08-09T05:30:00.654321-05:00" }], { onMessageSteward: vi.fn() });
      expect(screen.getByText("Sent Aug 9, 2026, 6:30 AM EDT")).toHaveAttribute("datetime", "2026-08-09T10:30:00.654Z");
      expect(screen.queryByText(/A day or more has passed/)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Open Messages" })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["requested", "2026-08-09T09:00:00Z", true],
    ["acknowledged", "2026-08-07T09:00:00Z", true],
    ["requested", "not-a-date", false],
  ])("omits the follow-up for %s at %s", (status, created_at, hasTime) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-08-09T10:00:00Z"));
      const view = renderRights([{ id: "req-1", lesson_id: LESSON, status, created_at }], { onMessageSteward: vi.fn() });
      expect(Boolean(view.container.querySelector("time[datetime]"))).toBe(hasTime);
      expect(screen.queryByRole("button", { name: "Open Messages" })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  // #14158 (A5): before a member asks, the card says who will see the request.
  it("says who will see a request beside the Request button, in both languages and the alternate layout", () => {
    const english = renderRights([]);
    expect(screen.getByText(/Only the committee members who cover you see this request\./)).toBeInTheDocument();
    english.unmount();
    const spanish = renderRights([], { lang: "es" });
    expect(screen.getByText(/Solo ven esta solicitud quienes te tienen a su cargo como miembros del comité\./)).toBeInTheDocument();
    spanish.unmount();
    renderRights([], { alt: true });
    expect(screen.getAllByText("Only the committee members who cover you see this request.").length).toBeGreaterThan(0);
  });

  // #13794: a request whose notice reached nobody is not open. The card says
  // so, gives the words to say, and offers the request again.
  it("says no steward could be notified and offers the request again when the last one reached nobody", () => {
    renderRights([{ id: "req-1", lesson_id: LESSON, status: "requested", created_at: "2026-08-08T10:00:00Z", stewards_notified: 0 }]);
    expect(screen.getByText("No committee member could be notified about your last request.")).toBeInTheDocument();
    expect(screen.getByText(/Read the script out loud and ask for a coworker to be present; the employer may say no\./)).toBeInTheDocument();
    expect(screen.queryByText(/only after setting up two-step sign-in/)).not.toBeInTheDocument();
    expect(screen.queryByText("Request saved.")).not.toBeInTheDocument();
    // What to do in the meeting is said with it (#17086), in this layout and the alternate one below.
    expect(saidNow()).toEqual([expect.stringMatching(/^No committee member could be notified.*ask for a coworker to be present/)]);
    expect(requestButton()).toBeInTheDocument();
  });

  it("keeps a request that reached someone, or one made before the count existed, open", () => {
    renderRights([{ id: "req-1", lesson_id: LESSON, status: "requested", created_at: "2026-08-08T10:00:00Z", stewards_notified: 2 }]);
    expect(screen.getByText("Request saved.")).toBeInTheDocument();
    expect(screen.queryByText("No committee member could be notified about your last request.")).not.toBeInTheDocument();
  });

  it("says the same in Spanish and in the alternate layout", () => {
    const unreached = [{ id: "req-1", lesson_id: LESSON, status: "requested", created_at: "2026-08-08T10:00:00Z", stewards_notified: 0 }];
    const spanish = renderRights(unreached, { lang: "es" });
    expect(screen.getByText("No se pudo avisar de tu última solicitud a nadie con el rol de miembro del comité.")).toBeInTheDocument();
    spanish.unmount();
    renderRights(unreached, { alt: true });
    expect(screen.getAllByText("No committee member could be notified about your last request.").length).toBeGreaterThan(0);
    expect(saidNow()).toEqual([expect.stringMatching(/^No committee member could be notified.*ask for a coworker to be present/)]);
    expect(screen.queryByText(/only after setting up two-step sign-in/)).not.toBeInTheDocument();
  });

  it("returns the button once the request is closed — asking again is never blocked", () => {
    renderRights([{ id: "req-1", lesson_id: LESSON, status: "closed", created_at: "2026-08-08T10:00:00Z" }]);
    expect(requestButton()).toBeInTheDocument();
    expect(screen.queryByText("A committee member is on it.")).not.toBeInTheDocument();
  });

  it("reads the NEWEST row for the lesson, not the first one handed over", () => {
    // Deliberately out of order: an older open request must not outrank the
    // newer closed one, and vice versa.
    renderRights([
      { id: "req-old", lesson_id: LESSON, status: "requested", created_at: "2026-08-01T10:00:00Z" },
      { id: "req-new", lesson_id: LESSON, status: "closed", created_at: "2026-08-08T10:00:00Z" },
    ]);
    expect(requestButton()).toBeInTheDocument();
  });

  it("prefers a newer open request over an older closed one", () => {
    renderRights([
      { id: "req-old", lesson_id: LESSON, status: "closed", created_at: "2026-08-01T10:00:00Z" },
      { id: "req-new", lesson_id: LESSON, status: "acknowledged", created_at: "2026-08-08T10:00:00Z" },
    ]);
    expect(screen.getByText("A committee member is on it.")).toBeInTheDocument();
    expect(requestButton()).not.toBeInTheDocument();
  });

  it("never leaks another lesson's request into this card", () => {
    renderRights([{ id: "req-1", lesson_id: "supervisor-questions", status: "requested", created_at: "2026-08-08T10:00:00Z" }]);
    expect(requestButton()).toBeInTheDocument();
    expect(screen.queryByText("Request saved.")).not.toBeInTheDocument();
  });

  it("shows the same status on the phone walkthrough, where the card also lives", async () => {
    renderRights([{ id: "req-1", lesson_id: LESSON, status: "requested", created_at: "2026-08-08T10:00:00Z" }], { desktop: false });
    // The phone parks the steward card behind the lesson detail.
    fireEvent.click(screen.getByRole("button", { name: "Start the walkthrough" }));
    expect(await screen.findByText("Request saved.")).toBeInTheDocument();
    expect(requestButton()).not.toBeInTheDocument();
  });

  it("defaults to the button when the prop is absent entirely", () => {
    renderPlain(
      <LanguageProvider lang="en">
        <RightsView
          data={fallbackData}
          desktop
          onAssistant={vi.fn()}
          onSaveProgress={vi.fn().mockResolvedValue(undefined)}
          onRequestSteward={vi.fn().mockResolvedValue(undefined)}
        />
      </LanguageProvider>,
    );
    expect(requestButton()).toBeInTheDocument();
  });
});

// The app shell says once that a save failed (mutateWithOutcome), so the page only takes the step back.
it("takes a step back when it could not be saved", async () => {
  const data = structuredClone(fallbackData);
  data.rights.lessonRecords.find(item => item.label === "Section 7").completedSteps = [];
  const save = vi.fn().mockRejectedValue(new Error("offline"));
  render(<LanguageProvider lang="en"><RightsView data={data} desktop onSaveProgress={save} onRequestSteward={vi.fn()} /></LanguageProvider>);
  await act(async () => { fireEvent.click(document.querySelector(".learn-step")); });
  expect(save).toHaveBeenCalledTimes(1);
  expect(document.querySelector(".learn-step")).toHaveAttribute("aria-pressed", "false");
});

it("reconciles a changed successful progress snapshot without overwriting a pending optimistic save", async () => {
  let resolveSave;
  const saving = new Promise(resolve => { resolveSave = resolve; });
  const initial = structuredClone(fallbackData);
  const record = initial.rights.lessonRecords.find(item => item.label === initial.rights.selected);
  record.completedSteps = [];
  const save = vi.fn(() => saving);
  const element = data => <LanguageProvider lang="en"><RightsView data={data} desktop onSaveProgress={save} onRequestSteward={vi.fn()} /></LanguageProvider>;
  const rendered = renderPlain(element(initial));
  const step = document.querySelector(".learn-step");
  fireEvent.click(step);
  expect(step).toHaveAttribute("aria-pressed", "true");
  rendered.rerender(element(structuredClone(initial)));
  expect(step).toHaveAttribute("aria-pressed", "true");
  const updated = structuredClone(initial);
  updated.rights.lessonRecords.find(item => item.label === updated.rights.selected).completedSteps = [0];
  rendered.rerender(element(updated));
  await act(async () => resolveSave());
  expect(step).toHaveAttribute("aria-pressed", "true");
  rendered.rerender(element(initial));
  expect(step).toHaveAttribute("aria-pressed", "false");
});

it("rolls back only the failed step while a later in-flight toggle stays pressed", async () => {
  const pending = [];
  const save = vi.fn(() => new Promise((resolve, reject) => {
    pending.push({ resolve, reject });
  }));
  const data = structuredClone(fallbackData);
  data.rights.lessonRecords.find(item => item.label === "Section 7").completedSteps = [];
  const element = rightsData => (
    <LanguageProvider lang="en">
      <RightsView data={rightsData} desktop onSaveProgress={save} onRequestSteward={vi.fn()} />
    </LanguageProvider>
  );
  const rendered = renderPlain(element(data));
  const steps = document.querySelectorAll(".learn-step");
  fireEvent.click(steps[0]);
  fireEvent.click(steps[1]);
  expect(steps[0]).toHaveAttribute("aria-pressed", "true");
  expect(steps[1]).toHaveAttribute("aria-pressed", "true");
  await act(async () => pending[0].reject(new Error("first step save failed")));
  expect(steps[0]).toHaveAttribute("aria-pressed", "false");
  expect(steps[1]).toHaveAttribute("aria-pressed", "true");
  const updated = structuredClone(data);
  updated.rights.lessonRecords.find(item => item.label === "Section 7").completedSteps = [1];
  rendered.rerender(element(updated));
  expect(steps[1]).toHaveAttribute("aria-pressed", "true");
  await act(async () => pending[1].resolve());
  expect(steps[0]).toHaveAttribute("aria-pressed", "false");
  expect(steps[1]).toHaveAttribute("aria-pressed", "true");
});

it("keeps a different lesson's progress when an older lesson save fails after switching", async () => {
  let rejectSave;
  const saving = new Promise((_resolve, reject) => { rejectSave = reject; });
  const data = structuredClone(fallbackData);
  data.rights.lessonRecords.find(item => item.label === "Section 7").completedSteps = [];
  data.rights.lessonRecords.find(item => item.label === "Supervisor questions").completedSteps = [1];
  renderPlain(<LanguageProvider lang="en"><RightsView data={data} desktop onSaveProgress={() => saving} onRequestSteward={vi.fn()} /></LanguageProvider>);
  fireEvent.click(document.querySelector(".learn-step"));
  fireEvent.click(screen.getByRole("button", { name: /Supervisor questionsIf a supervisor asks about organizing/ }));
  expect(document.querySelectorAll(".learn-step")[0]).toHaveAttribute("aria-pressed", "false");
  expect(document.querySelectorAll(".learn-step")[1]).toHaveAttribute("aria-pressed", "true");
  await act(async () => rejectSave(new Error("older lesson save failed")));
  expect(document.querySelectorAll(".learn-step")[0]).toHaveAttribute("aria-pressed", "false");
  expect(document.querySelectorAll(".learn-step")[1]).toHaveAttribute("aria-pressed", "true");
});

// A11Y-UG-LEARN-BACK-CHEVRON-ACCESSIBLE-NAME-20260920: the phone
// walkthrough's back control spelled its chevron as a text node inside the
// button, so its accessible name was "‹ Learn" — a screen reader announced the
// decorative single left-pointing angle quotation mark as part of the control's
// name in both languages. The glyph belongs to sight only.
describe("phone walkthrough back control", () => {
  function openWalkthrough(lang) {
    renderPlain(
      <LanguageProvider lang={lang}>
        <RightsView
          data={fallbackData}
          desktop={false}
          onAssistant={vi.fn()}
          onSaveProgress={vi.fn().mockResolvedValue(undefined)}
          onRequestSteward={vi.fn().mockResolvedValue(undefined)}
        />
      </LanguageProvider>,
    );
    const back = document.querySelector("button.learn-back");
    if (!back) fireEvent.click(document.querySelector(".learn-hero__cta"));
    return document.querySelector("button.learn-back");
  }

  it("names the back control with the destination alone in English", () => {
    const back = openWalkthrough("en");
    expect(back).toHaveAccessibleName("Organizing rights");
    expect(screen.getByRole("button", { name: "Organizing rights" })).toBe(back);
    // The chevron still shows, hidden from the accessibility tree.
    expect(back.textContent).toContain("‹");
    expect(back.querySelector("[aria-hidden='true']").textContent).toContain("‹");
  });

  it("names the back control with the destination alone in Spanish", () => {
    const back = openWalkthrough("es");
    expect(back).toHaveAccessibleName("Derechos de organización");
    expect(back.textContent).toContain("‹");
  });
});

// Union Ground: the rollback was silent, so a worker whose step never saved
// saw the checkbox spring back with no reason. The view now says so.
it("puts the step back when it could not be saved; the page shell says why", async () => {
  const data = structuredClone(fallbackData);
  data.rights.lessonRecords.find(item => item.label === "Section 7").completedSteps = [];
  const save = vi.fn().mockRejectedValue(new Error("offline"));
  render(<LanguageProvider lang="en"><RightsView data={data} desktop onSaveProgress={save} onRequestSteward={vi.fn()} /></LanguageProvider>);
  await act(async () => { fireEvent.click(document.querySelector(".learn-step")); });
  await waitFor(() => expect(document.querySelector(".learn-step")).toHaveAttribute("aria-pressed", "false"));
});

it("teaches organizing rights, never grievance-era doctrine, from the demo data", () => {
  renderRights([], { desktop: true });
  for (const label of ["Section 7", "Supervisor questions", "Cards & majority", "Captive meeting", "Retaliation"]) {
    expect(screen.getAllByText(label).length).toBeGreaterThan(0);
  }
  expect(document.body.textContent).not.toMatch(/Weingarten|Loudermill/);
});


// Record 8435: Request keeps focus while the steward request is sent, and a
// second activation in the same tick sends no second request.
describe("steward request while it is sent", () => {
  const mount = (onRequestSteward) => renderPlain(
    <LanguageProvider lang="en">
      <RightsView data={fallbackData} desktop stewardRequests={[]} onAssistant={vi.fn()} onSaveProgress={vi.fn().mockResolvedValue(undefined)} onRequestSteward={onRequestSteward} />
    </LanguageProvider>,
  );

  it("keeps Request focused while the request is sent, and requests once", async () => {
    const onRequestSteward = vi.fn(async () => undefined);
    mount(onRequestSteward);
    await expectHeldWriteFocus(onRequestSteward, requestButton());
    expect(onRequestSteward).toHaveBeenCalledExactlyOnceWith(LESSON);
  });

  it("requests once when Request is activated twice in one tick", async () => {
    const onRequestSteward = vi.fn(async () => undefined);
    mount(onRequestSteward);
    const request = requestButton();
    await expectOneWriteFromOneTick(onRequestSteward, [() => fireEvent.click(request), () => fireEvent.click(request)]);
  });
});

// #9595 (D2-9): with no steward named for the reader, the card beside the
// disciplinary-meeting script promised "your steward is pinged instantly" and
// offered Request, which saves a row only steward accounts can read.
describe("Organizing rights with no steward named (#9595)", () => {
  function renderNoSteward({ lang = "en", alt = false, presence = "none", desktop = true } = {}) {
    return renderPlain(
      <LanguageProvider lang={lang}>
        <RightsView
          alt={alt}
          data={fallbackData}
          desktop={desktop}
          stewardPresence={presence}
          stewardRequests={[]}
          onAssistant={vi.fn()}
          onMessageSteward={vi.fn()}
          onSaveProgress={vi.fn().mockResolvedValue(undefined)}
          onRequestSteward={vi.fn().mockResolvedValue(undefined)}
        />
      </LanguageProvider>,
    );
  }

  it("says the same in Spanish", () => {
    renderNoSteward({ lang: "es" });
    expect(screen.queryByText(/recibe el aviso al instante/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Solicitar" })).not.toBeInTheDocument();
    expect(screen.getByText("Todavía no se ha nombrado a nadie como miembro del comité para tu campaña.")).toBeInTheDocument();
  });

  it("keeps the phone walkthrough's card honest too", () => {
    renderNoSteward({ desktop: false });
    fireEvent.click(screen.getByRole("button", { name: "Start the walkthrough" }));
    expect(screen.getByText("No committee member is named for your campaign yet.")).toBeInTheDocument();
    expect(requestButton()).not.toBeInTheDocument();
  });


  it("says the only-steward line in Spanish", () => {
    renderNoSteward({ presence: "only-self", lang: "es" });
    expect(screen.getByText("No hay otra persona nombrada como miembro del comité en tu campaña con quien comunicarte.")).toBeInTheDocument();
    expect(screen.queryByText(/No tienes que responder/)).not.toBeInTheDocument();
  });

  // A named or unknown steward keeps Request and the meeting guidance.
  it("keeps Request with meeting guidance when a steward is named or unknown", () => {
    for (const presence of ["named", "unknown"]) {
      const view = renderPlain(
        <LanguageProvider lang="en">
          <RightsView data={fallbackData} desktop stewardPresence={presence} stewardRequests={[]} onAssistant={vi.fn()} onSaveProgress={vi.fn()} onRequestSteward={vi.fn()} />
        </LanguageProvider>,
      );
      expect(requestButton(), presence).toBeInTheDocument();
      expect(screen.getByText(/use the script to ask for a coworker to be present/), presence).toBeInTheDocument();
      expect(screen.queryByText(/No committee member is named/), presence).not.toBeInTheDocument();
      view.unmount();
    }
  });
  // #11078 (#11065): paused stewards are on the roster but none can
  // read this member's request (two-step sign-in, unit), so nothing promises one.
  it.each([
    ["en", "Your campaign's committee members can't see requests yet.", /only after setting up two-step sign-in, and only for the workers they cover/],
    ["es", "Quienes son miembros del comité en tu campaña todavía no pueden ver las solicitudes.", /solo después de activar el inicio de sesión en dos pasos, y solo de los trabajadores a su cargo/],
  ])("says honestly in %s that paused stewards cannot see a request", (lang, title, how) => {
    renderNoSteward({ presence: "paused", lang });
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByText(how)).toBeInTheDocument();
    expect(requestButton()).not.toBeInTheDocument();
    expect(screen.queryByText(/pinged instantly|recibe el aviso al instante/)).not.toBeInTheDocument();
  });
});
