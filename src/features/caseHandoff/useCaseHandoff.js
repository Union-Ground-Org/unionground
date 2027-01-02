import { useCallback, useEffect, useRef, useState } from "react";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { readSignedIn, reloadAccessEnded } from "../../lib/reloadAccess.js";
import { isMissingRpcError } from "../unionCatalog/catalogSearch.js";

/**
 * The reads and writes of a case handoff, shared by the website and
 * both phone apps. The server alone decides who may offer, who may receive and
 * whether an offer still stands.
 * Types: useCaseHandoff.d.ts.
 */

const REFUSALS = new Set(["case_handoff_unavailable", "case_handoff_blocked", "case_handoff_receiver", "case_handoff_pending",
  "case_handoff_changed", "case_handoff_note", "case_handoff_limit", "case_handoff_scope"]);

/** The server's refusal, or "save" when nothing says whether it was written. */
export function handoffRefusal(reason) {
  const { details: detail, hint } = reason ?? {};
  if (hint === "shared-demo-practice-only") return "practice";
  return typeof detail === "string" && REFUSALS.has(detail) ? detail : "save";
}

function readDesk(data) {
  return data && typeof data === "object" && Array.isArray(data.notes) && Array.isArray(data.candidates) ? data : null;
}

/**
 * One read (`ask`), and one write at a time. `state` is "loading" until the
 * server has answered, "hidden" where there is nothing for this person (the
 * database has no such function yet, or refuses the read), "error" when a read
 * failed, and "ready". Callers key the component to the person, the chapter, the
 * hat and the case, so an answer never reaches somebody else's screen.
 */
function useHandoffRead(client, ask, parse, refreshKey, guard = null) {
  const [read, setRead] = useState({ state: "loading", value: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const access = useRef(client);
  access.current = client;
  const input = useRef({ ask, parse });
  input.current = { ask, parse };
  const ticket = useRef(0);
  const writing = useRef(false);

  const load = useCallback(async () => {
    const turn = ++ticket.current;
    const read = guard?.current.begin();
    try {
      const result = await withLoadDeadline(async () => {
        const api = await access.current();
        const answer = async () => { const reply = await input.current.ask(api); if (reply.error) throw reply.error; return reply; };
        return guard ? readSignedIn(api, answer) : answer();
      });
      const value = input.current.parse(result.data);
      if (value === null) throw new Error("unreadable handoff");
      if (read && !read.allowed()) return false;
      if (turn === ticket.current) setRead({ state: "ready", value });
      return true;
    } catch (reason) {
      if (read && reloadAccessEnded(reason) && read.end()) return false;
      const code = reason?.code;
      const nothing = isMissingRpcError(reason) || code === "42501";
      // Only the winning read owns a failure, whether it came from Retry
      // or from the case changing while that retry was still pending.
      if (turn === ticket.current) setRead((current) => nothing ? { state: "hidden", value: null } : { state: "error", value: current.value, failedRead: turn });
      return false;
    }
  }, [guard]);
  // Nothing is shown any more, nor by a read on its way.
  const hide = useCallback(() => { ticket.current += 1; setRead({ state: "hidden", value: null }); }, []);
  useEffect(() => {
    void load();
    return () => { ticket.current += 1; };
  }, [load, refreshKey]);

  const save = useCallback(async (params, onProblem) => {
    if (writing.current) return null;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await (await access.current()).rpc("save_case_handoff", params);
      const answer = result.data;
      if (result.error || !answer?.status) throw result.error ?? new Error("unconfirmed handoff");
      return answer;
    } catch (reason) {
      const problem = handoffRefusal(reason);
      setError(problem);
      onProblem?.(problem);
      return null;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }, []);
  return { ...read, busy, error, setError, load, save, hide };
}

/**
 * `refreshKey` reads again when it changes, as when the case got another Steward beside this card.
 * `guard` is the website's (useAccessEnd): a refused read then ends the words of the offer too.
 */
export function useCaseHandoff(client, caseId, refreshKey, guard = null) {
  const { value, ...rest } = useHandoffRead(client, (api) => api.rpc("get_case_handoff", { p_case_id: caseId }), readDesk, refreshKey, guard);
  const save = rest.save;
  return {
    ...rest,
    desk: value,
    offer: (to, note, reminders, onProblem) => save({ p_action: "offer", p_case_id: caseId, p_to: to, p_note: note, p_share_reminders: reminders }, onProblem),
    takeBack: (id) => save({ p_action: "cancel", p_handoff_id: id }),
  };
}

/** `refreshKey` reads again when it changes, as when a notice of an offer is opened on this very page. */
export function useCaseHandoffOffers(client, refreshKey) {
  const { value, ...rest } = useHandoffRead(client, (api) => api.rpc("list_case_handoff_offers"),
    (data) => (Array.isArray(data) ? data : null), refreshKey);
  const save = rest.save;
  return {
    ...rest,
    offers: value ?? [],
    answer: (action, id) => save({ p_action: action, p_handoff_id: id }),
  };
}

function readLoad(data) {
  return data && Number.isInteger(data.open) && Number.isInteger(data.overdue) && (data.average === null || Number.isFinite(data.average)) ? data : null;
}

/**
 * The Steward's own load beside the chapter's average, or null: a failed read
 * leaves the caseload as it is.
 */
export function useOwnLoad(client, refreshKey) {
  const { state, value } = useHandoffRead(client, (api) => api.rpc("get_my_caseload_balance"), readLoad, refreshKey);
  return state === "ready" ? value : null;
}
