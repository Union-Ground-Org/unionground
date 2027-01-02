import { useEffect, useRef, useState } from "react";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { formDraftSessionGeneration } from "../../lib/formDraftSessions.js";
import { beginHeldWrite, confirmHeld, heldEpoch, heldFailure, heldUnknown, heldWrite, showedHeldFailure, watchHeldWrite } from "../../lib/heldWrites.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { sharedDemoPracticeRefusalKey } from "../../lib/rpcErrorText.js";

// One read-and-save switch, shared by a case's identity-privacy switch and the
// case-topic switches. The server decides who may change each; these controls
// only read and save them.
// A refused save and a failed re-read after a confirmed
// save are different errors. After a confirmed save the control shows the
// saved value even when the re-read fails.
// A case's switch whose save failed with no read of the setting afterwards
// says "unconfirmed" once the setting has been read: the request failed, and
// the switch shows what is saved, whichever of the two that is.
// A shared demo persona's refused save says the demo's practice
// sentence, not that the save failed.
export const SWITCH_ERROR_KEYS = { save: "access.saveError", practice: "rpcError.sharedDemoPracticeOnly", reload: "access.reloadError", unconfirmed: "casework.workspace.settingAfterFailedSave" };

// BUG-UG-CASE-PRIVACY-AND-TOPIC-SWITCHES-VANISH-ON-A-FAILED-READ-20261125
//: the server refuses a caller outside the role
// or scope with 42501, and an older backend has no such call (PGRST202, 42883
// or HTTP 404). Both mean this person has no switch here, so nothing shows.
// Any other failed read says the setting could not be loaded and offers Try
// again, instead of looking like a case without the switch.
const NO_SWITCH_CODES = new Set(["42501", "not_authorized", "PGRST202", "42883"]);

function readOffersNoSwitch(error) {
  return NO_SWITCH_CODES.has(error?.code) || error?.status === 403 || error?.status === 404;
}

// A case's switch can be left and reopened before its save lands (the case
// tools mount only the selected tab). With `held` ({ owner, id }: the api
// object and the setting's own id) the save belongs to that setting, through
// src/lib/heldWrites.js: a reopened switch is pending until the save answers,
// then shows what the save left; a refused save counts as said only once its
// notice has rendered, whether the switch was on screen when the save
// answered or opened afterwards, so a switch left before then says it at the
// next opening.
// The save holds until it answers and the setting has been read again, so no
// second save starts beside one still unanswered.
// A save that fails may still have been saved. When the read after it fails
// too, what is saved is `unknown`: the switch shows neither value and takes
// no change, here and when it is reopened, until a read of the setting
// succeeds (the one made when it settles or reopens, or Check again). A
// refused read (no switch for this person) reads no setting: it hides the
// switch on its own mount and leaves the setting unknown for every other.
// The mount stays hidden through what the setting's other mounts read and
// save, a read of theirs that began before the refusal included, until a
// read of its own is let through.
// Whether a mount may show the switch is the answer to its own read, in
// whichever order the other mounts' answers arrive: a refusal hides it and a
// read let through shows it again, even when the value that read carried is
// dropped as older than what the mounts were told. A mount let through takes
// up the setting as a newly opened one does, a save's kept refusal included.
// Two mounts of one setting each read it, and the answers come back in any
// order. The first one accepted is shown by both, and an answer that began
// before it (or before a save started or answered) is dropped whole, its
// value and its failure alike: an older read never turns a confirmed switch
// back, or replaces it with a load error. A value a save left ends a load
// error on every mount, since the retry that would have ended it is dropped.
// Without `held` (a chapter's switch) the save belongs to this mount as it
// always has, and nothing of it outlives the mount.
export function useSettingSwitch(load, keys, held = null) {
  const busyWriteRef = useRef(new Set());
  const own = useRef(null);
  if (!own.current) own.current = {};
  // The setting this mount's current scope saves under; null for a save that
  // belongs to the mount.
  const target = useRef(null);
  const session = held ? formDraftSessionGeneration() : 0;
  // The setting whose kept refusal this mount holds and has not yet had on
  // screen; null once its notice has rendered.
  const kept = useRef(null);
  const [value, setValue] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const uncertain = useRef(false);
  const mark = (flag) => { uncertain.current = flag; setUnknown(flag); };
  // A read of a case's setting was refused on this mount, and none of its own
  // has been let through since.
  const denied = useRef(false);
  const deny = () => { denied.current = true; kept.current = null; setValue(null); setBusy(false); setError(null); mark(false); };
  const generation = useRef(0);
  //: Try again is removed when its read lands. The switch that
  // replaces it takes focus, so a keyboard user is not sent to the page. A
  // refused read leaves nothing of this control to focus.
  //: only when Try again still held focus as the
  // read landed, and no other control took it before the switch would.
  const switchRef = useRef(null);
  const retryRef = useRef(null);
  const focusSwitchRef = useRef(false);
  useEffect(() => {
    if (!focusSwitchRef.current) return;
    focusSwitchRef.current = false;
    const active = globalThis.document?.activeElement;
    if (!active || active === globalThis.document.body || active === retryRef.current) switchRef.current?.focus();
  });
  // Neither checked nor unchecked while what is saved is unknown.
  useEffect(() => { if (switchRef.current) switchRef.current.indeterminate = unknown; });
  // A read `after` a save changes only the value: when it fails, the switch
  // and the save's refusal stay as they are. Any read that succeeds is what
  // is saved, so it ends an unknown outcome for every mount of the setting,
  // and every mount shows it.
  // Said by SettingSaveNotice; it stays kept until that has rendered.
  const takeKept = ({ owner, id }) => {
    const failure = heldFailure(owner, id, own.current);
    kept.current = failure ? { owner, id } : null;
    setError(failure);
  };
  // What a mount of a case's setting takes up when it opens, and when a read
  // of its own is let through after a refusal with a value too old to show.
  const join = (setting, current) => {
    const { owner, id } = setting;
    denied.current = false;
    const running = heldWrite(owner, id);
    if (running) {
      // Pending on what the save's own mount showed; its answer brings the value.
      setValue(running.base); setBusy(true);
      return;
    }
    takeKept(setting);
    // Still unknown from a save this mount was not on screen for: the
    // switch is held on what that save's mount showed until this read lands.
    const left = heldUnknown(owner, id);
    if (left) { setValue(left.base); mark(true); }
    void read(current);
  };
  const read = (current, retried = false, after = false) => {
    const setting = target.current;
    // A case's setting has one epoch for all its mounts (src/lib/heldWrites.js).
    // A chapter's switch has only this mount, and its epoch never moves.
    const epoch = () => (setting ? heldEpoch(setting.owner, setting.id) : 0);
    const seen = epoch();
    const live = () => current === generation.current;
    const fresh = () => live() && seen === epoch();
    return load().then((result) => {
      if (!live()) return;
      if (!fresh()) {
        if (denied.current) join(setting, current);
        return;
      }
      // Checked before the commit that removes Try again or Check again.
      if (retried && retryRef.current && retryRef.current === globalThis.document?.activeElement) focusSwitchRef.current = true;
      const hidden = denied.current;
      denied.current = false;
      setValue(result); setLoadFailed(false); mark(false);
      if (hidden && setting) takeKept(setting);
      // An answer with no setting in it tells the other mounts nothing.
      if (setting && result != null) confirmHeld(setting.owner, setting.id, result);
    }, (failure) => {
      if (!live()) return;
      const none = readOffersNoSwitch(failure);
      if (!fresh()) {
        if (none && setting) { setLoadFailed(false); deny(); }
        return;
      }
      if (uncertain.current) {
        // A refused read says this person has no switch on this mount, and
        // says nothing of what is saved: the setting stays unknown for its
        // other mounts until a read of it succeeds. Any other failed read
        // leaves the outcome unknown here too, under its own notice.
        if (none) deny();
        return;
      }
      if (after) return;
      setLoadFailed(!none);
      // A refusal kept for this setting is not said here: it waits for a
      // mount that shows the switch.
      if (none && setting) deny();
    });
  };
  useEffect(() => {
    const current = ++generation.current;
    setValue(null); setBusy(false); setError(null); setLoadFailed(false); setRetrying(false); mark(false);
    kept.current = null;
    denied.current = false;
    if (!load) return undefined;
    target.current = held ? { owner: held.owner, id: held.id } : null;
    if (!held) {
      void read(current);
      return () => { generation.current += 1; };
    }
    const { owner, id } = held;
    const stop = watchHeldWrite(owner, id, (event) => {
      if (current !== generation.current) return;
      if (denied.current) {
        // Nothing the other mounts read or save shows a switch this person
        // was refused. Only the read every mount makes when a save's own read
        // failed is still made here: it is this mount's own.
        if (event.settled && event.value === undefined) void read(current, false, true);
        return;
      }
      if (event.confirmed) {
        // A read of this setting was accepted, by this mount or another, and
        // every mount shows it. One whose Try again or Check again held focus
        // hands it to the switch, as after its own read.
        if (retryRef.current && retryRef.current === globalThis.document?.activeElement) focusSwitchRef.current = true;
        setValue(event.value); setLoadFailed(false); mark(false);
        return;
      }
      kept.current = null;
      if (event.started) { setValue(event.base); setBusy(true); setError(null); return; }
      setBusy(false);
      setError(event.failure ?? null);
      // A refusal the registry keeps stays there until SettingSaveNotice has
      // rendered it on some mount: this one may be left first.
      if (event.failure) kept.current = { owner, id };
      if (event.value !== undefined) {
        // What the save left is the setting, so a load error from before it
        // ends here: the read Try again started is from before the save and
        // is dropped. Try again hands its focus to the switch, as after a read.
        if (retryRef.current && retryRef.current === globalThis.document?.activeElement) focusSwitchRef.current = true;
        setValue(event.value); setLoadFailed(false);
        return;
      }
      // The save's own read of the setting failed as well, so what the save
      // left is not known: say so, and read once more.
      if (event.unknown) { mark(true); setLoadFailed(false); }
      void read(current, false, true);
    });
    join(target.current, current);
    return () => { generation.current += 1; stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...keys, session]);
  function said() {
    const waiting = kept.current;
    if (!waiting) return;
    kept.current = null;
    showedHeldFailure(waiting.owner, waiting.id, own.current);
  }
  async function retry() {
    const current = generation.current;
    //: the retry lock belongs to one scope (one case or chapter), so a
    // retry still running for the one the person left never refuses this one.
    return runBusyWrite(busyWriteRef, `retrying:${current}`, async (releaseBusyWrite) => {
      setRetrying(true);
      try { await read(current, true); } finally {
        if (current === generation.current) setRetrying(false);
        releaseBusyWrite();
      }
    });
  }
  async function change(save, confirmed) {
    return runBusyWrite(busyWriteRef, "busy", async (releaseBusyWrite) => {
      try {
        const current = generation.current;
        const setting = target.current;
        if (setting && uncertain.current) return;
        const settle = setting && beginHeldWrite(setting.owner, setting.id, value);
        if (setting && !settle) return;
        if (!setting) { setBusy(true); setError(null); }
        let next = confirmed;
        let failure = null;
        try {
          await save();
          try { next = await load(); } catch { failure = "reload"; }
        } catch (cause) {
          next = undefined; failure = sharedDemoPracticeRefusalKey(cause) ? "practice" : "save";
          // A save that answers with a failure may still have been saved, so
          // the setting is read again before the hold ends, and the refusal
          // is said beside what that read finds. When that read fails too,
          // nothing says which value is saved.
          if (setting) { try { next = await load(); } catch { failure = "unconfirmed"; } }
        }
        if (setting) {
          // A later mount reads the setting itself, so only a failed save waits for it.
          settle(failure === "unconfirmed" ? { failure, unknown: true } : { value: next, failure }, failure === "save" || failure === "practice" || failure === "unconfirmed");
          return;
        }
        if (current !== generation.current) return;
        if (next !== undefined) setValue(next);
        setError(failure);
        setBusy(false);
      } finally { releaseBusyWrite(); }
    });
  }
  return { value, busy, error, unknown, change, loadFailed, retrying, retry, said, switchRef, retryRef };
}

// What a case's switch says under itself about its last save. While what is
// saved is unknown: that, by `id` (the held switch is described by it), and
// Check again. Otherwise the save's refusal, if any, and onSaid once that
// refusal is on screen (the hook's `said`).
export function SettingSaveNotice({ error, unknown = false, id, retrying, onRetry, retryRef, onSaid }) {
  const { t } = useLang();
  const refusalShown = Boolean(error) && !unknown;
  useEffect(() => { if (refusalShown) onSaid?.(); });
  if (unknown) {
    return <>
      <p id={id} role="alert">{t("casework.workspace.settingUnconfirmed")}</p>
      <BusyButton ref={retryRef} type="button" pending={retrying} onClick={() => void onRetry()}>{t("casework.workspace.settingCheckAgain")}</BusyButton>
    </>;
  }
  return error ? <p role="alert">{t(SWITCH_ERROR_KEYS[error])}</p> : null;
}

export function SettingLoadFailed({ messageKey, retrying, onRetry, retryRef }) {
  const { t } = useLang();
  return <>
    <p role="alert">{t(messageKey)}</p>
    <BusyButton ref={retryRef} type="button" pending={retrying} onClick={() => void onRetry()}>{t("access.retry")}</BusyButton>
  </>;
}
