import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { ChoiceDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { submitBallot, submitSurvey } from "../src/lib/memberApi.js";
import { mutationFailureNotice, ActionToast } from "../src/App.jsx";
import { useState } from "react";
import { t as tr } from "../src/lib/i18n.js";

function campaignRead(result) {
  return { select: () => ({ eq: () => ({ maybeSingle: async () => {
    if (result instanceof Error) throw result;
    return result;
  } }) }) };
}
function appSubmitChoice(item, client, lang = 'en', overrides = {}) {
  const app = readFileSync('src/App.jsx', 'utf8');
  const start = app.indexOf('  async function submitChoice(');
  const end = app.indexOf('  // REQ-UG-USAGE-BASED-NAVIGATION', start);
  // Execute the actual handler with its real RPC wrappers and dialog. Only
  // the surrounding mutation machinery and server transport are doubles.
  // eslint-disable-next-line no-new-func -- the test runs the real handler cut from the source
  const make = new Function('deps', `const {memberOperation,data,activePlan,setData,mutate,memberMutationResources,submitBallot,submitSurvey,supabase,tr,demoActive,setNotice,refresh,session,sharedVoteNotice}=deps;\nconst sessionDataClient = supabase;\n${app.slice(start, end)}\nreturn submitChoice;`);
  return make({
    memberOperation: { run: (fn) => fn(), wait: (value) => value, assertCurrent: () => {} },
    data: { planItems: [item] }, activePlan: item, setData: vi.fn(),
    mutate: (_resources, write) => write(), memberMutationResources: () => [],
    submitBallot, submitSurvey, supabase: client, tr: (key) => tr(lang, key),
    demoActive: false, setNotice: vi.fn(), refresh: vi.fn(async () => {}), session: {},
    ...overrides,
  });
}

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const survey = { id: "survey-feedback", kind: "pulse", title: "Workplace priorities", options: [
  { id: "safety", label: "Safety" }, { id: "scheduling", label: "Scheduling" },
] };

function setup(onSubmit, lang = "en", item = survey, sharedVoteNotice = null) {
  const onClose = vi.fn();
  render(<LanguageProvider lang={lang}><ChoiceDialog item={item} onSubmit={onSubmit} onClose={onClose} sharedVoteNotice={sharedVoteNotice} /></LanguageProvider>);
  fireEvent.click(screen.getByRole("radio", { name: "Safety" }));
  return { onClose, form: screen.getByRole("radio", { name: "Safety" }).closest("form") };
}

afterEach(() => { clearDeviceParityState(); vi.useRealTimers(); });

describe("survey submission confirmation", () => {
  it.each(["en", "es"])("announces a failed save in %s, retains the answer, and confirms a successful retry", async (lang) => {
    const onSubmit = vi.fn().mockRejectedValueOnce(new Error("private RPC detail"))
      .mockResolvedValueOnce({ awardedPoints: 0 });
    const { onClose, form } = setup(onSubmit, lang);
    await act(async () => fireEvent.submit(form));
    expect(screen.getByRole("alert")).toHaveTextContent(lang === "en" ? "We couldn’t confirm your submission" : "No pudimos confirmar tu envío");
    expect(document.body).not.toHaveTextContent("private RPC detail");
    expect(screen.getByRole("radio", { name: "Safety" })).toBeChecked();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => fireEvent.submit(form));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText(SPOKEN)).toHaveTextContent(lang === "en" ? "Answer in!" : "¡Respuesta enviada!");
    expect(onSubmit.mock.calls).toEqual([["safety"], ["safety"]]);
  });

  it.each(["", null, undefined, false])("does not celebrate an unconfirmed callback result (%s)", async (result) => {
    const { onClose, form } = setup(vi.fn().mockResolvedValue(result));
    await act(async () => fireEvent.submit(form));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Answer in!")).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Safety" })).toBeChecked();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("freezes the submitted choice and blocks same-turn duplicate submits until the request settles", async () => {
    let finish;
    const onSubmit = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const { form } = setup(onSubmit);
    act(() => { fireEvent.submit(form); fireEvent.submit(form); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const choice = screen.getByRole("radio", { name: "Scheduling" });
    expect(choice).toBeEnabled();
    expect(choice.closest("fieldset")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Saving…" })).toHaveAttribute("aria-disabled", "true");
    await act(async () => finish({ awardedPoints: 0 }));
    expect(screen.getByText(SPOKEN)).toHaveTextContent("Answer in!");
  });

  it("keeps an empty ballot result unconfirmed without inventing a receipt or exposing a saved choice", async () => {
    const { onClose, form } = setup(vi.fn().mockResolvedValue(""), "en", { ...survey, kind: "ballot" });
    await act(async () => fireEvent.submit(form));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText("Answer in!")).not.toBeInTheDocument();
  });

  // Closed and already-recorded refusals are final.
  it.each([
    ["closed", "pulse", "en", "Voting has closed for this item — the result is final."],
    ["closed", "ballot", "es", "La votación de este elemento ha cerrado — el resultado es definitivo."],
    ["already-recorded", "ballot", "en", "Your vote is already recorded — votes are final and can't be changed."],
    ["already-recorded", "ballot", "es", "Tu voto ya está registrado — los votos son definitivos y no se pueden cambiar."],
  ])("states a %s %s refusal in %s inside the dialog with no retry", async (refused, kind, lang, text) => {
    const onSubmit = vi.fn().mockResolvedValue({ refused });
    const { onClose, form } = setup(onSubmit, lang, { ...survey, kind });
    await act(async () => fireEvent.submit(form));
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(screen.queryByText(/Please try again|Inténtalo de nuevo/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Submit|Vote|Enviar|Votar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("closes a ballot whose write landed without a receipt string", async () => {
    const { onClose, form } = setup(vi.fn().mockResolvedValue(true), "en", { ...survey, kind: "ballot" });
    await act(async () => fireEvent.submit(form));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["en", "The shared demo account has already voted."],
    ["es", "La cuenta compartida de la demostración ya votó."],
    ["en", null],
  ])("explains a duplicate vote in the dialog and page notice (%s, %s)", async (lang, sharedVoteNotice) => {
    const item = { ...survey, kind: "ballot" };
    const setNotice = vi.fn();
    const client = { rpc: vi.fn(async () => ({ data: null, error: { message: "your vote is already recorded" } })) };
    const onSubmit = appSubmitChoice(item, client, lang, { setNotice, sharedVoteNotice });
    const { form } = setup(onSubmit, lang, item, sharedVoteNotice);
    await act(async () => fireEvent.submit(form));
    const copy = sharedVoteNotice || "Your vote is already recorded — votes are final and can't be changed.";
    expect(screen.getByRole("alert")).toHaveTextContent(copy);
    expect(setNotice).toHaveBeenCalledWith(copy, null, { failure: true, inline: true });
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  it.each([
    ["The shared demo account has already voted."],
    [null],
  ])("explains a ballot with a receipt before opening its form (%s)", (sharedVoteNotice) => {
    render(<ChoiceDialog item={{ ...survey, kind: "ballot", receiptCode: "SG-TEST-DEMO" }} onClose={vi.fn()} onSubmit={vi.fn()} sharedVoteNotice={sharedVoteNotice} />);
    expect(screen.getByText(SPOKEN)).toHaveTextContent(sharedVoteNotice || tr("en", "dialogs.ballotFinalNote"));
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  it.each([['ballot', 'en'], ['ballot', 'es'], ['pulse', 'en'], ['pulse', 'es']])(
    "keeps an open %s retryable in %s after its chapter context changes",
    async (kind, lang) => {
      const item = { ...survey, id: `open-${kind}`, kind, chapterId: 'chapter-a', closed: false };
      let selectedChapter = item.chapterId;
      const rpc = vi.fn(async () => selectedChapter === item.chapterId
        ? { data: kind === 'ballot' ? { receiptCode: 'FIXTURE1' } : { awardedPoints: 0 }, error: null }
        : { data: null, error: { code: '22023', message: `${kind === 'ballot' ? 'ballot' : 'pulse'} not found` } });
      const onSubmit = appSubmitChoice(item, { rpc, from: () => campaignRead({ data: null, error: null }) }, lang);
      const { onClose, form } = setup(onSubmit, lang, item);
      selectedChapter = 'chapter-b';
      await act(async () => fireEvent.submit(form));
      expect(item.closed).toBe(false);
      expect(screen.getByRole('alert')).toHaveTextContent(lang === 'en' ? 'We couldn’t confirm your submission' : 'No pudimos confirmar tu envío');
      expect(screen.getByRole('alert')).not.toHaveTextContent(lang === 'en' ? 'result is final' : 'resultado es definitivo');
      expect(screen.getByRole('radio', { name: 'Safety' })).toBeChecked();
      expect(onClose).not.toHaveBeenCalled();
      selectedChapter = item.chapterId;
      await act(async () => fireEvent.submit(form));
      expect(rpc).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      if (kind === 'ballot') expect(onClose).toHaveBeenCalledTimes(1);
      else expect(screen.getByText(SPOKEN)).toHaveTextContent(lang === 'en' ? 'Answer in!' : '¡Respuesta enviada!');
    },
  );

  it.each([['ballot', 'en'], ['ballot', 'es'], ['pulse', 'en'], ['pulse', 'es']])(
    'confirms an authorized staff-closed %s in %s after a not-found submit refusal', async (kind, lang) => {
      const item = { ...survey, kind, closed: false };
      const client = {
        rpc: vi.fn(async () => ({ data: null, error: { code: '22023', message: `${kind === 'ballot' ? 'ballot' : 'pulse'} not found` } })),
        from: () => campaignRead({ data: { id: item.id, campaign_state: 'closed' }, error: null }),
      };
      const { form, onClose } = setup(appSubmitChoice(item, client, lang), lang, item);
      await act(async () => fireEvent.submit(form));
      expect(screen.getByRole('alert')).toHaveTextContent(tr(lang, 'toast.itemClosed'));
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
      expect(client.rpc).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['open', 'draft', 'missing', 'error', 'throw', 'wrong-id'])(
    'keeps an ambiguous lookup retryable when the authorized state read is %s', async (state) => {
      const item = { ...survey };
      const result = state === 'throw' ? new Error('private transport failure') : {
        data: state === 'missing' ? null : { id: state === 'wrong-id' ? 'another-item' : item.id, campaign_state: ['wrong-id', 'error'].includes(state) ? 'closed' : state },
        error: state === 'error' ? { message: 'private driver failure' } : null,
      };
      const client = {
        rpc: async () => ({ data: null, error: { code: '22023', message: 'pulse not found' } }),
        from: () => campaignRead(result),
      };
      const { form } = setup(appSubmitChoice(item, client));
      await act(async () => fireEvent.submit(form));
      expect(screen.getByRole('alert')).toHaveTextContent('We couldn’t confirm your submission');
      expect(screen.getByRole('radio', { name: 'Safety' })).toBeChecked();
      expect(document.body).not.toHaveTextContent('private');
    },
  );

  // BUG-UG-SPANISH-VOTE-RETRY-TOAST-20261023: mutate()'s failure path
  // leaves its raw English fallback in the shell toast. Dismissing the retry
  // dialog before the 3.2-second toast timeout must not expose it.
  it.each([['ballot', 'en'], ['ballot', 'es'], ['pulse', 'en'], ['pulse', 'es']])(
    'keeps the shell toast localized when an ambiguous %s miss is dismissed early in %s', async (kind, lang) => {
      const item = { ...survey, id: `open-${kind}`, kind, closed: false };
      const client = {
        rpc: vi.fn(async () => ({ data: null, error: { code: '22023', message: `${kind === 'ballot' ? 'ballot' : 'pulse'} not found` } })),
        from: () => campaignRead({ data: { id: item.id, campaign_state: 'open' }, error: null }),
      };
      const t = (key, params) => tr(lang, key, params);
      let submit;
      function Shell() {
        const [notice, setNotice] = useState("");
        const [open, setOpen] = useState(true);
        // The real mutate() failure path: the caller's notice, then rethrow.
        submit ??= appSubmitChoice(item, client, lang, {
          setNotice: (next) => setNotice(next),
          mutate: async (_resources, write, _success, _queueable, _demoApply, _onRefreshFailed, failureNoticeKey = null) => {
            try { return await write(); } catch (error) { setNotice(mutationFailureNotice(t, error, failureNoticeKey)); throw error; }
          },
        });
        return (
          <LanguageProvider lang={lang}>
            {open && <ChoiceDialog item={item} onSubmit={submit} onClose={() => setOpen(false)} />}
            <ActionToast notice={notice} onDismiss={() => setNotice("")} />
          </LanguageProvider>
        );
      }
      render(<Shell />);
      fireEvent.click(screen.getByRole('radio', { name: 'Safety' }));
      await act(async () => fireEvent.submit(screen.getByRole('radio', { name: 'Safety' }).closest('form')));
      expect(screen.getByRole('alert')).toHaveTextContent(tr(lang, 'dialogs.choiceUnconfirmed'));
      expect(screen.getByRole('radio', { name: 'Safety' })).toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: tr(lang, 'dialogs.close') }));
      await waitFor(() => expect(document.querySelector('.dialog-backdrop')).toBeNull());
      expect(screen.getByRole('status')).toHaveTextContent(tr(lang, 'dialogs.choiceUnconfirmed'));
      expect(document.body).not.toHaveTextContent('not found');
    },
  );

  it.each(['ballot', 'pulse'])('keeps an explicit server-closed %s final without a state lookup', async (kind) => {
    const item = { ...survey, kind };
    const client = { rpc: async () => ({ data: null, error: { code: '22023', message: `this ${kind === 'ballot' ? 'ballot' : 'pulse'} is closed` } }), from: vi.fn() };
    const { form } = setup(appSubmitChoice(item, client), 'en', item);
    await act(async () => fireEvent.submit(form));
    expect(screen.getByRole('alert')).toHaveTextContent(tr('en', 'toast.itemClosed'));
    expect(client.from).not.toHaveBeenCalled();
  });
});
