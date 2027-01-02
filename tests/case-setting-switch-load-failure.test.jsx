import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";
// BUG-UG-CASE-PRIVACY-AND-TOPIC-SWITCHES-VANISH-ON-A-FAILED-READ-20261125
//: a case's identity-privacy switch and the
// case-topic switches rendered nothing when their first read failed, so a
// failed read looked like a case without the switch. A refusal for role or
// scope and an older backend without the call still show nothing; any other
// failed read says so and offers Try again. The privacy switch also tells a
// failed save from a failed re-read after a confirmed save. Fictional data.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GrievanceIdentityControl } from "../src/features/chapterAccess/GrievanceIdentityControl.jsx";
import { CaseRowTopicCaseControl, CaseRowTopicChapterControl } from "../src/features/chapterAccess/CaseRowTopicControls.jsx";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { createChapterAccessApi, createGrievancePrivacyApi } from "../src/lib/chapterAccessApi.js";

const wrap = (node, lang = "en") => <LanguageProvider lang={lang}>{node}</LanguageProvider>;
const offline = () => new MemberApiError("get_grievance_identity_visibility", { message: "Failed to fetch" });
const refusal = (code) => new MemberApiError("get_grievance_identity_visibility", { message: "case unavailable", code });

// A read whose outcome the test switches between calls; held by mockImplementation, never a queued Once value.
function switchableRead(first) {
  let outcome = first;
  const read = vi.fn(async () => { if (outcome instanceof Error) throw outcome; return outcome; });
  return { read, next: (value) => { outcome = value; } };
}

const IDENTITY_LOAD_ERROR = "The setting that hides the worker’s identity from other committee members could not be loaded.";

describe("a case's identity-privacy switch after a failed read", () => {
  it("says the setting could not be loaded and keeps focus on Try again while it reads again", async () => {
    const { read, next } = switchableRead(offline());
    const api = { loadIdentityVisibility: read, setIdentityPrivate: vi.fn() };
    render(wrap(<GrievanceIdentityControl api={api} caseId="case-maple-14" />));
    expect(await screen.findByRole("alert")).toHaveTextContent(IDENTITY_LOAD_ERROR);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    next({ canChange: true, private: true });
    await expectHeldWriteFocus(read, screen.getByRole("button", { name: "Try again" }));
    const box = await screen.findByRole("checkbox", { name: "Hide the worker’s identity from other committee members" });
    expect(box).toBeChecked();
    // The switch replaces Try again and takes its focus.
    expect(box).toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(read).toHaveBeenCalledWith("case-maple-14");
  });

  it("says it in Spanish", async () => {
    const api = { loadIdentityVisibility: vi.fn(async () => { throw offline(); }), setIdentityPrivate: vi.fn() };
    render(wrap(<GrievanceIdentityControl api={api} caseId="case-maple-14" />, "es"));
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar el ajuste que oculta la identidad del trabajador al resto de miembros del comité.");
    expect(screen.getByRole("button", { name: "Intentar de nuevo" })).toBeEnabled();
  });

  it.each([
    ["a refusal for role or scope", refusal("42501")],
    ["a facade refusal", refusal("not_authorized")],
    ["an older backend without the call", refusal("PGRST202")],
  ])("still shows nothing after %s", async (_label, failure) => {
    const api = { loadIdentityVisibility: vi.fn(async () => { throw failure; }), setIdentityPrivate: vi.fn() };
    const { container } = render(wrap(<GrievanceIdentityControl api={api} caseId="case-maple-14" />));
    await act(async () => {});
    await act(async () => {});
    expect(api.loadIdentityVisibility).toHaveBeenCalledTimes(1);
    expect(container).toBeEmptyDOMElement();
  });

  it("hides the switch when the read again is refused", async () => {
    const { read, next } = switchableRead(offline());
    const api = { loadIdentityVisibility: read, setIdentityPrivate: vi.fn() };
    const { container } = render(wrap(<GrievanceIdentityControl api={api} caseId="case-maple-14" />));
    const retry = await screen.findByRole("button", { name: "Try again" });
    next(refusal("42501"));
    fireEvent.click(retry);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it("reports a failed re-read after a confirmed save as a reload error and shows the saved state", async () => {
    const { read, next } = switchableRead({ canChange: true, private: false });
    const api = { loadIdentityVisibility: read, setIdentityPrivate: vi.fn(async () => { next(offline()); }) };
    render(wrap(<GrievanceIdentityControl api={api} caseId="case-maple-14" />));
    const box = await screen.findByRole("checkbox");
    fireEvent.click(box);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Your change was saved, but the current setting could not be reloaded. Refresh to check it.");
    expect(alert).not.toHaveTextContent("could not be saved");
    expect(box).toBeChecked();
    expect(api.setIdentityPrivate).toHaveBeenCalledWith("case-maple-14", true);
  });
});

describe("the case-topic switches after a failed read", () => {
  it("says a case's own topic setting could not be loaded and shows it after Try again", async () => {
    const { read, next } = switchableRead(new MemberApiError("get_case_row_topic", { message: "upstream timeout", code: "57014" }));
    const api = { loadCaseRowTopic: read, setCaseRowTopic: vi.fn() };
    render(wrap(<CaseRowTopicCaseControl api={api} caseId="case-maple-14" />));
    expect(await screen.findByRole("alert")).toHaveTextContent("The setting that shows this issue’s topic in your own issue lists could not be loaded.");
    next({ shown: true, chapterShown: false, canChange: true });
    await expectHeldWriteFocus(read, screen.getByRole("button", { name: "Try again" }));
    const box = await screen.findByRole("checkbox", { name: "Show this issue’s topic in my own issue lists" });
    expect(box).toBeChecked();
    expect(box).toHaveFocus();
  });

  it("says the chapter's case-topic setting could not be loaded, under its heading, in Spanish", async () => {
    const api = { caseRowTopicPolicy: vi.fn(async () => { throw new MemberApiError("get_chapter_case_row_topic", { message: "Failed to fetch" }); }), setCaseRowTopicPolicy: vi.fn() };
    render(wrap(<CaseRowTopicChapterControl api={api} chapterId="chapter-birch" />, "es"));
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar el ajuste de la campaña para los temas de los asuntos.");
    expect(screen.getByRole("heading", { name: "Temas de los asuntos en las listas" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Intentar de nuevo" })).toBeEnabled();
  });

  it("still shows nothing to a caller outside the role", async () => {
    const api = { loadCaseRowTopic: vi.fn(async () => { throw refusal("42501"); }), setCaseRowTopic: vi.fn() };
    const { container } = render(wrap(<CaseRowTopicCaseControl api={api} caseId="case-maple-14" />));
    await act(async () => {});
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });
});

//: a refusal can arrive as an HTTP status with no code. The
// production wrapper keeps that status on the error it throws, so the switch
// still shows nothing; any other status is a failed read and says so.
describe("the production wrapper's status-only answers", () => {
  const clientAnswering = (status) => ({ rpc: vi.fn(async () => ({ data: null, error: { message: status === 403 ? "Forbidden" : "Not Found" }, status })) });

  it.each([403, 404])("keeps a status-only %i on the wrapped error", async (status) => {
    const failure = await createChapterAccessApi(clientAnswering(status)).identityVisibility("case-maple-14").catch((caught) => caught);
    expect(failure).toBeInstanceOf(MemberApiError);
    expect(failure.code).toBeNull();
    expect(failure.status).toBe(status);
  });

  it.each([403, 404])("shows no privacy or topic switch after a status-only %i through createGrievancePrivacyApi", async (status) => {
    const client = clientAnswering(status);
    const api = createGrievancePrivacyApi(client);
    const { container } = render(wrap(<><GrievanceIdentityControl api={api} caseId="case-maple-14" /><CaseRowTopicCaseControl api={api} caseId="case-maple-14" /></>));
    await act(async () => {});
    await act(async () => {});
    expect(client.rpc).toHaveBeenCalledWith("get_grievance_identity_visibility", { p_case: "case-maple-14" });
    expect(client.rpc).toHaveBeenCalledWith("get_case_row_topic", { p_case: "case-maple-14" });
    expect(container).toBeEmptyDOMElement();
  });

  it("says a status-only 503 is a failed read", async () => {
    const api = createGrievancePrivacyApi({ rpc: vi.fn(async () => ({ data: null, error: { message: "Service Unavailable" }, status: 503 })) });
    render(wrap(<GrievanceIdentityControl api={api} caseId="case-maple-14" />));
    expect(await screen.findByRole("alert")).toHaveTextContent(IDENTITY_LOAD_ERROR);
  });
});

//  and its scope lock, in the shared switch.
describe("the shared case switch's retry", () => {
  const heldRead = (value) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    return { run: async () => { await gate; if (value instanceof Error) throw value; return value; }, release: () => release() };
  };

  it("leaves focus where the person moved it, during the retry or after its read landed", async () => {
    for (const moveAfterLanding of [false, true]) {
      const slow = heldRead({ canChange: true, private: false });
      const read = vi.fn().mockRejectedValueOnce(offline()).mockImplementation(slow.run);
      const view = render(wrap(<><button type="button">Elsewhere</button><GrievanceIdentityControl api={{ loadIdentityVisibility: read, setIdentityPrivate: vi.fn() }} caseId="case-maple-14" /></>));
      const retry = await screen.findByRole("button", { name: "Try again" });
      const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
      retry.focus();
      fireEvent.click(retry);
      if (!moveAfterLanding) elsewhere.focus();
      await act(async () => {
        slow.release();
        for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
        if (moveAfterLanding) { expect(retry).toHaveFocus(); elsewhere.focus(); }
      });
      expect(await screen.findByRole("checkbox")).toBeInTheDocument();
      expect(elsewhere).toHaveFocus();
      view.unmount();
    }
  });

  it("lets the next case's Try again read while a retry for the case the person left is still running", async () => {
    const slow = heldRead({ canChange: true, private: true });
    const read = vi.fn(async (caseId) => {
      if (caseId === "case-maple-14" && read.mock.calls.length === 2) return slow.run();
      throw offline();
    });
    const api = { loadIdentityVisibility: read, setIdentityPrivate: vi.fn() };
    const view = render(wrap(<GrievanceIdentityControl api={api} caseId="case-maple-14" />));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await act(async () => {});
    expect(read).toHaveBeenCalledTimes(2);
    view.rerender(wrap(<GrievanceIdentityControl api={api} caseId="case-oak-2" />));
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(retry).not.toHaveAttribute("aria-disabled");
    fireEvent.click(retry);
    await act(async () => {});
    expect(read).toHaveBeenCalledTimes(4);
    expect(read).toHaveBeenLastCalledWith("case-oak-2");
    await act(async () => { slow.release(); });
    await act(async () => {});
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});

// PR #14591: two mounts of one case's setting share what is read and
// saved (src/lib/heldWrites.js), and each still has its own read.
describe("two mounts of one case's switch", () => {
  const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
  const saved = (on) => ({ canChange: true, private: on });
  const forbidden = () => Object.assign(new MemberApiError("get_grievance_identity_visibility", { message: "Forbidden" }), { status: 403 });
  // Reads answer in the order they are sent, each from the next entry.
  function sharedSwitch(answers) {
    const read = vi.fn(() => answers.shift()());
    const save = vi.fn(async () => {});
    const api = { loadIdentityVisibility: read, setIdentityPrivate: save };
    const mount = () => {
      const { container } = render(wrap(<GrievanceIdentityControl api={api} caseId="case-maple-14" />));
      return Object.assign(within(container), { container });
    };
    return { read, save, mount };
  }

  // A refused mount showed nothing until the other mount's read was accepted,
  // and then showed the switch the server had just refused it.
  it("keeps a mount whose read was refused hidden through the other's reads and saves, until a read of its own is let through", async () => {
    const older = deferred();
    const answers = [() => older.promise, () => Promise.reject(forbidden())];
    const { read, save, mount } = sharedSwitch(answers);
    const one = mount();
    const two = mount();
    const second = two.container;
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(second).toBeEmptyDOMElement();

    // The first mount's read was sent before the refusal and answers after it.
    await act(async () => older.resolve(saved(true)));
    const box = await one.findByRole("checkbox");
    expect(box).toBeChecked();
    expect(second).toBeEmptyDOMElement();

    // Its save, pending and then confirmed, shows nothing there either.
    answers.push(() => Promise.resolve(saved(false)));
    fireEvent.click(box);
    await waitFor(() => expect(box).not.toBeChecked());
    await waitFor(() => expect(box).not.toHaveAttribute("aria-busy"));
    expect(save).toHaveBeenCalledExactlyOnceWith("case-maple-14", false);
    expect(second).toBeEmptyDOMElement();

    // A save whose own read fails has every mount read the setting once
    // more. The first mount's read fails; the refused mount's is let through,
    // so it shows the switch, and the first mount learns the setting from it.
    save.mockImplementationOnce(async () => { throw new Error("lost"); });
    answers.push(() => Promise.reject(offline()), () => Promise.reject(offline()), () => Promise.resolve(saved(true)));
    fireEvent.click(box);
    const shown = await two.findByRole("checkbox");
    expect(shown).toBeChecked();
    await waitFor(() => expect(box).toBeChecked());
    expect(box).not.toBePartiallyChecked();
    expect(read).toHaveBeenCalledTimes(6);

    // From then on it follows the setting again.
    answers.push(() => Promise.resolve(saved(false)));
    fireEvent.click(box);
    await waitFor(() => expect(shown).not.toBeChecked());
    expect(box).not.toBeChecked();
    expect(two.queryByRole("alert")).toBeNull();
  });

  // The save's value reached the mount under a load error, which stayed:
  // the retry that would have ended it was sent before the save and dropped.
  it("ends a mount's load error when the other's save is confirmed, and drops the retry it had out", async () => {
    const retried = deferred();
    const answers = [() => Promise.resolve(saved(false)), () => Promise.reject(offline()), () => retried.promise, () => Promise.resolve(saved(true))];
    const { read, save, mount } = sharedSwitch(answers);
    // The second mount opens after the first has read the setting, and its
    // own read fails.
    const one = mount();
    const box = await one.findByRole("checkbox");
    const two = mount();
    expect(await two.findByRole("alert")).toHaveTextContent(IDENTITY_LOAD_ERROR);
    const retry = two.getByRole("button", { name: "Try again" });
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(3));

    fireEvent.click(box);
    const shown = await two.findByRole("checkbox");
    await waitFor(() => expect(shown).toBeChecked());
    expect(box).toBeChecked();
    expect(save).toHaveBeenCalledExactlyOnceWith("case-maple-14", true);
    expect(two.queryByRole("alert")).toBeNull();
    expect(two.queryByRole("button", { name: "Try again" })).toBeNull();
    // Try again held focus as it left, and the switch takes it.
    expect(shown).toHaveFocus();

    await act(async () => { retried.reject(offline()); await retried.promise.catch(() => {}); });
    expect(two.getByRole("checkbox")).toBe(shown);
    expect(shown).toBeChecked();
    expect(two.queryByRole("alert")).toBeNull();
    expect(two.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  // PR #14599: the other mount's accepted read moved the setting's
  // epoch, so this mount's own answer was dropped whole, its permission too.
  it("hides a mount whose own read is refused after the other mount's read was accepted", async () => {
    const first = deferred();
    const own = deferred();
    const { read, mount } = sharedSwitch([() => first.promise, () => own.promise]);
    const one = mount();
    const two = mount();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await act(async () => first.resolve(saved(true)));
    expect(await two.findByRole("checkbox")).toBeChecked();

    await act(async () => { own.reject(forbidden()); await own.promise.catch(() => {}); });
    expect(two.container).toBeEmptyDOMElement();
    expect(one.getByRole("checkbox")).toBeChecked();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("shows a refused mount again when its own read is let through after the other mount's read was accepted", async () => {
    const others = deferred();
    const own = deferred();
    const answers = [() => Promise.resolve(saved(false)), () => Promise.reject(forbidden())];
    const { read, save, mount } = sharedSwitch(answers);
    const one = mount();
    const box = await one.findByRole("checkbox");
    const two = mount();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(two.container).toBeEmptyDOMElement();

    // A save whose own read fails has both mounts read the setting once more.
    save.mockImplementationOnce(async () => { throw new Error("lost"); });
    answers.push(() => Promise.reject(offline()), () => others.promise, () => own.promise, () => Promise.resolve(saved(true)));
    fireEvent.click(box);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(5));
    await act(async () => others.resolve(saved(true)));
    await waitFor(() => expect(box).toBeChecked());
    expect(two.container).toBeEmptyDOMElement();

    // Its own read carries a value older than the accepted one, so the mount
    // reads the setting once more and shows that.
    await act(async () => own.resolve(saved(false)));
    expect(await two.findByRole("checkbox")).toBeChecked();
    expect(box).toBeChecked();
    expect(read).toHaveBeenCalledTimes(6);
  });

  // PR #14599: the panel that saved was closed, and the refused panel
  // came back without the save's kept refusal.
  it.each([false, true])("says a kept save failure once on a refused mount that regains access after the saving mount closed (StrictMode: %s)", async (strict) => {
    const lost = deferred();
    const answers = [() => Promise.resolve(saved(false))];
    // With no answer queued the read is refused, however often a mount sends it.
    const read = vi.fn(() => (answers.length ? answers.shift()() : Promise.reject(forbidden())));
    const save = vi.fn(() => lost.promise);
    const api = { loadIdentityVisibility: read, setIdentityPrivate: save };
    const control = <GrievanceIdentityControl api={api} caseId="case-maple-14" />;
    const one = render(wrap(control));
    const box = await within(one.container).findByRole("checkbox");
    const two = render(wrap(strict ? <StrictMode>{control}</StrictMode> : control));
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(1));
    await act(async () => {});
    expect(two.container).toBeEmptyDOMElement();

    fireEvent.click(box);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    one.unmount();
    answers.push(() => Promise.reject(offline()), () => Promise.resolve(saved(false)));
    await act(async () => { lost.reject(new Error("lost")); await lost.promise.catch(() => {}); });

    const shown = await within(two.container).findByRole("checkbox");
    expect(shown).not.toBeChecked();
    expect(shown).not.toBePartiallyChecked();
    expect(within(two.container).getByRole("alert")).toHaveTextContent("The request to save your last change failed. Check the current setting before you change it again.");
    expect(within(two.container).getAllByRole("alert")).toHaveLength(1);

    // Said once: a panel opened afterwards finds nothing kept.
    answers.push(() => Promise.resolve(saved(false)));
    const three = render(wrap(control));
    await within(three.container).findByRole("checkbox");
    expect(within(three.container).queryByRole("alert")).toBeNull();
  });
});

