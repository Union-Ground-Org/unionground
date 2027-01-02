import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions, type NativeSyntheticEvent, type ScrollView, type TextLayoutEventData } from 'react-native';
import * as Crypto from 'expo-crypto';

import type { BottomSheetProps } from '../components/BottomSheet';
import { DisabledStateBoundary } from '../components/DisabledStateBoundary';
import { LengthCounter } from '../components/LengthCounter';
import { SheetAnswer } from '../components/SheetAnswer';
import { SwitchControl } from '../components/SwitchControl';
import { Text, TextInput } from '../components/Text';
import { Body, Button, Card, Heading, InnerTile, Notice, Screen, SearchField, StateMessage, StatusPill, useOutcomeAnnouncement } from '../components/ui';
import { usePillWrap } from '../components/usePillWrap';
import { useWordFit } from '../components/useWordFit';
import { keepTyped } from '../../../../src/features/organizerPeople/unsavedDraft.js';
import { zonePlaceLabel } from '../../../../src/lib/groupTimeZoneModel.js';
import { coordinatorPeopleT, formatCoordinatorPeopleMoment, type CoordinatorPeopleCopyKey } from '../lib/coordinatorPeopleCopy';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { usePageWidth } from '../lib/sideTabTools';
import type { RequestGeneration } from '../lib/requestGeneration';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import {
  CoordinatorPeopleError,
  NEXT_STEP_MAX,
  PEOPLE_QUERY_MAX,
  PEOPLE_QUERY_MIN,
  PEOPLE_SEARCH_LIMIT,
  addCoordinatorPeopleMember,
  isCoordinatorPeopleDenied,
  listCoordinatorPeopleLists,
  loadCoordinatorPeopleHistory,
  loadCoordinatorPeoplePage,
  loadCoordinatorPeoplePerson,
  searchCoordinatorPeopleCandidates,
  updateCoordinatorPeopleCurrent,
  type CoordinatorPeopleCandidate,
  type CoordinatorPeopleFilterCounts,
  type CoordinatorPeopleFilters,
  type CoordinatorPeopleGoal,
  type CoordinatorPeopleHistoryCursor,
  type CoordinatorPeopleHistoryEntry,
  type CoordinatorPeopleList,
  type CoordinatorPeoplePage,
  type CoordinatorPeopleStage,
  type CoordinatorPersonCurrent,
  type CoordinatorPersonRecord,
} from '../services/coordinatorPeople';
import type { MobileSessionWriter } from '../services/supabase';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, pairedFieldsMaxFontScale, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { usePeopleUpdates, type DraftChanges, type KeptUpdate, type PeopleUpdates, type SaveState, type UnconfirmedSave } from './peopleUpdates';

// #13238: phone Coordinator People workspace (card grid, counted filter pills,
// whole-list goal progress bar, stage/next-step/follow-up updates with conflict
// reload & retained unsaved draft, contact timeline, and adding a member of the
// list's chapter by name, #15872). A Coordinator sees the selected chapter's
// lists.

type PageQuery = CoordinatorPeopleFilters & { cursor: string | null };
type Phase = 'loading' | 'ready' | 'error' | 'revoked';
type Outcome = { key: CoordinatorPeopleCopyKey; vars?: Record<string, string>; person?: CoordinatorPersonRecord };
type ActiveWrite = 'save' | 'contact' | 'reload' | null;

const EMPTY_FILTERS: CoordinatorPeopleFilters = { chapter: null, stage: null, followUp: false };
const INITIAL_QUERY: PageQuery = { ...EMPTY_FILTERS, cursor: null };
// Person cards pair from a 600pt window on Android. On iPhone the same
// threshold is the grid that window leaves inside the page's side padding,
// so an ordinary phone pairs exactly as before.
const PAIRED_PEOPLE_MIN_WINDOW_WIDTH = 600;
const PAIRED_PEOPLE_MIN_GRID_WIDTH = PAIRED_PEOPLE_MIN_WINDOW_WIDTH - spacing.lg * 2;
const ACCESS_RECHECK_COPY: Record<NativeLanguage, { body: string; action: string }> = {
  en: {
    body: 'Your campaign lead access for this campaign changed or could not be confirmed yet. Check access again to continue.',
    action: 'Check access again',
  },
  es: {
    body: 'Tu acceso como líder de esta campaña cambió o aún no se pudo confirmar. Comprueba el acceso de nuevo para continuar.',
    action: 'Comprobar acceso de nuevo',
  },
};
// Lazy-load BottomSheet (matching MyWorkList.tsx) so screens importing FeatureScreen
// do not eagerly evaluate react-native-gesture-handler at module load time.
const LazyBottomSheet = lazy(async () => ({ default: (await import('../components/BottomSheet')).BottomSheet }));

function PeopleSheet(props: Omit<BottomSheetProps, 'open'>) {
  return <Suspense fallback={null}><LazyBottomSheet open {...props} /></Suspense>;
}

const sameChanges = (a: DraftChanges, b: DraftChanges) =>
  a.stageId === b.stageId && a.nextStep === b.nextStep && a.needsFollowUp === b.needsFollowUp;

// What an update opens with. Words closed unsaved belong to the person: when
// somebody else has changed them since, the form holds the newer values and the
// words stand apart, as after a reload (#15889).
function openUpdate(person: CoordinatorPersonRecord, kept: KeptUpdate | undefined, own: SaveState | undefined): KeptUpdate {
  // A revision newer than the page's opens with its own values: the page's older
  // text under it would be saved over them without a conflict.
  const newer = own && own.revision > person.revision ? own : null;
  const current: DraftChanges = newer?.stored ?? { stageId: person.stageId ?? null, nextStep: person.nextStep ?? '', needsFollowUp: Boolean(person.needsFollowUp) };
  if (!kept) return { revision: newer?.revision ?? person.revision, base: current, changes: current, unsaved: null };
  // The page can still show the values from before the sheet's own reload.
  if (kept.revision >= person.revision) return kept;
  const typed = !kept.unsaved && sameChanges(kept.changes, kept.base) ? null : keepTyped(kept.unsaved, kept.changes, kept.base);
  return { revision: person.revision, base: current, changes: current, unsaved: typed && !sameChanges(typed, current) ? typed : null };
}

const conflictKey = (own: SaveState | undefined): CoordinatorPeopleCopyKey => (own?.contactStored ? 'conflictContactStored' : 'conflict');

function isVisibleCount(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function stageLabel(stage: CoordinatorPeopleStage, language: NativeLanguage): string {
  return language === 'es' ? stage.es : stage.en;
}

// UX-UNIONGROUND-PHONE-SECTION-TABS-BREAK-WORDS-20261223 (#15602): the words of
// a filter pill. Words that wrap stay inside the outline (usePillWrap), and a
// word wider than the pill sets a smaller size instead of breaking between
// letters.
function usePillWords(text: string) {
  const fit = useWordFit(true, text, styles.pillText, 'body', 'wrapped');
  const wrap = usePillWrap();
  return {
    key: fit.remountKey,
    pill: wrap.pill,
    fitted: fit.style,
    measure: {
      allowFontScaling: fit.allowFontScaling,
      onLayout: fit.onLayout,
      onTextLayout: (event: NativeSyntheticEvent<TextLayoutEventData>) => { wrap.onTextLayout(event); fit.onTextLayout?.(event); },
    },
  };
}

// FilterPill, GoalProgressCard and PersonCard are also drawn by the Component
// Kit's entry with fictional people (CoordinatorPeopleScreen.kit.tsx, #13242).
export function FilterPill({
  label,
  count,
  selected,
  selectedWord,
  hiddenWord,
  onPress,
}: {
  label: string;
  count: number | null | undefined;
  selected: boolean;
  selectedWord: string;
  hiddenWord: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  const countText = isVisibleCount(count) ? String(count) : hiddenWord;
  const text = selected ? `${label} · ${countText} · ${selectedWord}` : `${label} · ${countText}`;
  const words = usePillWords(text);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={text}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[
        styles.pill,
        words.pill,
        {
          backgroundColor: selected ? theme.secondary : theme.card,
          borderColor: selected ? theme.primary : theme.border,
        },
      ]}
    >
      <Text
        key={words.key}
        {...words.measure}
        style={[
          styles.pillText,
          { color: selected ? theme.secondaryForeground : theme.foreground },
          selected ? typeface.controlStrong : typeface.control,
          words.fitted,
        ]}
      >
        {text}
      </Text>
    </Pressable>
  );
}

function ChoicePill({
  label,
  selected,
  selectedWord,
  busy = false,
  onPress,
}: {
  label: string;
  selected: boolean;
  selectedWord: string;
  busy?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const text = selected ? `${label} · ${selectedWord}` : label;
  const words = usePillWords(text);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={text}
      accessibilityState={{ selected, disabled: busy, busy }}
      disabled={busy}
      onPress={onPress}
      style={[
        styles.pill,
        words.pill,
        {
          backgroundColor: selected ? theme.secondary : theme.card,
          borderColor: selected ? theme.primary : theme.border,
          opacity: busy ? 0.6 : 1,
        },
      ]}
    >
      <Text
        key={words.key}
        {...words.measure}
        style={[
          styles.pillText,
          { color: selected ? theme.secondaryForeground : theme.foreground },
          selected ? typeface.controlStrong : typeface.control,
          words.fitted,
        ]}
      >
        {text}
      </Text>
    </Pressable>
  );
}

export function GoalProgressCard({
  goal,
  language,
  emptyList = false,
}: {
  goal: CoordinatorPeopleGoal | null;
  language: NativeLanguage;
  emptyList?: boolean;
}) {
  const theme = useTheme();
  const t = (key: CoordinatorPeopleCopyKey, vars?: Record<string, string | number>) => coordinatorPeopleT(language, key, vars);
  // A list with nobody on it has no other page and no filters to explain.
  const wholeListNote = emptyList ? null : <Body muted>{t('wholeListGoal')}</Body>;

  if (goal?.hidden) {
    return (
      <Card>
        <Body muted>{t('hidden')}</Body>
        {wholeListNote}
      </Card>
    );
  }
  if (!goal || !Number.isFinite(goal.completed) || goal.completed < 0 || !Number.isFinite(goal.target) || goal.target <= 0) {
    return (
      <Card>
        <Body muted>{t('noGoal')}</Body>
        {wholeListNote}
      </Card>
    );
  }

  const percent = Math.round((goal.completed / goal.target) * 100);
  const fillPercent = Math.min(100, Math.max(0, (goal.completed / goal.target) * 100));
  const heading = goal.label || t('goal');
  const progressWords = t('progress', { completed: goal.completed, target: goal.target, percent });

  return (
    <Card>
      <View style={styles.goalHeader}>
        <Text style={[styles.goalTitle, { color: theme.foreground }]}>{heading}</Text>
        <Text style={[styles.goalWords, { color: theme.foreground }]}>{progressWords}</Text>
      </View>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={`${heading}: ${progressWords}`}
        accessibilityValue={{ min: 0, max: goal.target, now: Math.min(goal.completed, goal.target) }}
        style={[styles.progressTrack, { backgroundColor: theme.tile, borderColor: theme.border }]}
      >
        <View style={[styles.progressFill, { backgroundColor: theme.primary, width: `${fillPercent}%` }]} />
      </View>
      {wholeListNote}
    </Card>
  );
}

export function PersonCard({
  person,
  stageText,
  language,
  twoColumns,
  onEdit,
  onHistory,
}: {
  person: CoordinatorPersonRecord;
  stageText: string | null;
  language: NativeLanguage;
  twoColumns: boolean;
  onEdit: (person: CoordinatorPersonRecord) => void;
  onHistory: (person: CoordinatorPersonRecord) => void;
}) {
  const theme = useTheme();
  const t = (key: CoordinatorPeopleCopyKey, vars?: Record<string, string | number>) => coordinatorPeopleT(language, key, vars);
  const contactMoment = formatCoordinatorPeopleMoment(person.lastContactAt, language, person.timeZone);
  const roleText = person.role || t('noRole');
  const chapterText = person.chapter || t('noChapter');

  return (
    <Card style={twoColumns ? styles.gridCardHalf : styles.gridCardFull} testID={`coordinator-person-card-${person.id}`}>
      <Heading level={3}>{person.name}</Heading>
      <Body muted>{`${roleText} · ${chapterText}`}</Body>
      <View style={styles.tagRow}>
        <StatusPill label={stageText || t('noStage')} tone="info" />
        {person.needsFollowUp ? <StatusPill label={t('followUp')} tone="due" /> : null}
      </View>
      <View style={[styles.detailRow, { borderTopColor: theme.line ?? theme.border }]}>
        <Text style={[styles.detailLabel, { color: theme.mutedForeground }]}>{t('lastContact')}</Text>
        <Body>{contactMoment || t('noContact')}</Body>
      </View>
      <View style={[styles.detailRow, { borderTopColor: theme.line ?? theme.border }]}>
        <Text style={[styles.detailLabel, { color: theme.mutedForeground }]}>{t('nextStep')}</Text>
        <Body>{person.nextStep || t('noStep')}</Body>
      </View>
      <View style={styles.cardActions}>
        <Button
          variant="secondary"
          label={t('updatePerson', { name: person.name })}
          onPress={() => onEdit(person)}
        />
        <Button
          variant="quiet"
          label={t('timelineButton', { name: person.name })}
          onPress={() => onHistory(person)}
        />
      </View>
    </Card>
  );
}

/** The page was left while a save was on its way: the update opens once its answer is known. */
function PersonUpdateSheet(props: Parameters<typeof CurrentPersonEditorSheet>[0]) {
  const { updates, list, person, language, onClose } = props;
  const [waitsFor, setWaitsFor] = useState(() => updates.sending.current.get(`${list.id}:${person.id}`) ?? null);
  useEffect(() => {
    let live = true;
    void waitsFor?.then(() => { if (live) setWaitsFor(null); });
    return () => { live = false; };
  }, [waitsFor]);
  if (!waitsFor) return <CurrentPersonEditorSheet {...props} />;
  const checking = coordinatorPeopleT(language, 'checkingRecord');
  return <PeopleSheet title={coordinatorPeopleT(language, 'updatePerson', { name: person.name })} onClose={onClose}>
    <View style={styles.sheetBody}><StateMessage compact loading title={checking} body={person.name} spoken={checking} /></View>
  </PeopleSheet>;
}

function CurrentPersonEditorSheet({
  writer,
  practice,
  list,
  person,
  language,
  visit,
  updates,
  onSaved,
  onClose,
  onRevoked,
}: {
  writer: MobileSessionWriter;
  practice: boolean;
  list: CoordinatorPeopleList;
  person: CoordinatorPersonRecord;
  language: NativeLanguage;
  visit: RequestGeneration;
  /** What was typed and what became of its saves, by person: both stay when the sheet or the page is left. */
  updates: PeopleUpdates;
  onSaved: (recordContact: boolean) => void;
  onClose: () => void;
  onRevoked: () => void;
}) {
  const theme = useTheme();
  const t = useCallback(
    (key: CoordinatorPeopleCopyKey, vars?: Record<string, string | number>) => coordinatorPeopleT(language, key, vars),
    [language],
  );
  const { drafts, sending } = updates;
  const unconfirmedSaves = updates.saves;
  const personKey = `${list.id}:${person.id}`;
  // By person, like the words: a refreshed list has a newer revision (#16383).
  const draftKey = personKey;
  const [opened] = useState(() => {
    const kept = drafts.current.get(personKey);
    // Without an unfinished update, or after a reload, the next contact is a new
    // one, and a lost save that the page already shows says nothing about it.
    const before = unconfirmedSaves.current.get(draftKey);
    if (before && !before.readFirst && !before.conflict && (!kept || before.reloaded)) {
      unconfirmedSaves.current.set(draftKey, { ...before, contactStored: false, overtaken: false, reloaded: false,
        attempts: before.attempts.filter((item) => item.expectedRevision >= person.revision) });
    }
    return openUpdate(person, kept, unconfirmedSaves.current.get(draftKey));
  });
  // The form stays shut until the person is read again (#16383).
  const [check, setCheck] = useState<'reading' | 'failed' | null>(() => (unconfirmedSaves.current.get(draftKey)?.readFirst ? 'reading' : null));
  const [changes, setChanges] = useState<DraftChanges>(opened.changes);
  const [base, setBase] = useState<DraftChanges>(opened.base);
  const [revision, setRevision] = useState<number>(() => Math.max(unconfirmedSaves.current.get(draftKey)?.revision ?? 0, opened.revision));
  const [unsavedDraft, setUnsavedDraft] = useState<DraftChanges | null>(opened.unsaved);
  // However the sheet goes away, what was typed is there when it opens again.
  // So is the update itself while its contact is on record, or was sent without an
  // answer, in a save that the page does not show yet, also when the stored words
  // were typed back.
  const [errorTick, setErrorTick] = useState(0);
  const [activeWrite, setActiveWrite] = useState<ActiveWrite>(null);
  const ended = useRef(false);
  useEffect(() => {
    if (ended.current) return;
    const own = unconfirmedSaves.current.get(draftKey);
    const contactAhead = (own?.contactStored === true && (revision > person.revision || own.overtaken === true))
      || (own?.attempts.some((item) => item.recordContact && item.expectedRevision >= person.revision) ?? false);
    if (unsavedDraft || contactAhead || own?.conflict || !sameChanges(changes, base)) drafts.current.set(personKey, { revision, base, changes, unsaved: unsavedDraft });
    else drafts.current.delete(personKey);
    // activeWrite, errorTick: a save on its way, or one that just ended, is remembered in a ref.
  }, [activeWrite, base, changes, draftKey, drafts, errorTick, person.revision, personKey, revision, unconfirmedSaves, unsavedDraft]);
  // A conflict found before the sheet or the page was left, or after it.
  const [conflict, setConflict] = useState(() => unconfirmedSaves.current.get(draftKey)?.conflict === true);
  const [errorKey, setErrorKey] = useState<CoordinatorPeopleCopyKey | null>(() => (conflict ? conflictKey(unconfirmedSaves.current.get(draftKey)) : null));

  const lockRef = useRef(false);
  const retryRef = useRef<{ signature: string; requestId: string } | null>(null);
  const liveRef = useRef(true);
  useEffect(() => {
    liveRef.current = true;
    return () => { liveRef.current = false; };
  }, []);

  const errorMessage = errorKey ? t(errorKey) : null;
  useAlertAnnouncement(check === 'failed' ? t('checkFailed') : errorMessage, errorTick);

  const pending = activeWrite !== null;

  const save = useCallback(async (recordContact: boolean) => {
    if (lockRef.current || conflict) return;
    // #16055: every demo visitor is the same person, so nothing is sent.
    if (practice) {
      setErrorKey('practiceOnly');
      setErrorTick((value) => value + 1);
      return;
    }
    lockRef.current = true;
    setActiveWrite(recordContact ? 'contact' : 'save');
    setErrorKey(null);
    const visitTicket = visit.capture();
    const snapshot: DraftChanges = {
      stageId: changes.stageId ?? null,
      nextStep: changes.nextStep,
      needsFollowUp: Boolean(changes.needsFollowUp),
    };
    // Everything below is written for the person, not for this sheet: the answer can
    // come after the sheet or the page was left. When the access is gone these are new
    // and empty (peopleUpdates.ts), so a late answer reaches nobody else's update.
    const state = (): SaveState => unconfirmedSaves.current.get(draftKey) ?? { revision, attempts: [], contactStored: false, stored: base };
    const know = (more: Partial<SaveState>) => { unconfirmedSaves.current.set(draftKey, { ...state(), ...more }); };
    const contactStored = () => state().contactStored;
    // Noted before it is sent.
    const note = (entry: UnconfirmedSave) => {
      const before = state();
      const sameRev = before.attempts.filter((item) => item.expectedRevision === entry.expectedRevision && item.requestId !== entry.requestId);
      know({ revision: entry.expectedRevision, attempts: [...sameRev, entry], stored: before.revision === entry.expectedRevision ? before.stored : base });
    };
    // Refused for good, so it is not stored.
    const strike = (entry: UnconfirmedSave) => { know({ attempts: state().attempts.filter((item) => item.requestId !== entry.requestId) }); };
    // The refusal itself can say that this save's contact is on record (#16383). For the revision
    // the form stands over it is the conflict, too, and that is noted with it: the page can be left
    // before older saves were asked about (#16739).
    const noteStoredContact = (error: unknown, expectedRevision: number) => {
      if (error instanceof CoordinatorPeopleError && error.contactStored) know({ contactStored: true, overtaken: true, ...(expectedRevision === revision ? { conflict: true } : {}) });
    };
    const onDenied = () => { if (visitTicket.isCurrent()) onRevoked(); };
    const here = () => liveRef.current && visitTicket.isCurrent();
    const send = (entry: UnconfirmedSave) => updateCoordinatorPeopleCurrent(writer, { listId: list.id, memberId: person.id, ...entry }, { onDenied });
    const isConflict = (error: unknown): boolean => error instanceof CoordinatorPeopleError && error.reason === 'conflict';
    const failed = (error: unknown) => {
      if (isCoordinatorPeopleDenied(error)) {
        if (visitTicket.isCurrent()) onRevoked();
        return;
      }
      if (isConflict(error)) know({ attempts: [], conflict: true });
      if (!here()) return;
      if (isConflict(error)) setConflict(true);
      setErrorKey(isConflict(error) ? conflictKey(state()) : error instanceof CoordinatorPeopleError && error.reason === 'invalid' ? 'invalidUpdate' : 'saveFailed');
      setErrorTick((value) => value + 1);
    };
    let settled = () => {};
    const answer = new Promise<void>((resolve) => { settled = resolve; });
    const sendingNow = sending.current;
    sendingNow.set(draftKey, answer);
    const release = () => {
      if (sendingNow.get(draftKey) === answer) sendingNow.delete(draftKey);
      settled();
      lockRef.current = false;
      if (liveRef.current) setActiveWrite(null);
    };
    const finish = () => {
      ended.current = true;
      drafts.current.delete(personKey);
      if (here()) {
        unconfirmedSaves.current.delete(draftKey);
        onSaved(recordContact);
      } else {
        // The page that opens this person next may still show them as before.
        unconfirmedSaves.current.set(draftKey, { revision, attempts: [], contactStored: false, stored: snapshot, readFirst: true });
      }
    };
    // Which of these own saves the server holds as its latest. Their revision is
    // superseded, so sending one again never writes: it is answered or refused.
    // 'left': the page was left before all of them were asked about.
    const findStored = async (saves: UnconfirmedSave[]) => {
      for (const prior of saves) {
        if (!visitTicket.isCurrent()) return 'left';
        try {
          const reply = await send(prior);
          if (reply && Number.isSafeInteger(reply.revision) && reply.revision > prior.expectedRevision) return { prior, revision: reply.revision };
        } catch (checkError) {
          if (!isConflict(checkError)) throw checkError;
          noteStoredContact(checkError, prior.expectedRevision);
        }
      }
      return null;
    };
    try {
      // #16383: on a refreshed list a contact sent before it meets no conflict, so
      // whether it is on record is asked before anything else is sent.
      const lostContacts = contactStored() ? [] : state().attempts.filter((item) => item.recordContact && item.expectedRevision < revision);
      if (lostContacts.length) {
        const found = await findStored(lostContacts);
        if (found === 'left') return;
        know({ attempts: state().attempts.filter((item) => !lostContacts.includes(item)), contactStored: found !== null || contactStored() });
        if (found && found.revision === revision && sameChanges(snapshot, found.prior.changes)) { finish(); return; }
        if (!visitTicket.isCurrent()) return;
      }
      const stampContact = recordContact && !contactStored();
      const signature = JSON.stringify([revision, snapshot, stampContact]);
      if (retryRef.current?.signature !== signature) {
        retryRef.current = { signature, requestId: Crypto.randomUUID() };
      }
      const attempt: UnconfirmedSave = {
        expectedRevision: revision,
        requestId: retryRef.current.requestId,
        changes: snapshot,
        recordContact: stampContact,
      };
      note(attempt);
      try {
        await send(attempt);
        finish();
        return;
      } catch (error) {
        if (!isConflict(error)) {
          if (error instanceof CoordinatorPeopleError && error.reason === 'invalid') strike(attempt);
          throw error;
        }
        strike(attempt);
        noteStoredContact(error, attempt.expectedRevision);
        // #16272: before treating PT409 as another change, check whether one of
        // this sheet's own unconfirmed attempts on this revision is the server's
        // stored revision. Replaying the prior requestId at an already-superseded
        // expectedRevision cannot write; it returns the stored record only when
        // that exact own save is still the latest revision.
        const found = await findStored(state().attempts.filter((item) => item.expectedRevision === revision));
        if (found === 'left') return;
        if (!found) throw error;
        const matchedPrior = found.prior;
        const nextRevision = found.revision;
        know({ revision: nextRevision, attempts: [], contactStored: contactStored() || matchedPrior.recordContact, stored: matchedPrior.changes });
        // The stored save is what the form now stands over.
        if (liveRef.current) { setRevision(nextRevision); setBase(matchedPrior.changes); }
        else {
          const kept = drafts.current.get(personKey);
          if (kept) drafts.current.set(personKey, { ...kept, revision: nextRevision, base: matchedPrior.changes });
        }
        if (sameChanges(attempt.changes, matchedPrior.changes) && (!stampContact || matchedPrior.recordContact)) {
          finish();
          return;
        }
        if (!visitTicket.isCurrent()) return;
        const nextRecordContact = stampContact && !matchedPrior.recordContact;
        const nextAttempt: UnconfirmedSave = {
          expectedRevision: nextRevision,
          requestId: Crypto.randomUUID(),
          changes: attempt.changes,
          recordContact: nextRecordContact,
        };
        retryRef.current = { signature: JSON.stringify([nextRevision, attempt.changes, nextRecordContact]), requestId: nextAttempt.requestId };
        note(nextAttempt);
        try {
          await send(nextAttempt);
        } catch (nextError) {
          if (isConflict(nextError) || (nextError instanceof CoordinatorPeopleError && nextError.reason === 'invalid')) strike(nextAttempt);
          throw nextError;
        }
        finish();
      }
    } catch (error) {
      failed(error);
    } finally {
      release();
    }
  }, [base, changes, conflict, draftKey, drafts, list.id, onRevoked, onSaved, person.id, personKey, practice, revision, sending, unconfirmedSaves, visit, writer]);

  // The person as the server has them now, or null when there is nothing to show
  // for it: the access is gone, or the sheet is.
  const readCurrent = useCallback(async () => {
    const visitTicket = visit.capture();
    const current = await loadCoordinatorPeoplePerson(
      writer,
      { listId: list.id, memberId: person.id },
      { onDenied: () => { if (visitTicket.isCurrent()) onRevoked(); } },
    );
    if (!visitTicket.isCurrent()) return null;
    if (!current || current.id !== person.id || !Number.isSafeInteger(current.revision)) {
      onRevoked();
      return null;
    }
    if (!liveRef.current) return null;
    const fresh: DraftChanges = {
      stageId: current.stageId ?? null,
      nextStep: current.nextStep ?? '',
      needsFollowUp: Boolean(current.needsFollowUp),
    };
    return { revision: current.revision, fresh };
  }, [list.id, onRevoked, person.id, visit, writer]);

  const fillForm = (current: { revision: number; fresh: DraftChanges }) => {
    setChanges(current.fresh);
    setBase(current.fresh);
    setRevision(current.revision);
  };

  // #16383: after Cancel on a save without an answer the page may show an older
  // next step than the stored one, so the form waits for the stored one.
  const readFirst = useCallback(async () => {
    const visitTicket = visit.capture();
    setCheck('reading');
    try {
      const current = await readCurrent();
      if (!current) return;
      unconfirmedSaves.current.set(draftKey, { revision: current.revision, attempts: [], contactStored: false, stored: current.fresh });
      fillForm(current);
      setUnsavedDraft(null);
      setCheck(null);
    } catch (error) {
      if (isCoordinatorPeopleDenied(error)) {
        if (visitTicket.isCurrent()) onRevoked();
      } else if (liveRef.current && visitTicket.isCurrent()) {
        setCheck('failed');
        setErrorTick((value) => value + 1);
      }
    }
  }, [draftKey, onRevoked, readCurrent, unconfirmedSaves, visit]);
  const readOnOpen = useRef(check === 'reading');
  useEffect(() => {
    if (!readOnOpen.current) return;
    readOnOpen.current = false;
    void readFirst();
  }, [readFirst]);

  const reload = useCallback(async () => {
    if (lockRef.current) return;
    lockRef.current = true;
    setActiveWrite('reload');
    setErrorKey(null);
    const visitTicket = visit.capture();
    try {
      const current = await readCurrent();
      if (!current) return;
      // The fetched revision belongs only to the fetched values. Preserve what
      // was typed separately; never silently resubmit it.
      setUnsavedDraft((previous) => keepTyped(previous, changes, base));
      fillForm(current);
      setConflict(false);
      retryRef.current = null;
      unconfirmedSaves.current.set(draftKey, {
        revision: current.revision, attempts: [], stored: current.fresh, reloaded: true,
        contactStored: unconfirmedSaves.current.get(draftKey)?.contactStored ?? false,
      });
    } catch (error) {
      if (isCoordinatorPeopleDenied(error)) {
        if (visitTicket.isCurrent()) onRevoked();
        return;
      }
      if (liveRef.current && visitTicket.isCurrent()) {
        setErrorKey('reloadFailed');
        setErrorTick((value) => value + 1);
      }
    } finally {
      lockRef.current = false;
      if (liveRef.current) setActiveWrite(null);
    }
  }, [base, changes, draftKey, onRevoked, readCurrent, unconfirmedSaves, visit]);

  const unsavedStage = unsavedDraft?.stageId
    ? list.stages.find((stage) => stage.id === unsavedDraft.stageId)
    : null;
  const saveBlockedReason = conflict ? t('conflict') : activeWrite !== null && activeWrite !== 'save' ? t('actionWaiting') : undefined;
  const contactBlockedReason = conflict ? t('conflict') : activeWrite !== null && activeWrite !== 'contact' ? t('actionWaiting') : undefined;
  const reloadBlockedReason = activeWrite !== null && activeWrite !== 'reload' ? t('actionWaiting') : undefined;
  const cancelBlockedReason = pending ? t('actionWaiting') : undefined;

  return (
    <PeopleSheet
        title={t('updatePerson', { name: person.name })}
        onClose={pending ? () => undefined : onClose}
        footer={
        <View style={styles.sheetFooter}>
          {check ? null : <><Button
            label={t('saveUpdate')}
            busy={activeWrite === 'save'}
            disabled={conflict || (pending && activeWrite !== 'save')}
            disabledReason={saveBlockedReason}
            onPress={() => { void save(false); }}
          />
          <Button
            variant="secondary"
            label={t('recordContact')}
            busy={activeWrite === 'contact'}
            disabled={conflict || (pending && activeWrite !== 'contact')}
            disabledReason={contactBlockedReason}
            onPress={() => { void save(true); }}
          /></>}
          {conflict ? (
            <Button
              variant="secondary"
              label={t('reloadRecord')}
              busy={activeWrite === 'reload'}
              disabled={pending && activeWrite !== 'reload'}
              disabledReason={reloadBlockedReason}
              onPress={() => { void reload(); }}
            />
          ) : null}
          <Button
            variant="quiet"
            label={t('cancel')}
            disabled={pending}
            disabledReason={cancelBlockedReason}
            onPress={() => {
              ended.current = true;
              drafts.current.delete(personKey);
              // The next contact is a new one, so it is recorded (#16383).
              const kept = unconfirmedSaves.current.get(draftKey);
              if (kept) unconfirmedSaves.current.set(draftKey, { ...kept, contactStored: false, overtaken: false, conflict: false, readFirst: kept.attempts.length > 0 });
              onClose();
            }}
          />
        </View>
      }
    >
      {check ? <View style={styles.sheetBody}>
        {check === 'reading' ? <StateMessage compact loading title={t('checkingRecord')} body={person.name} spoken={t('checkingRecord')} /> : (
          <>
            <Notice key={`check-err-${errorTick}`} accessibilityRole="alert" announce={false}>{t('checkFailed')}</Notice>
            <Button variant="secondary" label={t('retry')} onPress={() => { void readFirst(); }} />
          </>
        )}
      </View> : <View style={styles.sheetBody}>
        <Body muted>{t('currentOnly')}</Body>
        {unsavedDraft ? <SheetAnswer answer={revision}><Notice>{t('freshValues')}</Notice></SheetAnswer> : null}

        <View style={styles.fieldGroup}>
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('stage')}</Text>
          <View style={styles.pillWrap}>
            <ChoicePill
              label={t('noStage')}
              selected={changes.stageId === null}
              selectedWord={t('selected')}
              busy={pending}
              onPress={() => setChanges((prev) => ({ ...prev, stageId: null }))}
            />
            {list.stages.map((stage) => (
              <ChoicePill
                key={stage.id}
                label={stageLabel(stage, language)}
                selected={changes.stageId === stage.id}
                selectedWord={t('selected')}
                busy={pending}
                onPress={() => setChanges((prev) => ({ ...prev, stageId: stage.id }))}
              />
            ))}
          </View>
        </View>

        <View style={styles.fieldGroup}>
          <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('nextStep')}</Text>
          <Body muted>{t('nextStepLimit')}</Body>
          <TextInput
            accessibilityLabel={t('nextStep')}
            keyboardAppearance={theme.appearance}
            value={changes.nextStep}
            onChangeText={(nextStep) => setChanges((prev) => ({ ...prev, nextStep }))}
            editable={!pending}
            multiline
            maxLength={NEXT_STEP_MAX}
            style={[
              styles.textarea,
              {
                color: theme.foreground,
                backgroundColor: theme.input,
                borderColor: theme.border,
              },
            ]}
          />
          <LengthCounter value={changes.nextStep} max={NEXT_STEP_MAX} />
        </View>

        <View style={styles.switchRow}>
          <Text style={[styles.switchLabel, { color: theme.foreground }]}>{t('followUp')}</Text>
          {/* #14563: held while a save, contact or reload is in flight; the boundary says so to a screen reader. */}
          <DisabledStateBoundary disabled={pending} accessibilityRole="switch" accessibilityLabel={`${t('followUp')}, ${t('actionWaiting')}`} checked={changes.needsFollowUp}>
            <SwitchControl
              value={changes.needsFollowUp}
              onValueChange={(needsFollowUp) => setChanges((prev) => ({ ...prev, needsFollowUp }))}
              accessibilityLabel={t('followUp')}
              disabled={pending}
              busy={pending}
            />
          </DisabledStateBoundary>
        </View>

        {errorMessage ? (
          <SheetAnswer answer={errorTick}>
            <Notice accessibilityRole="alert" announce={false}>{errorMessage}</Notice>
          </SheetAnswer>
        ) : null}

        {unsavedDraft ? (
          <InnerTile testID="coordinator-people-unsaved-draft">
            <Heading level={3}>{t('unsavedDraft')}</Heading>
            <Body>{`${t('stage')}: ${unsavedStage ? stageLabel(unsavedStage, language) : t('noStage')}`}</Body>
            <Body>{`${t('nextStep')}: ${unsavedDraft.nextStep || t('noStep')}`}</Body>
            <Body>{`${t('followUp')}: ${t(unsavedDraft.needsFollowUp ? 'yes' : 'no')}`}</Body>
          </InnerTile>
        ) : null}
      </View>}
    </PeopleSheet>
  );
}

function AddMemberSheet({
  writer,
  practice,
  list,
  onPage,
  language,
  visit,
  onAdded,
  onOpenPerson,
  onAddDenied,
  onClose,
  onRevoked,
}: {
  writer: MobileSessionWriter;
  practice: boolean;
  list: CoordinatorPeopleList;
  onPage: readonly CoordinatorPersonRecord[];
  language: NativeLanguage;
  visit: RequestGeneration;
  onAdded: (candidate: CoordinatorPeopleCandidate, name: string, record: CoordinatorPersonCurrent | null) => void;
  onOpenPerson: (person: CoordinatorPersonRecord) => void;
  onAddDenied: () => void;
  onClose: () => void;
  onRevoked: () => void;
}) {
  const t = useCallback(
    (key: CoordinatorPeopleCopyKey, vars?: Record<string, string | number>) => coordinatorPeopleT(language, key, vars),
    [language],
  );
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CoordinatorPeopleCandidate[] | null>(null);
  // 'search', or the member being added: only that button shows it is busy.
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [failureTick, setFailureTick] = useState(0);
  const lockRef = useRef(false);
  const liveRef = useRef(true);
  useEffect(() => {
    liveRef.current = true;
    return () => { liveRef.current = false; };
  }, []);
  useAlertAnnouncement(failure, failureTick);
  const fail = (message: string) => { setFailure(message); setFailureTick((value) => value + 1); };

  const chapter = list.chapters[0]?.label ?? list.name;
  const trimmed = query.trim();
  const queryRule = trimmed.length < PEOPLE_QUERY_MIN ? t('searchQueryTooShort') : null;
  // The answer has only a name, so two people with one name are told apart by
  // the end of their member ID.
  const nameKey = (candidate: CoordinatorPeopleCandidate) => candidate.fullName.trim().toLocaleLowerCase(language);
  const names = (results ?? []).map(nameKey);
  const nameOf = (candidate: CoordinatorPeopleCandidate) => names.filter((name) => name === nameKey(candidate)).length > 1
    ? `${candidate.fullName} (${t('memberReference', { suffix: (candidate.userId.split('-').at(-1) ?? '').slice(-6).toUpperCase() })})`
    : candidate.fullName;
  const summary = results === null ? null
    : results.length === 0 ? t('searchNone', { chapter })
      : results.length >= PEOPLE_SEARCH_LIMIT ? t('searchFirst', { count: results.length })
        : t(results.length === 1 ? 'searchFoundOne' : 'searchFound', { count: results.length });
  useOutcomeAnnouncement(summary);

  const run = async (key: string, work: (options: { onDenied: () => void }) => Promise<void>, denied: () => void, failed: string) => {
    if (lockRef.current) return;
    lockRef.current = true;
    setBusyKey(key);
    setFailure(null);
    const visitTicket = visit.capture();
    // A refusal can arrive after the read deadline; it counts once.
    let told = false;
    const onDenied = () => { if (!told && visitTicket.isCurrent()) { told = true; denied(); } };
    try {
      await work({ onDenied });
    } catch (error) {
      if (isCoordinatorPeopleDenied(error)) onDenied();
      else if (liveRef.current && visitTicket.isCurrent()) fail(failed);
    } finally {
      lockRef.current = false;
      if (liveRef.current) setBusyKey(null);
    }
  };
  const search = () => run('search', async (options) => {
    setResults(null);
    const found = await searchCoordinatorPeopleCandidates(writer, { listId: list.id, query: trimmed }, options);
    if (liveRef.current) setResults(found);
  }, onRevoked, t('searchFailed'));
  // Without an answer the person may be on the list; adding again changes nothing.
  const add = (candidate: CoordinatorPeopleCandidate) => practice ? fail(t('practiceOnly')) : run(candidate.userId, async (options) => {
    const record = await addCoordinatorPeopleMember(writer, { listId: list.id, memberId: candidate.userId }, options);
    if (liveRef.current) onAdded(candidate, nameOf(candidate), record);
  }, onAddDenied, t('addMemberFailed', { name: nameOf(candidate) }));

  const adding = busyKey !== null && busyKey !== 'search';
  return (
    <PeopleSheet
        title={t('addMemberTitle')}
        onClose={adding ? () => undefined : onClose}
        footer={<Button variant="quiet" label={t('cancel')} disabled={adding} disabledReason={adding ? t('actionWaiting') : undefined} onPress={onClose} />}
      >
        <View style={styles.sheetBody}>
          <Body muted>{t('addMemberWho', { chapter })}</Body>
          <SearchField
            value={query}
            onChangeText={(value) => { setQuery(value.slice(0, PEOPLE_QUERY_MAX)); setResults(null); setFailure(null); }}
            placeholder={nativeUiText(language)('Worker name')}
            accessibilityLabel={t('addMemberSearchLabel')}
            onSubmit={() => { if (queryRule === null && !adding) void search(); }}
          />
          <Button
            variant="secondary"
            label={t('searchMembers')}
            busy={busyKey === 'search'}
            disabled={queryRule !== null || adding}
            disabledReason={queryRule ?? (adding ? t('actionWaiting') : undefined)}
            onPress={() => { void search(); }}
          />
          {failure ? <SheetAnswer answer={failureTick}><Notice accessibilityRole="alert" announce={false}>{failure}</Notice></SheetAnswer> : null}
          {summary ? <SheetAnswer answer={results}><Body muted>{summary}</Body></SheetAnswer> : null}
          {results?.map((candidate) => {
            const row = onPage.find((person) => person.id === candidate.userId);
            const name = nameOf(candidate);
            return (
              <InnerTile key={candidate.userId}>
                <Body fitWords>{name}</Body>
                {row ? <Body muted>{t('alreadyListed')}</Body> : null}
                {row
                  ? <Button fitWords variant="quiet" label={t('updatePerson', { name })} disabled={adding} disabledReason={adding ? t('actionWaiting') : undefined} onPress={() => onOpenPerson(row)} />
                  : (
                    <Button
                      fitWords
                      variant="secondary"
                      label={t('addMemberButton', { name })}
                      busy={busyKey === candidate.userId}
                      disabled={busyKey !== null && busyKey !== candidate.userId}
                      disabledReason={busyKey !== null && busyKey !== candidate.userId ? t('actionWaiting') : undefined}
                      onPress={() => { void add(candidate); }}
                    />
                  )}
              </InnerTile>
            );
          })}
        </View>
    </PeopleSheet>
  );
}

function PersonHistorySheet({
  writer,
  list,
  person,
  language,
  scopeKey,
  visit,
  onClose,
  onRevoked,
}: {
  writer: MobileSessionWriter;
  list: CoordinatorPeopleList;
  person: CoordinatorPersonRecord;
  language: NativeLanguage;
  scopeKey: string;
  visit: RequestGeneration;
  onClose: () => void;
  onRevoked: () => void;
}) {
  const theme = useTheme();
  const t = useCallback(
    (key: CoordinatorPeopleCopyKey, vars?: Record<string, string | number>) => coordinatorPeopleT(language, key, vars),
    [language],
  );
  const [entries, setEntries] = useState<CoordinatorPeopleHistoryEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<CoordinatorPeopleHistoryCursor | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [errorTick, setErrorTick] = useState(0);
  const historyLane = useRequestGeneration(`${scopeKey}:${list.id}:${person.id}`);
  const timeZone = person.timeZone ?? list.timeZone;

  useAlertAnnouncement(phase === 'error' ? t('timelineError') : null, errorTick);

  useEffect(() => {
    let active = true;
    const visitTicket = visit.capture();
    const ticket = historyLane.begin();
    setPhase('loading');
    setEntries([]);
    setNextCursor(null);
    void loadCoordinatorPeopleHistory(
      writer,
      {
        listId: list.id,
        memberId: person.id,
        before: null,
        beforeId: null,
      },
      { onDenied: () => { if (visitTicket.isCurrent()) onRevoked(); } },
    ).then((result) => {
      if (!active || !ticket.isCurrent() || !visitTicket.isCurrent()) return;
      setEntries(result.entries);
      setNextCursor(result.nextCursor);
      setPhase('ready');
    }).catch((error: unknown) => {
      if (isCoordinatorPeopleDenied(error)) {
        if (visitTicket.isCurrent()) onRevoked();
        return;
      }
      if (!active || !ticket.isCurrent() || !visitTicket.isCurrent()) return;
      setPhase('error');
      setErrorTick((value) => value + 1);
    });
    return () => { active = false; };
  }, [attempt, historyLane, list.id, onRevoked, person.id, visit, writer]);

  const loadOlder = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    const visitTicket = visit.capture();
    const ticket = historyLane.capture();
    setLoadingMore(true);
    try {
      const result = await loadCoordinatorPeopleHistory(
        writer,
        {
          listId: list.id,
          memberId: person.id,
          before: nextCursor.before,
          beforeId: nextCursor.id,
        },
        { onDenied: () => { if (visitTicket.isCurrent()) onRevoked(); } },
      );
      if (!ticket.isCurrent() || !visitTicket.isCurrent()) return;
      setEntries((previous) => [...previous, ...result.entries]);
      setNextCursor(result.nextCursor);
    } catch (error) {
      if (isCoordinatorPeopleDenied(error)) {
        if (visitTicket.isCurrent()) onRevoked();
        return;
      }
      if (!ticket.isCurrent() || !visitTicket.isCurrent()) return;
      setPhase('error');
      setErrorTick((value) => value + 1);
    } finally {
      if (ticket.isCurrent() && visitTicket.isCurrent()) setLoadingMore(false);
    }
  }, [historyLane, list.id, loadingMore, nextCursor, onRevoked, person.id, visit, writer]);

  return (
    <PeopleSheet
        title={t('timelineTitle', { name: person.name })}
        onClose={onClose}
        footer={
        <Button
          variant="quiet"
          label={t('timelineClose')}
          onPress={onClose}
        />
      }
    >
      <View style={styles.sheetBody}>
        {phase === 'loading' ? (
          <StateMessage compact loading title={t('timelineLoading')} body={t('timelineTitle', { name: person.name })} spoken={t('timelineLoading')} />
        ) : null}
        {phase === 'error' ? (
          <View style={styles.sheetBody}>
            <Notice key={`history-err-${errorTick}`} accessibilityRole="alert" announce={false}>
              {t('timelineError')}
            </Notice>
            <Button variant="secondary" label={t('retry')} onPress={() => setAttempt((value) => value + 1)} />
          </View>
        ) : null}
        {phase === 'ready' && entries.length === 0 ? (
          <Body muted>{t('timelineEmpty')}</Body>
        ) : null}
        {phase === 'ready' && entries.length > 0 ? (
          <View style={styles.timelineList}>
            {entries.map((entry) => {
              const moment = formatCoordinatorPeopleMoment(entry.recordedAt, language, timeZone);
              return (
                <InnerTile key={entry.id}>
                  <Text style={[styles.timelineKind, { color: theme.foreground }]}>
                    {t(entry.kind === 'contact' ? 'timelineKindContact' : 'timelineKindNextStep')}
                  </Text>
                  {moment ? <Body muted>{moment}</Body> : null}
                  {entry.kind === 'next_step' ? <Body>{entry.nextStep || t('noStep')}</Body> : null}
                </InnerTile>
              );
            })}
          </View>
        ) : null}
        {phase === 'ready' && nextCursor ? (
          <Button
            variant="secondary"
            label={t('timelineLoadOlder')}
            busy={loadingMore}
            disabled={loadingMore}
            onPress={() => { void loadOlder(); }}
          />
        ) : null}
      </View>
    </PeopleSheet>
  );
}

function CoordinatorPeopleAccessRecheck({
  refresh,
}: {
  refresh?: (reason?: 'automatic' | 'user-refresh') => Promise<void>;
}) {
  const { language } = useNativeUi();
  const [checking, setChecking] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const handleRecheck = useCallback(() => {
    if (checking || !refresh) return;
    setChecking(true);
    void refresh('user-refresh')
      .catch(() => undefined) // swallow-ok: AppProvider owns refresh failure state while zero People data is shown
      .finally(() => {
        if (mountedRef.current) setChecking(false);
      });
  }, [checking, refresh]);

  const copy = ACCESS_RECHECK_COPY[language];
  return (
    <Screen>
      <StateMessage
        title={coordinatorPeopleT(language, 'title')}
        body={copy.body}
        action={(
          <Button
            variant="secondary"
            label={copy.action}
            busy={checking}
            disabled={checking}
            onPress={handleRecheck}
          />
        )}
      />
    </Screen>
  );
}

export function CoordinatorPeopleScreen() {
  const {
    mode,
    session,
    dashboard,
    organizationID,
    chapterMemberships,
    chapterRoles,
    organizationRoles,
    authorizedRoles,
    chosenStaffRole,
    locked,
    assuranceUnavailable,
    sessionRestricted,
    sessionRestrictionPending,
    refresh,
  } = useApp();

  const selectedChapterRow = chapterMemberships.find(
    (entry) => entry.selected && (organizationID === null || entry.organizationID === null || entry.organizationID === organizationID),
  ) ?? null;
  const selectedChapterID = selectedChapterRow?.chapterID ?? dashboard?.member.chapterID ?? null;
  const selectedChapterPublishedCoordinator = Boolean(
    selectedChapterID !== null
      && chapterMemberships.some(
        (entry) => entry.chapterID === selectedChapterID
          && (organizationID === null || entry.organizationID === null || entry.organizationID === organizationID)
          && entry.chapterRoles.includes('coordinator'),
      ),
  );
  const selectedChapterPublishedOrganizationCoordinator = Boolean(
    selectedChapterID !== null
      && chapterMemberships.some(
        (entry) => entry.chapterID === selectedChapterID
          && (organizationID === null || entry.organizationID === null || entry.organizationID === organizationID)
          && entry.organizationRoles.includes('coordinator'),
      ),
  );
  // Require matching published membership AND staff-scope authority on either
  // grant path (chapter Coordinator or organization Coordinator) so a row-only
  // loss of either grant immediately hides People data and offers revalidation.
  const chapterGrantMatched = selectedChapterPublishedCoordinator && chapterRoles.includes('coordinator');
  const organizationGrantMatched = selectedChapterPublishedOrganizationCoordinator && organizationRoles.includes('coordinator');
  const selectedChapterAuthorized = selectedChapterID !== null && (chapterGrantMatched || organizationGrantMatched);

  // Key the visit on the selected chapter, both of its published Coordinator
  // grant bits, live chapter/organization grants, and the session boundary.
  // Lists for other chapters are dropped on discovery; cross-chapter viewing
  // moves to a follow-up pull request (#13238).
  const scopeKey = useMemo(
    () => JSON.stringify([
      mode,
      session?.user.id ?? null,
      dashboard?.member.id ?? null,
      organizationID,
      selectedChapterID,
      selectedChapterPublishedCoordinator,
      selectedChapterPublishedOrganizationCoordinator,
      [...chapterRoles].sort(),
      [...organizationRoles].sort(),
      [...authorizedRoles].sort(),
      chosenStaffRole,
      locked,
      assuranceUnavailable,
      sessionRestricted,
      sessionRestrictionPending,
    ]),
    [
      mode,
      session?.user.id,
      dashboard?.member.id,
      organizationID,
      selectedChapterID,
      selectedChapterPublishedCoordinator,
      selectedChapterPublishedOrganizationCoordinator,
      chapterRoles,
      organizationRoles,
      authorizedRoles,
      chosenStaffRole,
      locked,
      assuranceUnavailable,
      sessionRestricted,
      sessionRestrictionPending,
    ],
  );

  if (!selectedChapterAuthorized) {
    return <CoordinatorPeopleAccessRecheck key={scopeKey} refresh={refresh} />;
  }

  return (
    <CoordinatorPeopleVisit
      key={scopeKey}
      scopeKey={scopeKey}
      selectedChapterID={selectedChapterID}
    />
  );
}

function CoordinatorPeopleVisit({
  scopeKey,
  selectedChapterID,
}: {
  scopeKey: string;
  selectedChapterID: string;
}) {
  const { language } = useNativeUi();
  const writer = useBusinessWriter();
  const app = useApp();
  const practice = Boolean(app.sampleHat || app.storeDemo || app.sharedDemoVisit);
  const { width, fontScale } = useWindowDimensions();
  const theme = useTheme();
  // Standards 3.5 and 4.1: the cards pair by the grid's own width,
  // after the fold, safe edges, side tools, page padding and the readable
  // column; the whole window paired them in a narrow pane of an open foldable. Cards
  // are percentages of the grid, so the measured width picks only the column
  // count. Until the grid is measured, the page's usable width stands in.
  const pageWidth = usePageWidth(width);
  const [gridWidth, setGridWidth] = useState(0);
  const twoColumns = (gridWidth || pageWidth - spacing.lg * 2) >= PAIRED_PEOPLE_MIN_GRID_WIDTH && fontScale < pairedFieldsMaxFontScale;

  const t = useCallback(
    (key: CoordinatorPeopleCopyKey, vars?: Record<string, string | number>) => coordinatorPeopleT(language, key, vars),
    [language],
  );

  const [lists, setLists] = useState<CoordinatorPeopleList[] | null>(null);
  const [listId, setListId] = useState<string | null>(null);
  const [query, setQuery] = useState<PageQuery>(INITIAL_QUERY);
  const [page, setPage] = useState<CoordinatorPeoplePage | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [listAttempt, setListAttempt] = useState(0);
  const [pageAttempt, setPageAttempt] = useState(0);
  const [errorTick, setErrorTick] = useState(0);
  const [editingPerson, setEditingPerson] = useState<CoordinatorPersonRecord | null>(null);
  const [historyPerson, setHistoryPerson] = useState<CoordinatorPersonRecord | null>(null);
  const [addingMember, setAddingMember] = useState(false);
  const updates = usePeopleUpdates(app);
  const dropUpdates = updates.drop;
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  const visit = useRequestGeneration(scopeKey);
  const listLane = useRequestGeneration(scopeKey);
  const pageLane = useRequestGeneration(scopeKey);
  const revokedRef = useRef(false);
  const selectionRef = useRef<{ listId: string | null; query: PageQuery }>({ listId: null, query: INITIAL_QUERY });

  const updateSelection = useCallback((nextListId: string | null, nextQuery: PageQuery) => {
    selectionRef.current = { listId: nextListId, query: nextQuery };
  }, []);

  const revoke = useCallback(() => {
    if (!visit.capture().isCurrent() || revokedRef.current) return;
    revokedRef.current = true;
    dropUpdates();
    visit.invalidate();
    listLane.invalidate();
    pageLane.invalidate();
    updateSelection(null, INITIAL_QUERY);
    setPhase('revoked');
    setLists(null);
    setListId(null);
    setPage(null);
    setEditingPerson(null);
    setHistoryPerson(null);
    setAddingMember(false);
    setOutcome(null);
    setRefreshing(false);
  }, [dropUpdates, listLane, pageLane, updateSelection, visit]);

  // Load authorized organizing lists for this scope.
  useEffect(() => {
    if (revokedRef.current) return undefined;
    let active = true;
    const visitTicket = visit.capture();
    const request = listLane.begin();
    pageLane.invalidate();
    updateSelection(null, INITIAL_QUERY);
    setPhase('loading');
    setLists(null);
    setListId(null);
    setPage(null);
    setEditingPerson(null);
    setHistoryPerson(null);
    setAddingMember(false);

    void listCoordinatorPeopleLists(
      writer,
      { onDenied: () => { if (visitTicket.isCurrent()) revoke(); } },
    ).then((result) => {
      if (!active || !request.isCurrent() || !visitTicket.isCurrent() || revokedRef.current) return;
      // A Coordinator sees only the selected chapter's lists; any returned for
      // other chapters are dropped rather than held.
      const admitted = result.filter((item) => item.chapterId === selectedChapterID);
      const firstId = admitted[0]?.id ?? null;
      const freshQuery: PageQuery = { ...EMPTY_FILTERS, cursor: null };
      updateSelection(firstId, freshQuery);
      setLists(admitted);
      setListId(firstId);
      setQuery(freshQuery);
      if (admitted.length === 0) {
        setPhase('ready');
        setRefreshing(false);
      }
    }).catch((error: unknown) => {
      if (isCoordinatorPeopleDenied(error)) {
        if (visitTicket.isCurrent()) revoke();
        return;
      }
      if (!active || !request.isCurrent() || !visitTicket.isCurrent() || revokedRef.current) return;
      updateSelection(null, INITIAL_QUERY);
      setLists(null);
      setListId(null);
      setPage(null);
      setPhase('error');
      setRefreshing(false);
      setErrorTick((value) => value + 1);
    });
    return () => { active = false; };
  }, [listAttempt, listLane, pageLane, revoke, selectedChapterID, updateSelection, visit, writer]);

  // Load the current page whenever listId, query, or pageAttempt changes.
  useEffect(() => {
    if (!listId || revokedRef.current) return undefined;
    let active = true;
    const visitTicket = visit.capture();
    const request = pageLane.begin();
    setPhase('loading');
    setPage(null);
    setEditingPerson(null);
    setHistoryPerson(null);
    setAddingMember(false);

    void loadCoordinatorPeoplePage(
      writer,
      {
        listId,
        chapter: query.chapter,
        stage: query.stage,
        followUp: query.followUp,
        cursor: query.cursor,
      },
      { onDenied: () => { if (visitTicket.isCurrent()) revoke(); } },
    ).then((result) => {
      if (!active || !request.isCurrent() || !visitTicket.isCurrent() || revokedRef.current) return;
      if (selectionRef.current.listId !== listId) return;
      setPage(result);
      setPhase('ready');
      setRefreshing(false);
    }).catch((error: unknown) => {
      if (isCoordinatorPeopleDenied(error)) {
        if (visitTicket.isCurrent()) revoke();
        return;
      }
      if (!active || !request.isCurrent() || !visitTicket.isCurrent() || revokedRef.current) return;
      setPage(null);
      setPhase('error');
      setRefreshing(false);
      setErrorTick((value) => value + 1);
    });
    return () => { active = false; };
  }, [listId, pageAttempt, pageLane, query, revoke, visit, writer]);

  const list = lists?.find((item) => item.id === listId) ?? null;
  const noticeText = outcome ? t(outcome.key, outcome.vars) : null;
  // The answer stands first on the page. The sheet that gave it opened further
  // down, so the page goes there with it: at large text it stood out of view.
  useEffect(() => { if (outcome) scrollRef.current?.scrollTo({ y: 0, animated: false }); }, [outcome]);
  // Drawn with the name; said without it.
  useOutcomeAnnouncement(outcome ? t(outcome.key, outcome.vars && { ...outcome.vars, name: nativeUiText(language)('this person') }) : null);
  useAlertAnnouncement(phase === 'error' ? t('error') : null, errorTick);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    setOutcome(null);
    setListAttempt((value) => value + 1);
  }, []);

  const handleRetry = useCallback(() => {
    setOutcome(null);
    if (lists !== null && listId !== null) {
      setPageAttempt((value) => value + 1);
    } else {
      setListAttempt((value) => value + 1);
    }
  }, [listId, lists]);

  const selectList = useCallback((nextListId: string) => {
    if (nextListId === listId) return;
    const nextQuery: PageQuery = { ...EMPTY_FILTERS, cursor: null };
    updateSelection(nextListId, nextQuery);
    setPage(null);
    setEditingPerson(null);
    setHistoryPerson(null);
    setOutcome(null);
    setPhase('loading');
    setListId(nextListId);
    setQuery(nextQuery);
  }, [listId, updateSelection]);

  const applyFilters = useCallback((nextFilters: CoordinatorPeopleFilters) => {
    const nextQuery: PageQuery = { ...nextFilters, cursor: null };
    updateSelection(listId, nextQuery);
    setPage(null);
    setEditingPerson(null);
    setHistoryPerson(null);
    setOutcome(null);
    setPhase('loading');
    setQuery(nextQuery);
  }, [listId, updateSelection]);

  const goFirstPage = useCallback(() => {
    const nextQuery: PageQuery = { chapter: query.chapter, stage: query.stage, followUp: query.followUp, cursor: null };
    updateSelection(listId, nextQuery);
    setPage(null);
    setPhase('loading');
    setQuery(nextQuery);
  }, [listId, query.chapter, query.followUp, query.stage, updateSelection]);

  const goNextPage = useCallback(() => {
    if (!page?.nextCursor) return;
    const nextQuery: PageQuery = { chapter: query.chapter, stage: query.stage, followUp: query.followUp, cursor: page.nextCursor };
    updateSelection(listId, nextQuery);
    setPage(null);
    setPhase('loading');
    setQuery(nextQuery);
  }, [listId, page?.nextCursor, query.chapter, query.followUp, query.stage, updateSelection]);

  const handleSaved = useCallback((recordContact: boolean) => {
    if (revokedRef.current) return;
    const nextQuery: PageQuery = { ...query };
    updateSelection(listId, nextQuery);
    setEditingPerson(null);
    setOutcome({ key: recordContact ? 'contactSaved' : 'saved' });
    setQuery(nextQuery);
  }, [listId, query, updateSelection]);

  const handleAdded = useCallback((candidate: CoordinatorPeopleCandidate, name: string, record: CoordinatorPersonCurrent | null) => {
    if (revokedRef.current || !list) return;
    const nextQuery: PageQuery = { ...query };
    updateSelection(list.id, nextQuery);
    setAddingMember(false);
    // A record that was changed before belongs to somebody who was on the list
    // already. Pages are ordered by member ID, so the person may be on another
    // page: the answer itself opens their record.
    setOutcome({
      key: record && record.revision > 1 ? 'addMemberListed' : 'addMemberSuccess',
      vars: { name },
      person: record ? { ...record, id: candidate.userId, name: candidate.fullName, role: null, chapterId: list.chapterId, chapter: null, timeZone: list.timeZone } : undefined,
    });
    setQuery(nextQuery);
  }, [list, query, updateSelection]);
  // A refused member is either outside the list or the access is gone: the
  // lists are read again, and that read ends the visit when it is refused.
  const handleAddDenied = useCallback(() => {
    if (revokedRef.current) return;
    setAddingMember(false);
    setOutcome({ key: 'addMemberOutOfScope' });
    setListAttempt((value) => value + 1);
  }, []);

  if (revokedRef.current || phase === 'revoked') {
    return (
      <Screen>
        <StateMessage title={t('title')} body={t('revoked')} />
      </Screen>
    );
  }

  const chapterOptions = list?.chapters ?? [];
  const stageOptions = list?.stages.map((stage) => ({ value: stage.id, label: stageLabel(stage, language) })) ?? [];
  const counts: CoordinatorPeopleFilterCounts | null = page?.filterCounts ?? null;
  const hiddenCounts = [
    counts?.total,
    counts?.needsFollowUp,
    ...chapterOptions.map(({ value }) => counts?.chapter?.[value]),
    ...stageOptions.map(({ value }) => counts?.stage?.[value]),
  ].some((value) => !isVisibleCount(value));

  const filtered = query.chapter !== null || query.stage !== null || query.followUp;
  // The first page of the whole list has nobody on it: there is nothing to
  // filter, and "Hidden" beside every filter would say otherwise.
  const nobodyYet = page?.people.length === 0 && !filtered && query.cursor === null;
  const people = page?.people.map((row) => ({ ...row, timeZone: row.timeZone ?? list?.timeZone ?? null })) ?? [];
  const resultSummary = people.length === 0
    ? t(filtered ? 'noMatch' : 'empty')
    : hiddenCounts
      ? t('resultsHidden')
      : t(people.length === 1 ? 'resultOne' : 'results', { count: people.length });

  const hasFirstButton = query.cursor !== null;
  const hasNextButton = Boolean(page?.nextCursor);

  return (
    <Screen refreshing={refreshing} onRefresh={handleRefresh} scrollRef={scrollRef}>
      {noticeText && outcome?.key === 'addMemberOutOfScope' ? <Notice announce={false}>{noticeText}</Notice> : null}
      {noticeText && outcome?.key !== 'addMemberOutOfScope' ? <Card testID="people-outcome"><Body fitWords>{noticeText}</Body></Card> : null}
      {outcome?.person && phase === 'ready' ? (
        <Button
          fitWords
          variant="secondary"
          label={t('updatePerson', { name: outcome.vars?.name ?? outcome.person.name })}
          onPress={() => { const added = outcome.person; if (added) { setOutcome(null); setEditingPerson(added); } }}
        />
      ) : null}
      {lists && lists.length > 0 ? (
        <Card>
          <Text style={[styles.filterGroupLabel, { color: theme.foreground }]}>{t('chooseList')}</Text>
          {lists.length > 1 ? (
            <View style={styles.pillWrap}>
              {lists.map((item) => (
                <ChoicePill
                  key={item.id}
                  label={item.name}
                  selected={item.id === listId}
                  selectedWord={t('selected')}
                  onPress={() => selectList(item.id)}
                />
              ))}
            </View>
          ) : null}
          {list ? <Body fitWords>{t('selectedList', { name: list.name })}</Body> : null}
          {list?.timeZone ? <Body muted>{t('zone', { zone: zonePlaceLabel(list.timeZone, language) })}</Body> : null}
        </Card>
      ) : null}

      {phase === 'loading' ? (
        <StateMessage loading title={t('title')} body={t('loading')} />
      ) : null}

      {phase === 'error' ? (
        <StateMessage
          title={t('title')}
          body={t('error')}
          action={<Button variant="secondary" label={t('retry')} onPress={handleRetry} />}
        />
      ) : null}

      {phase === 'ready' && lists && lists.length === 0 ? (
        <StateMessage title={t('title')} body={t('noLists')} />
      ) : null}

      {phase === 'ready' && list ? (
        <>
          <Button variant="secondary" label={t('addMemberTitle')} onPress={() => { setOutcome(null); setAddingMember(true); }} />

          {/* The server hides the goal of a list with nobody on it as a small group; there is nothing to hide. */}
          {nobodyYet && page?.goal?.hidden ? null : <GoalProgressCard goal={page?.goal ?? null} language={language} emptyList={nobodyYet} />}

          {nobodyYet ? null : <><Card>
            <View style={styles.filterGroup}>
              <Text style={[styles.filterGroupLabel, { color: theme.foreground }]}>{t('chapter')}</Text>
              <View style={styles.pillWrap}>
                <FilterPill
                  label={t('all')}
                  count={counts?.total}
                  selected={query.chapter === null}
                  selectedWord={t('selected')}
                  hiddenWord={t('countHidden')}
                  onPress={() => applyFilters({ chapter: null, stage: query.stage, followUp: query.followUp })}
                />
                {chapterOptions.map(({ value, label }) => (
                  <FilterPill
                    key={value}
                    label={label}
                    count={counts?.chapter?.[value]}
                    selected={query.chapter === value}
                    selectedWord={t('selected')}
                    hiddenWord={t('countHidden')}
                    onPress={() => applyFilters({ chapter: value, stage: query.stage, followUp: query.followUp })}
                  />
                ))}
              </View>
            </View>

            <View style={styles.filterGroup}>
              <Text style={[styles.filterGroupLabel, { color: theme.foreground }]}>{t('stage')}</Text>
              <View style={styles.pillWrap}>
                <FilterPill
                  label={t('all')}
                  count={counts?.total}
                  selected={query.stage === null}
                  selectedWord={t('selected')}
                  hiddenWord={t('countHidden')}
                  onPress={() => applyFilters({ chapter: query.chapter, stage: null, followUp: query.followUp })}
                />
                {stageOptions.map(({ value, label }) => (
                  <FilterPill
                    key={value}
                    label={label}
                    count={counts?.stage?.[value]}
                    selected={query.stage === value}
                    selectedWord={t('selected')}
                    hiddenWord={t('countHidden')}
                    onPress={() => applyFilters({ chapter: query.chapter, stage: value, followUp: query.followUp })}
                  />
                ))}
              </View>
            </View>

            <View style={styles.pillWrap}>
              <FilterPill
                label={t('followUp')}
                count={counts?.needsFollowUp}
                selected={query.followUp}
                selectedWord={t('selected')}
                hiddenWord={t('countHidden')}
                onPress={() => applyFilters({ chapter: query.chapter, stage: query.stage, followUp: !query.followUp })}
              />
              {filtered ? (
                <Button
                  variant="quiet"
                  label={t('clear')}
                  onPress={() => applyFilters(EMPTY_FILTERS)}
                />
              ) : null}
            </View>

            {hiddenCounts ? <Body muted>{t('countsHidden')}</Body> : null}
          </Card>

          <Body muted>{resultSummary}</Body></>}

          {people.length === 0 ? (
            <StateMessage
              compact
              title={t('title')}
              body={resultSummary}
              action={filtered ? (
                <Button
                  variant="secondary"
                  label={t('clear')}
                  onPress={() => applyFilters(EMPTY_FILTERS)}
                />
              ) : undefined}
            />
          ) : (
            <View testID="coordinator-people-grid" style={twoColumns ? styles.gridTwoCol : styles.gridOneCol}
              onLayout={(event) => setGridWidth(event.nativeEvent.layout.width)}>
              {people.map((person) => {
                const matchedStage = stageOptions.find((stage) => stage.value === person.stageId)?.label ?? null;
                return (
                  <PersonCard
                    key={person.id}
                    person={person}
                    stageText={matchedStage}
                    language={language}
                    twoColumns={twoColumns}
                    onEdit={(row) => {
                      setHistoryPerson(null);
                      setOutcome(null);
                      setEditingPerson(row);
                    }}
                    onHistory={(row) => {
                      setEditingPerson(null);
                      setOutcome(null);
                      setHistoryPerson(row);
                    }}
                  />
                );
              })}
            </View>
          )}

          {hasFirstButton || hasNextButton ? (
            <View style={styles.paginationRow}>
              {hasFirstButton ? <Button variant="secondary" label={t('firstPage')} onPress={goFirstPage} /> : null}
              {hasNextButton ? <Button variant="secondary" label={t('nextPage')} onPress={goNextPage} /> : null}
            </View>
          ) : null}

          {addingMember ? (
            <AddMemberSheet
              key={`add:${list.id}`}
              writer={writer}
              practice={practice}
              list={list}
              onPage={people}
              language={language}
              visit={visit}
              onAdded={handleAdded}
              onOpenPerson={(row) => { setAddingMember(false); setEditingPerson(row); }}
              onAddDenied={handleAddDenied}
              onClose={() => setAddingMember(false)}
              onRevoked={revoke}
            />
          ) : null}

          {editingPerson ? (
            <PersonUpdateSheet
              key={`edit:${list.id}:${editingPerson.id}`}
              writer={writer}
              practice={practice}
              list={list}
              person={editingPerson}
              language={language}
              visit={visit}
              updates={updates}
              onSaved={handleSaved}
              onClose={() => setEditingPerson(null)}
              onRevoked={revoke}
            />
          ) : null}

          {historyPerson ? (
            <PersonHistorySheet
              key={`history:${list.id}:${historyPerson.id}`}
              writer={writer}
              list={list}
              person={historyPerson}
              language={language}
              scopeKey={scopeKey}
              visit={visit}
              onClose={() => setHistoryPerson(null)}
              onRevoked={revoke}
            />
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  goalHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: spacing.xs,
  },
  goalTitle: {
    ...typeface.heading,
    fontSize: 16,
    lineHeight: 22,
  },
  goalWords: {
    ...typeface.controlStrong,
    fontSize: 15,
    lineHeight: 20,
  },
  progressTrack: {
    height: 12,
    borderRadius: radii.pill,
    borderWidth: 1,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radii.pill,
  },
  filterGroup: {
    gap: spacing.sm,
  },
  filterGroupLabel: {
    ...typeface.controlStrong,
    fontSize: 15,
    lineHeight: 20,
  },
  pillWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  pill: {
    minHeight: minimumTouchTarget,
    minWidth: minimumTouchTarget,
    maxWidth: '100%',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillText: {
    fontSize: 14,
    lineHeight: 20,
  },
  gridOneCol: {
    gap: spacing.md,
  },
  gridTwoCol: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  gridCardFull: {
    width: '100%',
  },
  gridCardHalf: {
    width: '48%',
    flexGrow: 1,
    minWidth: 260,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  detailRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.sm,
    gap: spacing.xs,
  },
  detailLabel: {
    ...typeface.controlStrong,
    fontSize: 13,
    lineHeight: 18,
  },
  cardActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  paginationRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  sheetBody: {
    gap: spacing.md,
  },
  sheetFooter: {
    gap: spacing.sm,
  },
  fieldGroup: {
    gap: spacing.xs,
  },
  fieldLabel: {
    ...typeface.controlStrong,
    fontSize: 15,
    lineHeight: 20,
  },
  textarea: {
    ...typeface.body,
    minHeight: 108,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 16,
    lineHeight: 22,
    textAlignVertical: 'top',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  switchLabel: {
    ...typeface.control,
    fontSize: 15,
    lineHeight: 20,
    flex: 1,
  },
  timelineList: {
    gap: spacing.sm,
  },
  timelineKind: {
    ...typeface.controlStrong,
    fontSize: 15,
    lineHeight: 20,
  },
});
