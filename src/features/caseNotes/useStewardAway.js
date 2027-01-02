import { useCallback, useEffect, useRef, useState } from "react";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { readSignedIn, reloadAccessEnded } from "../../lib/reloadAccess.js";
import { zonedDateTimeInputToIso } from "../../lib/localDateTime.js";
import { isMissingRpcError } from "../unionCatalog/catalogSearch.js";

/**
 * @typedef {{id:string, mine:boolean, status:string, steward:string, cover:string, start:string, end:string, note:string|null, active:boolean}} AwayPeriod
 * @typedef {{periods:AwayPeriod[], candidates:{id:string,name:string}[], dates:string[]}} AwayDesk
 * @typedef {{rpc:(name:string,args:Record<string,unknown>)=>PromiseLike<{data:unknown,error:unknown}>}} AwayClient
 */

const empty = { start: "", end: "", note: "", cover: "" };
const memberRecheckMs = 60_000;
const errors = ["away_period", "away_chapter", "away_overlap", "away_changed", "away_scope"];

/**
 * Both clients key the panel to the session, chapter and hat so an old write
 * cannot clear another person's draft. Only the server decides coverage.
 * `hidden` is true until the server has answered once: a database without this
 * function yet shows no card, and a first read that failed otherwise says so.
 * @param {()=>Promise<AwayClient>|AwayClient} client
 * @param {string} chapter
 * @param {string} zone
 * @param {boolean} staff
 * @param {{current:{begin:()=>{allowed:()=>boolean,end:()=>boolean}}}|null} [guard] the website's (useAccessEnd):
 *   a refused read then ends the words of the request too, and `close` takes the panel's content away
 * @returns {{hidden:boolean, desk:AwayDesk|null, draft:typeof empty, setDraft:(next:typeof empty)=>void,
 *   save:(action:string,id?:string|null)=>Promise<boolean>, busy:boolean, saved:boolean,
 *   error:string, readError:string, practice:boolean, load:()=>Promise<void>, retry:(()=>Promise<unknown>)|null, close:()=>void}}
 */
export function useStewardAway(client, chapter, zone, staff, guard = null) {
  const [desk, setDesk] = useState(/** @type {AwayDesk|null} */ (null));
  const [draft, setDraft] = useState(empty);
  const [readError, setReadError] = useState("");
  const [answered, setAnswered] = useState(false);
  const [error, setError] = useState("");
  // The shared demo kept nothing of the save behind `error`.
  const [practice, setPractice] = useState(false);
  const [saved, setSaved] = useState(false);
  const retry = useRef(/** @type {null | (() => Promise<unknown>)} */ (null));
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const ticket = useRef(0);
  const access = useRef(client);
  access.current = client;

  const load = useCallback(async () => {
    const read = ++ticket.current;
    const turn = guard?.current.begin();
    try {
      const result = await withLoadDeadline(async () => {
        const api = await access.current();
        const answer = async () => { const reply = await api.rpc("get_steward_away", { p_chapter: chapter, p_staff: staff }); if (reply.error) throw reply.error; return reply; };
        return guard ? readSignedIn(api, answer) : answer();
      });
      const data = /** @type {AwayDesk} */ (result.data);
      if (result.error || !Array.isArray(data?.periods) || (staff && (!Array.isArray(data.candidates) || !Array.isArray(data.dates)))) throw result.error;
      if (turn && !turn.allowed()) return;
      if (read === ticket.current) {
        // A successful read starts a fresh timer even for a reused empty result.
        setDesk({ ...data });
        setAnswered(true);
        setReadError("");
      }
    } catch (reason) {
      if (turn && reloadAccessEnded(reason) && turn.end()) return;
      if (read === ticket.current) {
        setDesk(null);
        setReadError(/** @type {{code?:unknown}|null} */ (reason)?.code === "42501" ? "away_scope"
          : isMissingRpcError(reason) ? "loadUnavailable" : "load");
      }
    }
  }, [chapter, staff, guard]);
  // Counts the times a refusal took the page and its words away.
  const closes = useRef(0);
  const close = useCallback(() => {
    closes.current += 1;
    ticket.current += 1;
    retry.current = null;
    setDesk(null);
    setDraft(empty);
    setSaved(false);
    setError("");
    setReadError("away_scope");
  }, []);

  useEffect(() => {
    void load();
    return () => { ticket.current += 1; };
  }, [load]);

  // Members receive only current coverage, never future starts. Recheck even
  // an empty result, and leave a failed read on Retry. Keep the expiry timer
  // independent so a slow refresh cannot keep an ended assignment visible.
  useEffect(() => {
    if (staff || !desk) return undefined;
    const timer = setTimeout(() => { void load(); }, memberRecheckMs);
    return () => clearTimeout(timer);
  }, [desk, load, staff]);

  // Re-read at each boundary, including when a long absence spans multiple timers.
  useEffect(() => {
    const now = Date.now();
    const next = desk?.periods.flatMap(row => [Date.parse(row.start), Date.parse(row.end)])
      .filter(value => value > now).sort((a, b) => a - b)[0];
    if (!next) return undefined;
    const timer = setTimeout(() => { setDesk(null); void load(); }, Math.min(next - now + 50, 2147483647));
    return () => clearTimeout(timer);
  }, [desk, load]);

  /** Answers whether the server saved it.
   * @param {string} action @param {string|null} [id] @returns {Promise<boolean>} */
  async function save(action, id = null) {
    if (!desk || pending.current) return false;
    setSaved(false);
    setPractice(false);
    retry.current = null;
    const params = { p_chapter: chapter, p_action: action, p_id: id };
    if (action === "request") {
      if (!draft.cover) { setError("away_chapter"); return false; }
      const start = zonedDateTimeInputToIso(draft.start.replace(" ", "T"), zone);
      const end = zonedDateTimeInputToIso(draft.end.replace(" ", "T"), zone);
      if (!start || !end || start >= end || draft.note.length > 300) { setError("away_period"); return false; }
      Object.assign(params, { p_cover: draft.cover, p_start: start, p_end: end, p_note: draft.note });
    }
    pending.current = true;
    setBusy(true);
    setError("");
    const closed = closes.current;
    try {
      const api = await access.current();
      const result = await api.rpc("save_steward_away", params);
      if (result.error || !result.data) throw result.error;
      if (action === "request") setDraft(empty);
      setSaved(true);
      await load();
      return true;
    } catch (reason) {
      // Dropped meanwhile, a request is not offered to be sent again.
      retry.current = closed === closes.current ? () => save(action, id) : null;
      const { message, hint } = /** @type {{message?:string, hint?:string}} */ (reason ?? {});
      setPractice(hint === "shared-demo-practice-only");
      setError(errors.find(code => code === message) ?? "save");
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  /** @param {typeof empty} next */
  function edit(next) {
    setDraft(next);
    setSaved(false);
    setError("");
    retry.current = null;
  }
  const hidden = !answered && (!readError || readError === "loadUnavailable");
  return { hidden, desk, draft, setDraft: edit, save, busy, saved, error: readError || error, readError, practice: practice && !readError, load, retry: retry.current, close };
}
