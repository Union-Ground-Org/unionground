import { useCallback, useEffect, useRef, useState } from "react";
import { useLang } from "./LanguageContext.jsx";
import { readAccessEnded, reloadAccessEnded } from "./reloadAccess.js";
import { ownsLoadDeadline, SHELL_LOAD_DEADLINE_MS, withLoadDeadline } from "./loadDeadline.js";

// The load/error/retry triple every role-gated staff plane needs.
//
// All five planes (steward, coordinator, advisor, admin, VP) had their own copy
// of this, and the copies had already drifted: the coordinator and VP desks
// reported a raw English "Load failed" while the others used t("app.loadFailed"),
// so a Spanish-speaking coordinator hit an untranslated error on the one screen
// that was already going wrong. One hook, one translated fallback.
//
// `errorKey` exists for the steward desk, which says "Steward desk unavailable"
// rather than the generic line; everything else takes the default.
//
// `pageKey` is the desk page on screen (the workspace section). One desk read
// serves every page of a plane, so a single failed read used to leave the same
// failure card on every page the visitor opened next until they found Try
// again. Opening another page of a desk that is in error reads it again, the
// way a person would expect a new page to load.
//
// `pending` is true while a read is in flight, including a refresh or retry
// that still shows the previous desk, so a panel whose content depends on the
// read being current can hold back until it lands.
// `lost` is true when a failed read leaves nothing to show: no desk was ever
// read, or the answer ended this person's access. That answer drops the desk,
// so a later read that only fails cannot bring its rows back. Any other failed
// refresh says nothing about access, so a desk whose rows hold open windows
// keeps them, with what is typed there, beside the error. `refused` tells the
// two apart: it is true from that answer until the next good read. `stale` is
// true from any failed read until the next good one, so also while Try again
// reads, when `error` is already gone but the rows on screen are still the old ones.
//
// `keep(current, next)` decides what stays when a read answers with a part it
// could not read (keepReadCaseload).
//
// `guard` is a desk's useAccessEnd (accessEnd.js), for a desk whose rows hold
// forms: a refusal then ends what was typed there too, and `close` takes the
// desk away. `endedIn(desk)` finds a refusal that a desk answers in its rows
// instead of an error.
//
// Some desk readers return localized data. A reader with language-neutral
// data can opt out of reloading and translate the failure at render time.
export function useDesk(api, errorKey = "app.loadFailed", pageKey = null, deadlineMs = SHELL_LOAD_DEADLINE_MS,
  { reloadOnLanguageChange = true, keep = null, guard = null, endedIn = null } = {}) {
  const { t } = useLang();
  const [desk, setDesk] = useState(null);
  const [failure, setFailure] = useState(null);
  const [refused, setRefused] = useState(false);
  const [stale, setStale] = useState(false);
  const error = failure ? failure.message ?? t(failure.key) : "";
  const translateAtRead = reloadOnLanguageChange ? t : null;
  const [pending, setPending] = useState(true);
  const loadGeneration = useRef(0);
  const errorRef = useRef("");
  errorRef.current = error;
  const shownPage = useRef(pageKey);
  const keepRef = useRef(keep);
  keepRef.current = keep;
  const endedInRef = useRef(endedIn);
  endedInRef.current = endedIn;

  const close = useCallback(() => {
    setFailure({ key: errorKey, message: translateAtRead?.(errorKey) });
    setStale(true);
    setDesk(null);
    setRefused(true);
    setPending(false);
  }, [errorKey, translateAtRead]);

  const load = useCallback(async () => {
    const generation = ++loadGeneration.current;
    const read = guard?.current.begin();
    // Cleared up front, like every original did: the retry button must not
    // leave the failure card on screen while the second attempt is in flight.
    setFailure(null);
    setPending(true);
    try {
      // A read that takes one started before this desk mounted brings its own
      // deadlines, so a second clock here would cut its fallback short.
      const work = api.loadDesk();
      const nextDesk = await (ownsLoadDeadline(work) ? work : withLoadDeadline(work, deadlineMs));
      if (read && endedInRef.current?.(nextDesk)) read.end();
      else if (read && !read.allowed()) return;
      if (generation === loadGeneration.current) {
        setDesk((current) => (keepRef.current ? keepRef.current(current, nextDesk) : nextDesk));
        // Also after `close` for a refusal inside this very answer: it did load.
        setFailure(null);
        setRefused(false);
        setStale(false);
        setPending(false);
      }
    } catch (cause) {
      if (read && reloadAccessEnded(cause) && read.end()) return;
      if (generation === loadGeneration.current) {
        setFailure({ key: errorKey, message: translateAtRead?.(errorKey) });
        setStale(true);
        if (readAccessEnded(cause, cause?.status)) { setDesk(null); setRefused(true); }
        setPending(false);
      }
    }
  }, [api, translateAtRead, errorKey, deadlineMs, guard]);

  useEffect(() => {
    load();
    // A changed API or an unmounted desk must also retire its pending read.
    return () => { loadGeneration.current += 1; };
  }, [load]);

  useEffect(() => {
    if (shownPage.current === pageKey) return;
    shownPage.current = pageKey;
    if (errorRef.current) load();
  }, [pageKey, load]);

  // One panel's fresh read, applied to the desk already shown, so a saved
  // change shows without waiting for every other panel's reload
  // (REQ-UG-STALE-OR-CONTRADICTORY-STATE-AFTER-SAVE-20261030).
  const patch = useCallback((updater) => {
    setDesk((current) => (current ? updater(current) : current));
  }, []);

  const lost = Boolean(failure) && !desk;
  return { desk, error, lost, refused, stale, pending, load, patch, close };
}
