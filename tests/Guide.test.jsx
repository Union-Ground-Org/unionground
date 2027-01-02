import axe from "axe-core";
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { createSessionGuard } from "../src/lib/sessionGuard.js";
import { requestGuideReply } from "../src/lib/guideApi.js";
import { mutationFailureNotice } from "../src/App.jsx";
import { Assistant, DemoWelcome, GuidedTour, PreviewGuide } from "../src/components/FloatingControls.jsx";
import { Dialog } from "../src/components/Dialog.jsx";

// #7462: the sources under an answer are a labelled list, one row per source
// (its title, then the article it cites).
const sourceRows = (label = "Sources") => within(screen.getByRole("list", { name: label })).getAllByRole("listitem")
  .map((item) => [...item.children].map((part) => part.textContent));

it.each(["en", "es"])("the surrounding Compass failure toast also stays localized (%s)", lang => {
  const translate = key => t(lang, key);
  const paused = Object.assign(new Error("Private raw provider text"), { code: "compass_paused" });
  expect(mutationFailureNotice(translate, paused, "guide.errorAnswer")).toBe(t(lang, "compass.pausedNotice"));
  expect(mutationFailureNotice(translate, new Error("Private raw provider text"), "guide.errorAnswer")).toBe(t(lang, "guide.errorAnswer"));
  const withheld = Object.assign(new Error("Private raw provider text"), { code: "question_withheld" });
  expect(mutationFailureNotice(translate, withheld, "guide.errorAnswer")).toBe(t(lang, "guide.errorQuestionWithheld"));
});

describe("demo welcome", () => {
  it("names the fictional member as a compact banner with one way in", () => {
    // The tour CTA left onboarding (the six-step
    // overlay was clunky as a first-minute interruption) — the tour stays
    // reachable from the preview guide, pinned below.
    const explore = vi.fn();
    render(<DemoWelcome memberName="Darnell Foster" onExplore={explore} />);

    expect(screen.getByRole("dialog", { name: "Welcome to your Union Ground demo" })).toHaveTextContent("Darnell Foster");
    expect(document.querySelector(".demo-welcome--banner")).not.toBeNull();
    // This edition publishes no support mailbox, so the banner names none.
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Take the 2-minute tour" })).toBeNull();
    const start = screen.getByRole("button", { name: "Explore on my own" });
    expect(start).toHaveFocus();
    fireEvent.click(start);
    expect(explore).toHaveBeenCalledOnce();
  });

  it("lets Escape choose free exploration", () => {
    const explore = vi.fn();
    render(<DemoWelcome memberName="Darnell Foster" onExplore={explore} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(explore).toHaveBeenCalledOnce();
  });

  it("describes fixture previews as browser-session state", () => {
    render(<DemoWelcome memberName="Darnell Foster" inSession onExplore={vi.fn()} />);
    expect(screen.getByRole("dialog")).toHaveTextContent("An in-session preview");
    expect(screen.getByRole("dialog")).toHaveTextContent("Changes stay in this browser tab");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("sharing this demo workspace");
  });
});

describe("preview guide", () => {
  it.each([
    ["en", "Choose Open beside an activity to try it.", "See upcoming meetings and RSVP", "Open"],
    ["es", "Elige Abrir junto a una actividad para probarla.", "Consulta las próximas reuniones y confirma tu asistencia", "Abrir"],
  ])("points demo visitors to the activity shortcuts in %s", (lang, instruction, activity, open) => {
    const navigate = vi.fn();
    render(<LanguageProvider lang={lang}>
      <PreviewGuide onClose={vi.fn()} onNavigate={navigate} onStartTour={vi.fn()} />
    </LanguageProvider>);

    const guide = within(screen.getByRole("dialog"));
    expect(guide.getByText(instruction)).toBeVisible();
    const eventsRow = guide.getByText(activity).parentElement;
    fireEvent.click(within(eventsRow).getByRole("button", { name: open }));
    expect(navigate).toHaveBeenCalledExactlyOnceWith("events", "/m/events");
  });

  it("shows the selected role’s description and initials", () => {
    const startTour = vi.fn();
    render(<PreviewGuide onClose={vi.fn()} onNavigate={vi.fn()} onStartTour={startTour} />);

    const steward = screen.getByRole("button", { name: "Sam Okafor · Committee" });
    fireEvent.click(steward);
    expect(steward).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("About Sam Okafor · Committee")).toBeInTheDocument();
    expect(document.querySelector(".guide-avatar")).toHaveTextContent("SO");
    expect(screen.getByText(/Committee leads follow up with coworkers/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "▶ Watch this in the guided tour" }));
    expect(startTour).toHaveBeenCalledOnce();
  });

  it("names the actual role switch in the Spanish guide", () => {
    render(<LanguageProvider lang="es">
      <PreviewGuide onClose={vi.fn()} onNavigate={vi.fn()} onStartTour={vi.fn()} />
    </LanguageProvider>);
    expect(screen.getByText("Para usar estas herramientas, cierra la guía y elige Cambiar de rol.")).toBeVisible();
  });

  it("honors its modal contract: focus lands inside and Escape closes", () => {
    // aria-modal was declared without isolation until the phone chip made
    // this dialog the tour's front door — now focus starts on the close
    // control and Escape actually closes.
    const close = vi.fn();
    render(<PreviewGuide onClose={close} onNavigate={vi.fn()} onStartTour={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("offers exactly the five staff-plane personas in switcher order — no guest, one chair", () => {
    render(<PreviewGuide onClose={vi.fn()} onNavigate={vi.fn()} onStartTour={vi.fn()} />);
    const personaButtons = [...document.querySelectorAll(".persona-list button")].map((el) => el.textContent);
    expect(personaButtons).toEqual([
      "Sam Okafor · Committee",
      "Jordan Patel · Campaign lead",
      "Avery Nguyen · Advisor",
      "Alex Rivera · Admin",
      "Taylor Morgan · Campaign chair",
    ]);
    // Riley Brooks was a roster invention: no guest plane or role exists.
    expect(screen.queryByText(/Riley Brooks/)).toBeNull();
    // Alex Rivera is the Admin, not a second chair beside Taylor Morgan.
    expect(personaButtons.filter((label) => /Campaign chair/.test(label))).toHaveLength(1);
  });

  it("paints each persona dot through a modifier named for its tone, never through the shared base", () => {
    render(<PreviewGuide onClose={vi.fn()} onNavigate={vi.fn()} onStartTour={vi.fn()} />);
    const tones = [...document.querySelectorAll(".persona-list .dot")]
      .map((dot) => [...dot.classList].find((name) => name.startsWith("dot--")).slice("dot--".length));
    expect(tones).toHaveLength(5);
    const css = readFileSync("src/styles.css", "utf8");
    const modifiers = [...css.matchAll(/(?<=^|\})\s*\.dot--([a-z]+)\s*\{([^}]*)\}/gm)];
    // Both directions: every rendered tone has its own painted rule, and no rule exists for a tone no persona renders.
    expect(modifiers.map(([, tone]) => tone).sort()).toEqual([...new Set(tones)].sort());
    for (const [, tone, body] of modifiers) expect(body, tone).toMatch(/\bbackground\s*:/);
    const base = [...css.matchAll(/(?<=^|\})\s*\.dot\s*\{([^}]*)\}/gm)].map(([, body]) => body);
    expect(base).toHaveLength(1);
    expect(base[0]).not.toMatch(/\b(background|color)\s*:/);
  });

  // UB-UNIONGROUND-DEMO-STRAIGHT-IN-ENTRY-RESTORED-20261107: the live SAMPLE
  // demo names its Tamarack persona accounts instead of the fixture cast.
  it("names the live demo's cast when castNames is given", () => {
    const castNames = { member: "Darnell Foster", steward: "Elena Cruz", coordinator: "Maya Thompson", regional_rep: "Andre Lewis", advisor: "Priya Shah", admin: "Rosa Martinez", vp: "Jordan Kim" };
    const castHats = Object.keys(castNames);
    render(<PreviewGuide castNames={castNames} castHats={castHats} onClose={vi.fn()} onNavigate={vi.fn()} onStartTour={vi.fn()} />);
    expect([...document.querySelectorAll(".persona-list button")].map((el) => el.textContent)).toEqual([
      "Elena Cruz · Committee",
      "Maya Thompson · Campaign lead",
      "Priya Shah · Advisor",
      "Rosa Martinez · Admin",
      "Jordan Kim · Campaign chair",
    ]);
    expect(document.querySelector(".guide-avatar").textContent).toBe("DF");
    expect(screen.getByText(/About Darnell Foster/)).toBeInTheDocument();
    expect(screen.queryByText(/Darnell Brooks|Sam Okafor/)).toBeNull();
  });
});

describe("guided tour", () => {
  it.each([
    ["en", "Next", "Log a workplace issue, update its stage and deadline, and keep private notes."],
    ["es", "Siguiente", "Registra un asunto laboral, actualiza su etapa y plazo, y guarda notas privadas."],
  ])("describes what a demo member can see on the Cases step (%s)", (lang, next, copy) => {
    const navigate = vi.fn();
    render(<LanguageProvider lang={lang}>
      <GuidedTour onClose={vi.fn()} onNavigate={navigate} />
    </LanguageProvider>);
    for (let step = 0; step < 2; step += 1) fireEvent.click(screen.getByRole("button", { name: next }));
    expect(navigate).toHaveBeenLastCalledWith("cases", "/m/cases");
    expect(screen.getByText(copy)).toBeVisible();
  });

  it("moves forward, backward, navigates, and finishes", () => {
    const navigate = vi.fn();
    const close = vi.fn();
    render(<GuidedTour onClose={close} onNavigate={navigate} />);

    expect(screen.getByRole("heading", { name: "Today" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(navigate).toHaveBeenLastCalledWith("messages", "/m/messages");
    expect(screen.getByRole("heading", { name: "Messages" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(navigate).toHaveBeenLastCalledWith("today", "/m");

    // Six steps since PR8 added Search: Today → … → Rights → Search.
    for (let step = 0; step < 4; step += 1) fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Rights" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(navigate).toHaveBeenLastCalledWith("search", "/m/search");
    expect(screen.getByRole("heading", { name: "Search" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Finish tour" }));
    expect(close).toHaveBeenCalledOnce();
  });

  it.each(["en", "es"])("focuses and describes every step, then returns to the guide opener (%s)", (lang) => {
    function Demo() {
      const [surface, setSurface] = useState(null);
      const [returnTo, setReturnTo] = useState(null);
      return (
        <>
          <button type="button" onClick={() => setSurface("guide")}>Open guide</button>
          {surface === "guide" && <PreviewGuide onClose={() => setSurface(null)} onNavigate={vi.fn()} onStartTour={(opener) => { setReturnTo(opener); setSurface("tour"); }} />}
          {surface === "tour" && <GuidedTour returnFocusTarget={returnTo} onClose={() => setSurface(null)} onNavigate={vi.fn()} />}
        </>
      );
    }
    render(<LanguageProvider lang={lang}><Demo /></LanguageProvider>);
    const opener = screen.getByRole("button", { name: "Open guide" });
    opener.focus();
    fireEvent.click(opener);
    const start = screen.getByRole("button", { name: `▶ ${t(lang, "guide.watchTour")}` });
    start.focus();
    fireEvent.click(start);
    for (const [index, [view, subject]] of [["today", "Today"], ["messages", "Messages"], ["issues", "Cases"], ["meetings", "Meetings"], ["rights", "Rights"], ["search", "Search"]].entries()) {
      const step = screen.getByRole("heading", { name: t(lang, `nav.${view}`) });
      expect(step).toHaveFocus();
      expect(step).toHaveAccessibleDescription(`${t(lang, "guide.stepEyebrow", { current: index + 1, total: 6 })} ${t(lang, `guide.tourCopy${subject}`)}`);
      if (index < 5) {
        const next = screen.getByRole("button", { name: t(lang, "guide.next") });
        next.focus();
        fireEvent.click(next);
      }
    }
    const finish = screen.getByRole("button", { name: t(lang, "guide.finishTour") });
    finish.focus();
    fireEvent.click(finish);
    expect(opener).toHaveFocus();
  });

  it("isolates the highlighted tour layer and closes on Escape", () => {
    const close = vi.fn();
    const target = document.createElement("div");
    target.className = "home-greet";
    target.getBoundingClientRect = () => ({ top: 80, left: 20, width: 320, height: 120, right: 340, bottom: 200, x: 20, y: 80, toJSON() {} });
    document.body.append(target);
    render(<GuidedTour onClose={close} onNavigate={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "Guided tour" })).toHaveAttribute("aria-modal", "true");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
    target.remove();
  });

  it("accepts Escape as soon as the tour heading gets focus", () => {
    const close = vi.fn();
    const escapeOnFocus = (event) => {
      if (event.target.matches(".tour-dialog h2")) {
        event.target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      }
    };
    document.addEventListener("focusin", escapeOnFocus);
    try {
      render(<GuidedTour onClose={close} onNavigate={vi.fn()} />);
      expect(close).toHaveBeenCalledOnce();
    } finally {
      document.removeEventListener("focusin", escapeOnFocus);
    }
  });

  it("leaves a covered tour open when Escape dismisses the dialog above it", () => {
    const closeTour = vi.fn();
    render(<GuidedTour onClose={closeTour} onNavigate={vi.fn()} />);
    const closeDialog = vi.fn();
    render(<Dialog title="Details" onClose={closeDialog}>Details body</Dialog>);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(closeTour).not.toHaveBeenCalled();
    fireEvent.transitionEnd(document.querySelector('.sg-detail-layer[data-state="closing"]'));
    expect(closeDialog).toHaveBeenCalledOnce();
  });
});

describe("509 Guide history", () => {
  const threads = [
    { id: "one", title: "First question", messages: [{ id: "one-a", role: "assistant", body: "First answer" }] },
    { id: "two", title: "Second question", messages: [{ id: "two-a", role: "assistant", body: "Second answer" }] },
  ];

  it("opens a persisted thread and starts a clean conversation", () => {
    render(<Assistant threads={threads} onClose={vi.fn()} onSend={vi.fn()} />);
    expect(screen.getByText("First answer")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open conversations" }));
    fireEvent.click(screen.getByRole("button", { name: "Second question" }));
    expect(screen.getByText("Second answer")).toBeInTheDocument();
    expect(screen.queryByText("First answer")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(screen.getByText(t("en", "compass.subtitle"))).toBeInTheDocument();
  });

  it("shows a translated failure and keeps the question for retry", async () => {
    // The alert used to paint submitError.message, so an untranslated
    // rate-limit sentence became the member's copy. The catalogue string is
    // the only thing the member may read here.
    render(<Assistant threads={[]} onClose={vi.fn()} onSend={vi.fn().mockRejectedValue(new Error("509 Guide limit reached. Try again later."))} />);
    const composer = screen.getByLabelText("Ask Union Ground Guide a question");
    fireEvent.change(composer, { target: { value: "Where is my case?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The Guide could not answer right now. Try again shortly.");
    expect(alert).not.toHaveTextContent("509 Guide limit reached");
    expect(composer).toHaveValue("Where is my case?");
  });

  for (const lang of ["en", "es"]) {
    it.each([
      ["role_rate_limit", "inbox.compassBriefFailure.roleLimit"],
      ["shared_rate_limit", "inbox.compassBriefFailure.sharedLimit"],
    ])(`explains a Compass hourly limit (%s, ${lang})`, async (code, key) => {
      const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code, error: "Private server text" }), { status: 429 }));
      vi.stubGlobal("fetch", fetch);
      try {
        const onSend = (question) => requestGuideReply({ access_token: "fixture" }, question);
        render(<LanguageProvider lang={lang}><Assistant threads={[]} onClose={vi.fn()} onSend={onSend} /></LanguageProvider>);
        const composer = screen.getByLabelText(t(lang, "compass.askAria"));
        const question = "When are my steward office hours?";
        fireEvent.change(composer, { target: { value: question } });
        fireEvent.click(screen.getByRole("button", { name: t(lang, "guide.send") }));
        expect(fetch).toHaveBeenCalledWith("/api/guide", expect.objectContaining({ body: JSON.stringify({ question }) }));
        expect(await screen.findByRole("alert")).toHaveTextContent(t(lang, key));
        expect(composer).toHaveValue(question);
        expect(composer).toBeEnabled();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it(`asks the worker to reword a withheld question instead of reporting an outage (${lang})`, async () => {
      const onSend = vi.fn().mockRejectedValue(Object.assign(new Error("Private server text"), { code: "question_withheld" }));
      render(<LanguageProvider lang={lang}><Assistant threads={[]} onClose={vi.fn()} onSend={onSend} /></LanguageProvider>);
      const composer = screen.getByLabelText(t(lang, "compass.askAria"));
      fireEvent.change(composer, { target: { value: "When are my steward office hours?" } });
      fireEvent.click(screen.getByRole("button", { name: t(lang, "guide.send") }));
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(t(lang, "guide.errorQuestionWithheld"));
      expect(alert).not.toHaveTextContent(t(lang, "guide.errorAnswer"));
      expect(alert).not.toHaveTextContent("Private server text");
      expect(composer).toHaveValue("When are my steward office hours?");
      expect(composer).toBeEnabled();
    });

    it(`holds a refused draft and disables all question entry while paused (${lang})`, async () => {
      const onSend = vi.fn().mockRejectedValue(Object.assign(new Error("Private server text"), { code: "compass_paused" }));
      const { unmount } = render(<LanguageProvider lang={lang}><Assistant threads={threads} onClose={vi.fn()} onSend={onSend} /></LanguageProvider>);
      const composer = screen.getByLabelText(t(lang, "compass.askAria"));
      fireEvent.change(composer, { target: { value: "My unsent question" } });
      fireEvent.click(screen.getByRole("button", { name: t(lang, "guide.send") }));
      await waitFor(() => expect(composer).toBeDisabled());
      expect(composer).toHaveValue("My unsent question");
      expect(screen.getByRole("status")).toHaveTextContent(t(lang, "compass.pausedNotice"));
      expect(screen.queryByText("Private server text")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: t(lang, "guide.send") })).toBeDisabled();
      for (const button of document.querySelectorAll(".compass-chips button")) expect(button).toBeDisabled();
      fireEvent.submit(composer.closest("form"));
      fireEvent.click(screen.getByRole("button", { name: t(lang, "guide.newChat") }));
      for (const button of document.querySelectorAll(".compass-starters button")) expect(button).toBeDisabled();
      expect(composer).toBeDisabled();
      expect(screen.getByRole("status")).toHaveTextContent(t(lang, "compass.pausedNotice"));
      fireEvent.submit(composer.closest("form"));
      expect(onSend).toHaveBeenCalledOnce();
      unmount();
      render(<LanguageProvider lang={lang}><Assistant onClose={vi.fn()} onSend={onSend} /></LanguageProvider>);
      expect(screen.getByLabelText(t(lang, "compass.askAria"))).toBeEnabled();
    });
  }

  // Every rejection reachable from onSend carries an English message nobody
  // translated: guideApi throws its own sentences, api/guide.js returns curated
  // gateway and rate-limit bodies, and an offline or CORS failure arrives as a
  // bare TypeError. None of them may reach the alert in either language.
  const rawSendFailures = [
    ["a dropped connection", new TypeError("Failed to fetch"), "Failed to fetch"],
    ["an expired session", new Error("Your session expired. Sign in again."), "Your session expired"],
    ["a provider rate limit", new Error("509 Guide limit reached. Try again later."), "509 Guide limit reached"],
  ];
  for (const lang of ["en", "es"]) {
    for (const [label, rejection, rawText] of rawSendFailures) {
      it(`shows only the catalogue sentence for ${label} under lang=${lang}`, async () => {
        render(
          <LanguageProvider lang={lang}>
            <Assistant threads={[]} onClose={vi.fn()} onSend={vi.fn().mockRejectedValue(rejection)} />
          </LanguageProvider>,
        );
        fireEvent.change(screen.getByLabelText(t(lang, "compass.askAria")), { target: { value: "Where is my case?" } });
        fireEvent.click(screen.getByRole("button", { name: t(lang, "guide.send") }));
        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent(t(lang, "guide.errorAnswerRetry"));
        expect(alert).not.toHaveTextContent(rawText);
      });
    }
  }

  it("uses the returned thread id for the next successful exchange", async () => {
    const onSend = vi.fn().mockResolvedValue("new-thread-id");
    render(<Assistant threads={[]} onClose={vi.fn()} onSend={onSend} />);
    const composer = screen.getByLabelText("Ask Union Ground Guide a question");

    fireEvent.change(composer, { target: { value: "First question" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(composer).toHaveValue(""));

    fireEvent.change(composer, { target: { value: "Second question" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2));
    expect(onSend.mock.calls[1][1]).toBe("new-thread-id");
  });
});

describe("Compass citations", () => {
  it("renders the cited sources under an assistant answer", () => {
    const threads = [{
      id: "t1",
      title: "discipline",
      messages: [{
        id: "m1",
        role: "assistant",
        body: "Article 12 requires just cause before discipline.",
        sources: [{ ref: "Contract · Article 12" }, { ref: "Knowledge base" }],
      }],
    }];
    render(<Assistant threads={threads} onClose={vi.fn()} onSend={vi.fn()} />);
    expect(sourceRows()).toEqual([["Contract · Article 12"], ["Knowledge base"]]);
    expect(screen.getByText("🧭 CITES ITS SOURCES")).toBeInTheDocument();
  });

  it("omits the sources line when an answer has no sources", () => {
    const threads = [{ id: "t2", title: "hi", messages: [{ id: "m2", role: "assistant", body: "Hello.", sources: [] }] }];
    render(<Assistant threads={threads} onClose={vi.fn()} onSend={vi.fn()} />);
    expect(screen.queryByText(/^Sources ·/)).not.toBeInTheDocument();
  });

  it("fills the composer from a starter chip", () => {
    render(<Assistant demo threads={[]} onClose={vi.fn()} onSend={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open the full Guide page" }));
    fireEvent.click(screen.getByRole("button", { name: "How do we report employer pressure?" }));
    expect(screen.getByLabelText("Ask Union Ground Guide a question")).toHaveValue("How do we report employer pressure?");
  });
});

// The optimistic echo: the sent question renders immediately as a user bubble
// with a thinking status, instead of the sheet sitting blank for the whole
// round-trip (the "commands sent don't show up" defect).
describe("Compass pending echo", () => {
  it("echoes the question and suppresses the empty state while onSend is unresolved", async () => {
    let resolveSend;
    const onSend = vi.fn(() => new Promise((resolve) => { resolveSend = resolve; }));
    render(<Assistant threads={[]} onClose={vi.fn()} onSend={onSend} />);
    const composer = screen.getByLabelText("Ask Union Ground Guide a question");
    fireEvent.change(composer, { target: { value: "Where is my case?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByText("Where is my case?")).toBeInTheDocument();
    expect(document.querySelector(".guide2-msg--pending")).not.toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("The Guide is thinking…");
    expect(screen.queryByText(/Ask me about portal tasks/)).not.toBeInTheDocument();
    resolveSend("t1");
    await waitFor(() => expect(document.querySelector(".guide2-msg--pending")).toBeNull());
  });

  it("drops the echo and keeps the draft when the send fails", async () => {
    const onSend = vi.fn().mockRejectedValue(new Error("boom"));
    render(<Assistant threads={[]} onClose={vi.fn()} onSend={onSend} />);
    const composer = screen.getByLabelText("Ask Union Ground Guide a question");
    fireEvent.change(composer, { target: { value: "Where is my case?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("alert");
    expect(document.querySelector(".guide2-msg--pending")).toBeNull();
    expect(composer).toHaveValue("Where is my case?");
    // The failed question is not shown as a bubble — only the composer has it.
    expect(screen.queryByText("Where is my case?")).not.toBeInTheDocument();
  });

  it("never renders the question twice when the saved copy lands", async () => {
    let resolveSend;
    const onSend = vi.fn(() => new Promise((resolve) => { resolveSend = resolve; }));
    const { rerender } = render(<Assistant threads={[]} onClose={vi.fn()} onSend={onSend} />);
    fireEvent.change(screen.getByLabelText("Ask Union Ground Guide a question"), { target: { value: "Where is my case?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    // The persisted exchange arrives (mutate's refresh) before the promise
    // resolves — the derived guard must keep the echo from doubling the
    // question in any interleaving.
    const saved = [{
      id: "t1",
      title: "Where is my case?",
      messages: [
        { id: "q1", role: "user", body: "Where is my case?" },
        { id: "a1", role: "assistant", body: "Answer." },
      ],
    }];
    rerender(<Assistant threads={saved} onClose={vi.fn()} onSend={onSend} />);
    resolveSend("t1");
    await waitFor(() => expect(screen.getByText("Answer.")).toBeInTheDocument());
    expect(document.querySelectorAll(".guide2-msg--user p")).toHaveLength(1);
  });
});


it.each([false, true, "paused"])("Assistant silently discards a superseded send; rejection=%s", async rejected => {
  const guard = createSessionGuard();
  guard.beginSession("member-a");
  const operation = guard.captureOperation("member-a");
  let resolveSend, rejectSend;
  const onSend = vi.fn(() => new Promise((resolve, reject) => { resolveSend = resolve; rejectSend = reject; }));
  render(<Assistant sessionOperation={operation} threads={[]} onClose={vi.fn()} onSend={onSend} />);
  const draft = screen.getByLabelText("Ask Union Ground Guide a question");
  fireEvent.change(draft, { target: { value: "An unfinished question" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(onSend).toHaveBeenCalledOnce();
  guard.beginSession("member-b");
  await act(async () => {
    if (rejected) rejectSend(Object.assign(new Error("Private old-session failure"), rejected === "paused" ? { code: "compass_paused" } : {}));
    else resolveSend("private-old-thread");
  });
  expect(screen.queryByText("Private old-session failure")).toBeNull();
  expect(draft).toHaveValue("An unfinished question");
  expect(draft).toBeEnabled();
  expect(document.querySelector(".guide2-msg--pending")).not.toBeNull();
});

describe("Compass search-only degraded reply", () => {
  const degradedRejection = () => Object.assign(new Error("Compass could not answer."), {
    code: "compass_degraded",
    degraded: "gateway_timeout",
    sources: [{ id: "kb:a", kind: "contract", title: "Article 12", ref: "Contract · Article 12" }, { id: "kb:b", kind: "faq", title: "Knowledge base", ref: "" }],
  });

  it.each(["new", "history"])("discards a late degraded reply after %s conversation navigation", async (destination) => {
    let rejectSend;
    const onSend = vi.fn(() => new Promise((_, reject) => { rejectSend = reject; }));
    const threads = destination === "history" ? [{ id: "first", title: "First thread", messages: [] }, { id: "other", title: "Other thread", messages: [] }] : [];
    render(<Assistant threads={threads} onClose={vi.fn()} onSend={onSend} />);
    fireEvent.change(screen.getByLabelText("Ask Union Ground Guide a question"), { target: { value: "Old question" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    if (destination === "new") fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    else {
      fireEvent.click(screen.getByRole("button", { name: t("en", "guide.openConversations") }));
      fireEvent.click(screen.getByRole("button", { name: "Other thread" }));
    }
    await act(async () => { rejectSend(degradedRejection()); });
    expect(document.querySelector(".guide2-msg--degraded")).toBeNull();
    expect(screen.queryByText("Old question", { selector: ".guide2-msg--user p" })).toBeNull();
  });

  for (const lang of ["en", "es"]) {
    it(`replaces an outage notice with a pause and refuses another retry (${lang})`, async () => {
      const onSend = vi.fn().mockRejectedValueOnce(degradedRejection())
        .mockRejectedValueOnce(Object.assign(new Error("Private provider text"), { code: "compass_paused" }));
      render(<LanguageProvider lang={lang}><Assistant threads={[]} onClose={vi.fn()} onSend={onSend} /></LanguageProvider>);
      const composer = screen.getByLabelText(t(lang, "compass.askAria"));
      fireEvent.change(composer, { target: { value: "What does Article 12 say?" } });
      fireEvent.click(screen.getByRole("button", { name: t(lang, "guide.send") }));
      await screen.findByText(t(lang, "guide.degradedNotice"));
      expect(composer).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: t(lang, "guide.send") }));
      await waitFor(() => expect(composer).toBeDisabled());
      expect(composer).toHaveValue("What does Article 12 say?");
      expect(screen.getByRole("status")).toHaveTextContent(t(lang, "compass.pausedNotice"));
      expect(screen.queryByText(t(lang, "guide.degradedNotice"))).not.toBeInTheDocument();
      expect(screen.queryByText("Private provider text")).not.toBeInTheDocument();
      fireEvent.submit(composer.closest("form"));
      expect(onSend).toHaveBeenCalledTimes(2);
    });

    it(`shows the notice and the verified sources as a status under lang=${lang}`, async () => {
      render(
        <LanguageProvider lang={lang}>
          <Assistant threads={[]} onClose={vi.fn()} onSend={vi.fn().mockRejectedValue(Object.assign(degradedRejection(), { scopeNotices: [t(lang, "compass.scope.local_fallback"), t(lang, "compass.scope.other_organization")] }))} />
        </LanguageProvider>,
      );
      const composer = screen.getByLabelText(t(lang, "compass.askAria"));
      fireEvent.change(composer, { target: { value: "What does Article 12 say?" } });
      fireEvent.click(screen.getByRole("button", { name: t(lang, "guide.send") }));
      const status = await screen.findByText(t(lang, "guide.degradedNotice"));
      expect(status.closest("article")).toHaveAttribute("role", "status");
      expect(screen.getByText(t(lang, "compass.scope.local_fallback"))).toBeInTheDocument();
      expect(screen.getByText(t(lang, "compass.scope.other_organization"))).toBeInTheDocument();
      expect(sourceRows(t(lang, "compass.sourcesLabel"))).toEqual([["Article 12"], ["Knowledge base"]]);
      expect(screen.getByText("What does Article 12 say?", { selector: ".guide2-msg--user p" })).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(document.querySelector(".assistant-empty")).toBeNull();
      expect(composer).toHaveValue("What does Article 12 say?");
    });
  }

  it("clears the degraded card on New chat and never renders one without sources", async () => {
    const onSend = vi.fn()
      .mockRejectedValueOnce(degradedRejection())
      .mockRejectedValueOnce(Object.assign(new Error("Compass could not answer."), { code: "compass_degraded", degraded: "gateway_unavailable", sources: [] }));
    render(<Assistant threads={[]} onClose={vi.fn()} onSend={onSend} />);
    const composer = screen.getByLabelText("Ask Union Ground Guide a question");
    fireEvent.change(composer, { target: { value: "First" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText(/The Guide can't reach its answer service/);
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(screen.queryByText(/The Guide can't reach its answer service/)).not.toBeInTheDocument();

    fireEvent.change(composer, { target: { value: "Second" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The Guide could not answer right now. Try again shortly.");
    expect(screen.queryByText(/The Guide can't reach its answer service/)).not.toBeInTheDocument();
  });
});

// A11Y-UNIONGROUND-COMPASS-ANSWER-READY-ANNOUNCEMENT-20261109: a finished
// answer needs its own polite status. The answer article and its source
// actions stay quiet, and a saved transcript does not announce on its own.
describe("Guide answer-ready announcement", () => {
  const article = { id: "kb:article-5", slug: "article-5", title: "Article 5" };
  const source = { id: "kb:article-5", kind: "faq", title: "How long do I have to file a grievance?", ref: "PREVIEW · Article 5" };
  const savedBody = "Saved answer that must stay quiet.";

  function harness(lang, { threads, onSend, ...props }) {
    return (
      <LanguageProvider lang={lang}>
        <Assistant threads={threads} onClose={vi.fn()} onSend={onSend} sourceArticles={[article]} onOpenSource={vi.fn()} {...props} />
      </LanguageProvider>
    );
  }

  const readyStatus = (lang) => {
    const node = screen.queryByText(t(lang, "compass.answerReady"));
    return node?.getAttribute("role") === "status" ? node : null;
  };

  async function ask(lang, composer, question) {
    composer.focus();
    fireEvent.change(composer, { target: { value: question } });
    fireEvent.submit(composer.closest("form"));
    expect(composer).toHaveFocus();
    expect(screen.getByText(t(lang, "compass.thinking"))).toHaveAttribute("role", "status");
    expect(readyStatus(lang)).toBeNull();
  }

  for (const lang of ["en", "es"]) {
    it(`announces one newly completed answer in ${lang} and keeps focus in the composer`, async () => {
      let resolveSend;
      const onSend = vi.fn(() => new Promise((resolve) => { resolveSend = resolve; }));
      const saved = [
        { id: "q-old", role: "user", body: "Saved question" },
        { id: "a-old", role: "assistant", body: savedBody, sources: [source] },
      ];
      const threads = [{ id: "t1", title: "Grievance timing", messages: saved }];
      const { rerender } = render(harness(lang, { threads, onSend }));
      expect(screen.getByText(savedBody)).toBeInTheDocument();
      expect(readyStatus(lang)).toBeNull();
      const composer = screen.getByRole("textbox", { name: t(lang, "compass.askAria") });
      const question = "How do we report employer pressure?";
      await ask(lang, composer, question);

      const answer = "File within 21 days.";
      const completed = [...saved, { id: "q-new", role: "user", body: question }, { id: "a-new", role: "assistant", body: answer, sources: [source] }];
      rerender(harness(lang, { threads: [{ id: "t1", title: "Grievance timing", messages: completed }], onSend }));
      expect(readyStatus(lang)).toBeNull();
      expect(screen.getByText(t(lang, "compass.thinking"))).toHaveAttribute("role", "status");
      await act(async () => { resolveSend("t1"); });

      const status = await screen.findByText(t(lang, "compass.answerReady"));
      expect(status).toHaveAttribute("role", "status");
      expect(screen.getAllByText(t(lang, "compass.answerReady"))).toHaveLength(1);
      expect(status).toHaveAttribute("aria-live", "polite");
      expect(status.textContent).toBe(t(lang, "compass.answerReady"));
      expect(status.textContent).not.toContain(answer);
      expect(status.textContent).not.toContain(savedBody);
      expect(status.textContent).not.toContain("Article 5");
      const sourceButtons = screen.getAllByRole("button", { name: /Article 5/ });
      expect(sourceButtons.length).toBeGreaterThan(0);
      for (const sourceButton of sourceButtons) expect(status.contains(sourceButton)).toBe(false);
      expect(screen.getByText(answer).closest("article")).not.toHaveAttribute("role", "status");
      expect(composer).toHaveFocus();
      expect(composer).toHaveValue("");
      expect(screen.queryByText(t(lang, "compass.thinking"))).not.toBeInTheDocument();

      rerender(harness(lang, { threads: [{ id: "t1", title: "Grievance timing", messages: completed }], onSend }));
      expect(screen.getByText(t(lang, "compass.answerReady"))).toBe(status);

      let resolveFollowUp;
      onSend.mockImplementation(() => new Promise((resolve) => { resolveFollowUp = resolve; }));
      await ask(lang, composer, "What happens at step 2?");
      const followUp = [...completed, { id: "q-2", role: "user", body: "What happens at step 2?" }, { id: "a-2", role: "assistant", body: "Step 2 is the appeal.", sources: [source] }];
      rerender(harness(lang, { threads: [{ id: "t1", title: "Grievance timing", messages: followUp }], onSend }));
      expect(readyStatus(lang)).toBeNull();
      await act(async () => { resolveFollowUp("t1"); });
      const again = await screen.findByText(t(lang, "compass.answerReady"));
      expect(again).toHaveAttribute("role", "status");
      expect(screen.getAllByText(t(lang, "compass.answerReady"))).toHaveLength(1);
      expect(again.textContent).toBe(t(lang, "compass.answerReady"));
      expect(again).not.toBe(status);
      expect(composer).toHaveFocus();
    });
  }

  it("does not announce when the worker opens a different saved conversation", async () => {
    let resolveSend;
    const onSend = vi.fn(() => new Promise((resolve) => { resolveSend = resolve; }));
    const current = [{ id: "q1", role: "user", body: "Current question" }, { id: "a1", role: "assistant", body: "Current answer" }];
    const older = [{ id: "q-old", role: "user", body: "Older question" }, { id: "a-old", role: "assistant", body: "Older answer" }];
    const { rerender } = render(harness("en", {
      threads: [
        { id: "current", title: "Current thread", messages: current },
        { id: "older", title: "Older thread", messages: older },
      ],
      onSend,
    }));
    const composer = screen.getByRole("textbox", { name: "Ask Union Ground Guide a question" });
    await ask("en", composer, "A new question");
    const completed = [...current, { id: "q2", role: "user", body: "A new question" }, { id: "a2", role: "assistant", body: "A new answer" }];
    rerender(harness("en", {
      threads: [
        { id: "current", title: "Current thread", messages: completed },
        { id: "older", title: "Older thread", messages: older },
      ],
      onSend,
    }));
    await act(async () => { resolveSend("current"); });
    expect(await screen.findByText("Answer ready")).toHaveAttribute("role", "status");
    fireEvent.click(screen.getByRole("button", { name: "Open conversations" }));
    fireEvent.click(screen.getByRole("button", { name: "Older thread" }));
    expect(screen.getByText("Older answer")).toBeInTheDocument();
    expect(screen.queryByText("Answer ready")).toBeNull();
  });

  it("keeps an error, a pause and a degraded reply on their own announcements", async () => {
    const composerName = "Ask Union Ground Guide a question";
    const errorSend = vi.fn().mockRejectedValue(new Error("Private server text"));
    const { unmount } = render(harness("en", { threads: [], onSend: errorSend }));
    fireEvent.change(screen.getByRole("textbox", { name: composerName }), { target: { value: "Where is my case?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The Guide could not answer right now. Try again shortly.");
    expect(screen.queryByText("Answer ready")).toBeNull();
    unmount();

    const pausedSend = vi.fn().mockRejectedValue(Object.assign(new Error("Private server text"), { code: "compass_paused" }));
    const paused = render(harness("en", { threads: [], onSend: pausedSend }));
    fireEvent.change(screen.getByRole("textbox", { name: composerName }), { target: { value: "Where is my case?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("The Guide is paused by your organization’s Admin or by Union Ground.")).toHaveAttribute("role", "status");
    expect(screen.queryByText("Answer ready")).toBeNull();
    expect(screen.queryByText("The Guide is thinking…")).not.toBeInTheDocument();
    paused.unmount();

    const degradedSend = vi.fn().mockRejectedValue(Object.assign(new Error("Compass could not answer."), {
      code: "compass_degraded",
      degraded: "gateway_timeout",
      sources: [{ id: "kb:article-5", kind: "faq", title: "Article 5", ref: "Contract · Article 5" }],
    }));
    render(harness("en", { threads: [], onSend: degradedSend }));
    fireEvent.change(screen.getByRole("textbox", { name: composerName }), { target: { value: "What does Article 5 say?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const degraded = await screen.findByText(/The Guide can't reach its answer service/);
    expect(degraded.closest("article")).toHaveAttribute("role", "status");
    expect(screen.queryByText("Answer ready")).toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("passes Axe on the Compass panel before and after a completed answer", async () => {
    let resolveSend;
    const onSend = vi.fn(() => new Promise((resolve) => { resolveSend = resolve; }));
    const { rerender } = render(harness("en", { threads: [{ id: "t1", title: "Grievance timing", messages: [] }], onSend }));
    const panel = () => screen.getByRole("dialog", { name: "Union Ground Guide" });
    const rules = { "color-contrast": { enabled: false } };
    const before = await axe.run(panel(), { rules });
    expect(before.violations).toEqual([]);
    const composer = screen.getByRole("textbox", { name: "Ask Union Ground Guide a question" });
    fireEvent.change(composer, { target: { value: "How do we report employer pressure?" } });
    fireEvent.submit(composer.closest("form"));
    const completed = [{ id: "t1", title: "Grievance timing", messages: [
      { id: "q-new", role: "user", body: "How do we report employer pressure?" },
      { id: "a-new", role: "assistant", body: "File within 21 days.", sources: [source] },
    ] }];
    rerender(harness("en", { threads: completed, onSend }));
    await act(async () => { resolveSend("t1"); });
    await screen.findByText("Answer ready");
    const after = await axe.run(panel(), { rules });
    expect(after.violations).toEqual([]);
  });
});
