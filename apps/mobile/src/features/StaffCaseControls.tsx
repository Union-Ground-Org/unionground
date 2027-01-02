import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Body, Button, Notice } from '../components/ui';
import { TextInput } from '../components/Text';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { withReadDeadline } from '../lib/readDeadline';
import type { RetainedAttempt, RetainedDraft } from '../lib/retainedDraft';
import { useBusinessRequests, useBusinessWriter } from '../lib/useBusinessWriter';
import { staffCaseFailure, StaffCaseError, type StaffCaseFailure } from '../services/staffCaseTools';
import type { MobileSessionWriter } from '../services/supabase';
import type { MemberCaseDetail } from '../models/member';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { useKeptOnCasePage } from './casePageKept';
import { useStaffCaseWords } from './staffCaseCopy';
import { useStaffCaseRequest, useStaffCaseScope } from './staffCaseRequests';
export { useStaffCaseScope } from './staffCaseRequests';
export { useStaffCaseWords } from './staffCaseCopy';

type CaseReread = () => Promise<MemberCaseDetail | null>;
export type StaffCasePanelProps = { caseID: string; onChanged?: CaseReread; onRefresh?: CaseReread };

// #15200: the one reason a steward
// reads for the restriction and access controls, and for the server's refusal.
export const COORDINATOR_ONLY: { readonly en: string; readonly es: string } = {
  en: 'Only the campaign lead can change who sees this issue.',
  es: 'Solo quien sea líder de campaña puede cambiar quién ve este asunto.',
};

// The workflow and coordinator tools sit under different cards on the case route.
// Share only an invalidation, never data or draft state, within the same case scope.
// `own`: the person's own save, not a colleague's change that came up.
type CaseToolReader = (own: boolean) => void;
const caseToolReaders = new Map<string, Set<CaseToolReader>>();

// A folded tool stays mounted, so a save can end in it. Nothing in it is laid
// out then, and the page must not scroll to it. The same holds for an open
// tool inside a folded one.
const CaseToolFolded = createContext(false);

/** `caseID` and `part` name it: an open one is open again when the page has read the case anew (#15869). */
export function CaseToolDisclosure({ caseID, part, label, children }: { caseID: string; part: string; label: string; children: ReactNode | ((opening: number) => ReactNode) }) {
  const outerFolded = useContext(CaseToolFolded);
  const [open, setOpen] = useKeptOnCasePage(caseID, `tool ${part}`, false);
  const [opening, setOpening] = useState(open ? 1 : 0);
  return <View style={styles.stack}>
    <Button fitWords label={label} variant="secondary" expanded={open} onPress={() => {
      if (!open) setOpening((value) => value + 1);
      setOpen(!open);
    }} />
    {opening > 0 ? <View style={open ? styles.stack : styles.hidden} accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}>
      <CaseToolFolded.Provider value={outerFolded || !open}>{typeof children === 'function' ? children(opening) : children}</CaseToolFolded.Provider>
    </View> : null}
  </View>;
}

export function CaseToolInput({ label, hint, value, onChange, locked }: {
  label: string; hint: string; value: string; onChange: (value: string) => void; locked: boolean;
}) {
  const theme = useTheme();
  return <View style={styles.stack}>
    <Body>{label}</Body>
    <Body muted>{hint}</Body>
    <TextInput accessibilityLabel={label} accessibilityHint={hint} value={value} onChangeText={onChange} multiline editable={!locked}
      keyboardAppearance={theme.appearance} selectionColor={theme.primary}
      style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
  </View>;
}

// Record 15869: a saved form empties and grows, which put this line below the
// visible part of the page, so a saved change looked like nothing had happened.
// Each place that shows the line holds its own: a tool can show it twice.
function OutcomeLine({ outcome, busy, press, children }: { outcome: string | null; busy: boolean; press: number; children: ReactNode }) {
  const folded = useContext(CaseToolFolded);
  // Capture focus while the request is pending, before there is a line to draw.
  const line = useOutcomeInView(folded ? null : outcome, busy, press);
  if (!children) return null;
  return <View ref={line} collapsable={false}>{children}</View>;
}

/**
 * A refusal for a newer case unlocks the form also after an unanswered press, with `kept` in it. `basis`: what is stored by then, and shown.
 * So does the read that follows an unanswered press itself, where a form asks for it (`reread`): the draft then keeps the mark that a save had no answer.
 */
export function unlockAfterChange<T>(attempt: RetainedAttempt<T> | null, kept: T, basis?: () => string): RetainedAttempt<T> | null {
  return attempt && { ...attempt, settle: (outcome) => attempt.settle(
    typeof outcome === 'object' && 'failed' in outcome && (outcome.failed === 'caseChanged' || outcome.failed === 'unconfirmed') ? { failed: outcome.failed, afterRead: { value: kept, basis: basis?.() ?? '' }, ...(outcome.failed === 'unconfirmed' ? { unanswered: true } : {}) } : outcome) };
}

// What a tool says about a newer version: the words, also with what is stored now (null
// when it could not be read), and whether that read says the case is no longer theirs.
type ChangedWords<T> = {
  refused: string | ((now: T | null) => string); unanswered: string | ((now: T | null) => string); gone?: (now: T) => boolean;
};

/**
 * The phone does not guess what became of a save
 * without an answer. The case is read again, the typed words stay, and the person
 * saves again if needed: that press is judged by the version on screen, like any
 * other, so a late first save and a second one can never both go through. Until
 * then the words stay on screen, locked (`tool.wait`), also when the screen was left
 * and nothing could be read since. Here they are given back after the case was read.
 * The draft stays marked (`unanswered`) until a save is answered or the words are given
 * up, and so long a read that merely fails locks the words again and hides nothing (#17080).
 */
export function useWordsAfterNoAnswer<T>(draft: Pick<RetainedDraft<T>, 'pending' | 'unanswered' | 'isUnanswered' | 'begin'>, kept: T, tool: { loaded: boolean; busy: boolean; unread: boolean; wait: () => void; keepWhile: (unanswered: () => boolean) => void }, basis?: () => string) {
  useLayoutEffect(() => { tool.keepWhile(draft.isUnanswered); });
  const back = draft.pending === 'uncertain' && tool.loaded && !tool.busy && !tool.unread;
  useEffect(() => {
    if (back) unlockAfterChange(draft.begin(), kept, basis)?.settle({ failed: 'unconfirmed' });
    // Once for each such save: `back` ends with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [back]);
  const away = (draft.pending === 'uncertain' || draft.unanswered) && !tool.loaded && !tool.busy && !tool.unread;
  useEffect(() => {
    if (away) tool.wait();
    // Once for each such screen: `unread` ends it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [away]);
}

export function useCaseTool<T>(caseID: string, load: (writer: MobileSessionWriter, caseID: string) => Promise<T>, onChanged?: StaffCasePanelProps['onChanged'], onRefresh?: StaffCasePanelProps['onRefresh'], changedWords?: ChangedWords<T>) {
  const { sampleHat } = useApp();
  const writer = useBusinessWriter();
  const scope = useStaffCaseScope(caseID);
  const requests = useBusinessRequests(writer, scope);
  const captureRequest = useStaffCaseRequest(writer);
  const announce = useAccessibilityAnnouncementQueue(useId());
  const w = useStaffCaseWords();
  const practice = Boolean(sampleHat);
  const [result, setResult] = useState<{ value: T } | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  // A save had no answer and the case could not be read since. `waiting` says the same to a
  // read that is under way: until a good one, a refusal or Discard, a failed read hides nothing.
  const [unread, setUnread] = useState(false);
  const waiting = useRef(false);
  // A form of this tool still shows words whose save had no answer (useWordsAfterNoAnswer).
  const unanswered = useRef<() => boolean>(() => false);
  // A read said that this person may no longer open the case.
  const [closed, setClosed] = useState(false);
  const [notice, setNotice] = useState<'saved' | 'stale' | 'practice' | 'refreshFailed' | 'changedUnanswered' | StaffCaseFailure | null>(null);
  const [confirmed, setConfirmed] = useState(0);
  const [toolsVersion, invalidate] = useReducer((version: number) => version + 1, 0);
  const active = useRef(false);
  const readOrder = useRef(0);
  const deferredRead = useRef<(() => void) | null>(null);
  // Another tool of this screen saved something of the case, and it was not read here since.
  const ownSave = useRef(false);
  // The newest read, for an answer that arrives in an earlier render; and one that said the case is gone.
  const latest = useRef<{ value: T } | null>(null);
  const gone = useRef(false);
  // That was said, and no good read came since.
  const goneSaid = useRef(false);
  const latestPublish = useRef<(value: NonNullable<typeof notice>) => void>(() => undefined);
  const dispatched = useRef<{ interrupt: () => void } | null>(null);
  const pending = useRef<{
    run: (writer: MobileSessionWriter) => Promise<void>;
    matches: (data: T) => boolean;
    start?: () => RetainedAttempt<unknown> | null;
    clear?: () => void;
    retryMode: 'repeat' | 'reselect' | 'reread';
  } | null>(null);

  const savedBeside = useCallback<CaseToolReader>((own) => {
    if (own) ownSave.current = true;
    invalidate();
  }, []);

  useLayoutEffect(() => () => { dispatched.current?.interrupt(); }, []);

  useEffect(() => {
    if (practice) return;
    const readers = caseToolReaders.get(scope) ?? new Set<CaseToolReader>();
    caseToolReaders.set(scope, readers);
    readers.add(savedBeside);
    return () => {
      readers.delete(savedBeside);
      if (!readers.size) caseToolReaders.delete(scope);
    };
  }, [practice, scope, savedBeside]);

  function invalidatePeers(own: boolean) {
    for (const reread of caseToolReaders.get(scope) ?? []) {
      if (reread !== savedBeside) reread(own);
    }
  }

  const read = useCallback(async (request: ReturnType<typeof captureRequest>) => {
    const order = ++readOrder.current;
    const current = () => order === readOrder.current && request.isCurrent();
    try {
      const data = await withReadDeadline(load(request.writer, caseID));
      if (!current()) return null;
      await withReadDeadline(request.writer.session());
      if (!current()) return null;
      const next = { value: data };
      latest.current = next;
      setResult(next);
      setReadFailed(false);
      gone.current = false;
      setClosed(false);
      // The form says by itself that it could not confirm the save. Another unanswered change of the tool has only this line.
      if ((waiting.current || goneSaid.current) && !pending.current) setNotice(null);
      goneSaid.current = false;
      waiting.current = false;
      setUnread(false);
      ownSave.current = false;
      return next;
    } catch (error) {
      if (current()) {
        gone.current = error instanceof StaffCaseError && error.gone;
        if (gone.current) { waiting.current = false; setUnread(false); setClosed(true); latest.current = null; }
        // What was read here before stays on screen with those words, locked until a good read.
        else if (latest.current && unanswered.current()) { waiting.current = true; setUnread(true); }
        if (!waiting.current) { setResult(null); setReadFailed(true); }
      }
      return null;
    }
  }, [load, caseID]);

  useEffect(() => {
    if (practice) return;
    const ticket = requests.capture();
    let live = true;
    const reread = () => {
      const held = waiting.current;
      const kept = held || unanswered.current();
      const request = captureRequest(() => live && ticket.isCurrent());
      void read(request).then(() => {
        if (!kept || !request.isCurrent()) return;
        // Said once, not with every check that follows.
        if (gone.current) { if (!goneSaid.current) latestPublish.current('unavailable'); goneSaid.current = true; }
        else if (!held && waiting.current) latestPublish.current('unconfirmed');
      });
    };
    if (active.current) deferredRead.current = reread;
    else reread();
    return () => {
      live = false;
      if (deferredRead.current === reread) deferredRead.current = null;
    };
    // The route recreates onRefresh when it publishes a new case snapshot.
  }, [read, requests, practice, captureRequest, onRefresh, toolsVersion]);

  function finish() {
    active.current = false;
    const reread = deferredRead.current;
    deferredRead.current = null;
    reread?.();
  }

  const messages = {
    saved: w('Issue change saved.', 'Se guardó el cambio del asunto.'),
    stale: w('The change was saved. Refresh the issue to see it.', 'Se guardó el cambio. Actualiza el asunto para verlo.'),
    practice: w('Demo practice only. No issue change was sent.', 'Solo práctica de demostración. No se envió ningún cambio.'),
    refreshFailed: w('Could not refresh the issue. Try refreshing again before you retry the change.', 'No se pudo actualizar el asunto. Vuelve a actualizarlo antes de intentar el cambio de nuevo.'),
    signIn: w('Sign-in could not be verified. Sign in again and retry.', 'No se pudo verificar tu sesión. Inicia sesión de nuevo y vuelve a intentarlo.'),
    verification: w('The service requires a verified session. Complete verification and retry.', 'El servicio requiere una sesión verificada. Completa la verificación y vuelve a intentarlo.'),
    unavailable: w('The issue or item is no longer available to you. Refresh the issue.', 'El asunto o elemento ya no está disponible para ti. Actualiza el asunto.'),
    forbidden: w('Your current role or assignment does not permit this change.', 'Tu función o asignación actual no permite este cambio.'),
    invalid: w('The service rejected these values. Check the requirements above and retry.', 'El servicio rechazó estos valores. Revisa los requisitos indicados e inténtalo de nuevo.'),
    lockout: w('This would remove your own access. Ask another authorized issue manager to make the change.', 'Esto te quitaría el acceso. Pide a otra persona autorizada que haga el cambio.'),
    ineligible: w('This campaign lead cannot receive explicit access to this issue. Choose another person.', 'Quien elegiste como líder de campaña no puede recibir acceso explícito al asunto. Elige a otra persona.'),
    coordinatorOnly: w(COORDINATOR_ONLY.en, COORDINATOR_ONLY.es),
    // The website's own words for the outcome (src/lib/i18n/coordinatorOutcome.js). Another form that names a version brings its own.
    caseChanged: w('This issue has changed since you opened it, so the outcome was not saved. Your summary is still here. Check the issue as it is now, then confirm and save again.', 'Este asunto cambió después de que lo abriste, así que no se guardó el resultado. Tu resumen sigue aquí. Revisa cómo está el asunto ahora y luego confirma y guarda de nuevo.'),
    // After a press without an answer: that one may have been stored, so it is not denied.
    changedUnanswered: w('We couldn’t confirm that your outcome was saved. Your summary is still here. Check the issue before trying again.', 'No pudimos confirmar si se guardó tu resultado. Tu resumen sigue aquí. Revisa el asunto antes de volver a intentarlo.'),
    unconfirmed: w('We could not confirm the change. Refresh and check what was saved before choosing to retry.', 'No pudimos confirmar el cambio. Actualiza y comprueba qué se guardó antes de decidir si lo vuelves a intentar.'),
  };
  // A tool's own words are asked for only when they are said: they can speak of its form.
  function say(value: NonNullable<typeof notice>, now: T | null): string {
    const words = value === 'caseChanged' ? changedWords?.refused : value === 'changedUnanswered' ? changedWords?.unanswered : undefined;
    return (typeof words === 'function' ? words(now) : words) ?? messages[value];
  }
  function publish(value: NonNullable<typeof notice>, now: T | null = null) {
    setNotice(value);
    announce(say(value, now));
  }
  latestPublish.current = publish;
  // Who may no longer open the case is told only that: what the tool showed of it goes, too.
  async function publishGone(current: () => boolean) {
    pending.current = null;
    latest.current = null;
    gone.current = true;
    goneSaid.current = true;
    setClosed(true);
    setResult(null);
    setReadFailed(true);
    publish('unavailable');
    invalidatePeers(false);
    await refreshRoute(current, onRefresh);
  }

  // The words of an unanswered save are on screen, and the case was not read since.
  function wait() {
    waiting.current = true;
    setUnread(true);
    publish('unconfirmed');
  }

  async function refreshRoute(current: () => boolean, reread: CaseReread | undefined) {
    if (!current() || !reread) return false;
    try {
      const fresh = await withReadDeadline(reread());
      // The route only returns a row when this reread actually published it.
      return current() && fresh?.item.id === caseID;
    } catch { // swallow-ok: refresh feedback stays visible when the route read fails.
      return false;
    }
  }

  async function refresh(observe?: (data: T) => boolean) {
    if (active.current || practice) return;
    const ticket = requests.capture();
    const request = captureRequest(ticket.isCurrent);
    active.current = true;
    setBusy(true);
    setChecked(false);
    announce(w('Refreshing issue tools…', 'Actualizando las herramientas del asunto…'));
    const held = waiting.current || unanswered.current();
    try {
      const fresh = await read(request);
      if (!request.isCurrent()) return;
      if (held && gone.current) { await publishGone(request.isCurrent); return; }
      const routeFresh = fresh && await refreshRoute(request.isCurrent, onRefresh);
      if (!request.isCurrent()) return;
      if (!fresh || !routeFresh) {
        if (notice !== 'stale' && notice !== 'unconfirmed') publish(waiting.current ? 'unconfirmed' : 'refreshFailed');
        return;
      }
      setChecked(true);
      if (pending.current?.matches(fresh.value)) {
        const clear = pending.current.clear;
        pending.current = null;
        clear?.();
        publish('saved');
      } else if (pending.current) publish('unconfirmed');
      else if (observe?.(fresh.value)) publish('saved');
      else setNotice(null);
    } finally {
      finish();
      if (ticket.isCurrent()) setBusy(false);
    }
  }

  async function save(run: (scopedWriter: MobileSessionWriter) => Promise<void>, matches: (value: T) => boolean, start?: () => RetainedAttempt<unknown> | null, clear?: () => void, retryHeld = false, retryMode: 'repeat' | 'reselect' | 'reread' = 'repeat', stored?: (value: T) => void) {
    // `reread`: the case was read again after a press without an answer, so nothing is left to check first.
    if (active.current || ((pending.current || (retryHeld && retryMode !== 'reread')) && !checked)) return;
    if (practice) { publish('practice'); return; }
    if (waiting.current) return;
    const repeated = retryHeld || !!pending.current;
    const ticket = requests.capture();
    const attempt = start?.();
    if (start && !attempt) return;
    active.current = true;
    readOrder.current += 1;
    setBusy(true);
    setChecked(false);
    setNotice(null);
    announce(w('Saving issue change…', 'Guardando el cambio del asunto…'));
    let canDispatch = true;
    const request = captureRequest(ticket.isCurrent, () => canDispatch);
    dispatched.current = { interrupt: () => { canDispatch = false; attempt?.settle('uncertain'); } };
    let acknowledged = false;
    // Who may no longer open the case is told only that.
    const isGone = (fresh: { value: T } | null) => (fresh ? changedWords?.gone?.(fresh.value) === true : request.isCurrent() && gone.current);
    const hold = async () => {
      if (retryMode === 'reread') {
        waiting.current = true;
        const fresh = await read(captureRequest(request.isCurrent));
        if (isGone(fresh)) {
          // Still without an answer, should the case be readable again.
          attempt?.settle('uncertain');
          await publishGone(request.isCurrent);
          return;
        }
        await refreshRoute(request.isCurrent, onRefresh);
        if (!fresh) setUnread(true);
        attempt?.settle(fresh ? { failed: 'unconfirmed' } : 'uncertain');
        if (!request.isCurrent()) return;
        if (fresh) stored?.(fresh.value);
        publish(fresh ? 'changedUnanswered' : 'unconfirmed', fresh?.value ?? null);
        return;
      }
      attempt?.settle('uncertain');
      pending.current = { run, matches, start, clear, retryMode };
      publish('unconfirmed');
    };
    const retire = () => {
      if (ticket.isCurrent() && !request.loginCurrent()) {
        // The old render may still be visible until Auth commits the new login.
        attempt?.settle('done');
        pending.current = null;
        setResult(null);
      } else {
        // Nothing was read since, so the words stay locked until something is.
        if (retryMode === 'reread') { waiting.current = true; setUnread(true); setNotice('unconfirmed'); }
        attempt?.settle('uncertain');
      }
    };
    try {
      await withReadDeadline(run(request.writer));
      canDispatch = false;
      const proof = await checkBusinessContinuation(request.writer, request.isCurrent);
      if (proof === 'changed') { retire(); return; }
      if (proof === 'unavailable') { await hold(); return; }
      acknowledged = true;
      pending.current = null;
      attempt?.settle('done');
      clear?.();
      invalidatePeers(true);
      const fresh = await read(captureRequest(request.isCurrent));
      const routeFresh = await refreshRoute(request.isCurrent, onChanged);
      if (request.isCurrent()) publish(fresh && routeFresh ? 'saved' : 'stale');
    } catch (error) {
      canDispatch = false;
      if (!request.isCurrent()) { retire(); return; }
      if (acknowledged) { publish('stale'); return; }
      const reason = staffCaseFailure(error);
      if (reason === 'unconfirmed') {
        const proof = await checkBusinessContinuation(request.writer, request.isCurrent);
        if (proof === 'changed') { retire(); return; }
        // Nobody knows whose the next version is: only an answered save counts as the person's own.
        if (proof === 'current') invalidatePeers(false);
        await hold();
      } else if (reason === 'caseChanged') {
        // The answer settles an earlier unanswered try too. What is stored now decides:
        // this person's own save, or a newer case, which is shown beside the refusal.
        const fresh = await read(captureRequest(request.isCurrent));
        if (isGone(fresh)) {
          attempt?.settle({ failed: 'unavailable' });
          await publishGone(request.isCurrent);
          return;
        }
        const own = !!fresh && matches(fresh.value);
        invalidatePeers(own);
        const routeFresh = await refreshRoute(request.isCurrent, onRefresh);
        pending.current = null;
        attempt?.settle(own ? 'done' : { failed: reason });
        if (own) clear?.();
        if (fresh && repeated && request.isCurrent()) stored?.(fresh.value);
        if (request.isCurrent()) publish(own ? routeFresh ? 'saved' : 'stale' : repeated ? 'changedUnanswered' : reason, fresh?.value ?? null);
      } else {
        attempt?.settle({ failed: reason });
        if (error instanceof StaffCaseError && error.gone) await publishGone(request.isCurrent);
        else publish(reason);
      }
    } finally {
      canDispatch = false;
      dispatched.current = null;
      finish();
      if (ticket.isCurrent()) setBusy(false);
    }
  }

  const uncertain = !!pending.current;
  const reselect = pending.current?.retryMode === 'reselect';
  const forget = () => {
    pending.current?.clear?.();
    pending.current = null;
    setChecked(false);
    // Another change was given up: the words of an unanswered save wait on for a good read, asked for here.
    if (waiting.current && unanswered.current()) { setNotice('unconfirmed'); invalidate(); return; }
    // The latest check had failed: what is shown of the case is read again.
    if (waiting.current) invalidate();
    waiting.current = false;
    setUnread(false);
    setNotice(null);
  };
  const confirmObserved = (clear: () => void) => {
    if (!checked || !captureRequest(requests.capture().isCurrent).isCurrent()) return;
    clear();
    forget();
    // Nothing is sent, so no busy time notes the field held at this press.
    setConfirmed((count) => count + 1);
    publish('saved');
  };
  const feedback = (held = false, observe?: (data: T) => boolean, canRetry = true) => <>
    {practice && notice !== 'practice' ? <Body muted>{messages.practice}</Body> : null}
    {/* publish() speaks it; a saved change does not carry the refusals' red mark. */}
    <OutcomeLine outcome={notice} busy={busy} press={confirmed}>
      {notice === 'saved' && !held ? <Body>{messages.saved}</Body> : notice || held
        ? <Notice accessibilityRole="alert">{notice ? say(notice, result?.value ?? null) : messages.unconfirmed}</Notice> : null}
    </OutcomeLine>
    {readFailed && !notice ? <Notice accessibilityRole="alert">{w('Issue tools could not load.', 'No se pudieron cargar las herramientas del asunto.')}</Notice> : null}
    {uncertain && checked && reselect ? <Body muted>{w('Discard the pending change and select the grant again to retry.', 'Descarta el cambio pendiente y vuelve a seleccionar el permiso para intentarlo de nuevo.')}</Body> : null}
    {uncertain && checked && !unread && !reselect && canRetry ? <Button fitWords label={w('Retry the change', 'Volver a intentar el cambio')} busy={busy} variant="secondary"
      onPress={() => {
        const change = pending.current;
        if (change?.retryMode === 'repeat') void save(change.run, change.matches, change.start, change.clear, true);
      }} /> : null}
    {readFailed || uncertain || held || unread || notice === 'stale' || notice === 'unavailable' || notice === 'refreshFailed'
      ? <Button fitWords label={w('Refresh and check', 'Actualizar y comprobar')} busy={busy} variant="secondary" onPress={() => { void refresh(observe); }} /> : null}
  </>;
  // `readable`: a form may show the words of an unanswered save also when only failed reads were made here.
  return { data: result?.value, loaded: result !== null, readable: result !== null || (readFailed && !closed), readFailed, practice, busy, checked, uncertain, unread, wait, keepWhile: (until: () => boolean) => { unanswered.current = until; },
    // The notice already says of the form's own save that it could not be confirmed. About another change of the tool it does not.
    warns: notice === 'changedUnanswered' || (notice === 'unconfirmed' && !uncertain), save, forget, feedback, refresh, confirmObserved, writer, ownSave: () => ownSave.current, latest: () => latest.current?.value ?? null };
}

const styles = StyleSheet.create({
  stack: { gap: spacing.sm },
  hidden: { display: 'none' },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, padding: spacing.sm, fontSize: 16 },
});
