import { useCallback, useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, AppState, Platform, StyleSheet, View } from 'react-native';
import { TextInput } from '../components/Text';

import { DisabledStateBoundary } from '../components/DisabledStateBoundary';
import { DockedActions } from '../components/KeyboardActionDock';
import { useKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { LengthCounter } from '../components/LengthCounter';
import { PinnedHeaderScreen } from '../components/PinnedHeader';
import { PressableScale } from '../components/PressableScale';
import { Body, Button, Card, Heading, Notice, Screen } from '../components/ui';
import { SwitchControl } from '../components/SwitchControl';
import { PUBLIC_LEARNING_GUIDES, PUBLIC_LEARNING_MAX_AGE_MS, savedAge, type PublicLearningLibrary } from '../lib/publicLearning';
import { OFFLINE_LIMITS, type OfflineAvailabilitySnapshot, type OfflineScope } from '../lib/offlineAvailability';
import { learningEditorForScope, reconcileLearningEditor, emptyLearningNoteEditor, type LearningNoteEditor, type ScopedLearningNoteEditor } from '../lib/learningNoteEditor';
import {
  readOfflineAvailability, setOfflineAvailability, saveOfflineLearningDraft,
  changeOfflineLearningDraft,
} from '../services/offlineAvailability';
import {
  readPublicLearningLibrary, setPublicLearningEnabled, downloadPublicLearningGuide,
  clearPublicLearningDownloads,
} from '../services/publicLearningDownloads';
import { nativeUiSpanish, type NativeUiKey } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
// #12825: the guide's review day in the app's date form ("Sep 28, 2026"), not ISO.
import { deviceCalendarDay } from '../lib/evidenceTimestamp';
import { localeFor } from '../../../../src/lib/i18n/format.js';
import { useApp } from '../state/AppProvider';
import { useLowData } from '../state/useLowData';
import { useTheme } from '../theme/ThemeProvider';
import { elevation } from '../theme/elevation';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { SignedOutLayout } from '../components/SignedOutLayout';
import { storageSize } from '../lib/storageSize';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';

function failureCopy(error: unknown, fallback: NativeUiKey): NativeUiKey {
  if (!(error instanceof Error)) return fallback;
  if (error.message === `A learning note can hold up to ${OFFLINE_LIMITS.maxDraftBodyChars} characters.`) {
    return 'A learning note can hold up to {count} characters.';
  }
  if (error.message === `This phone can hold ${OFFLINE_LIMITS.maxDrafts} active learning notes. Archive one to save another.`) {
    return 'This phone can hold {count} active learning notes. Archive one to save another.';
  }
  return Object.hasOwn(nativeUiSpanish, error.message) ? error.message as NativeUiKey : fallback;
}

export function OfflineAvailabilityScreen() {
  const { t, language } = useNativeUi();
  const title = t('Saved guides and notes');
  const { mode, session, dashboard, organizationID, locked, privacyCovered, offlineDraftsReady } = useApp();
  const [composer, setComposer] = useState<ScopedLearningNoteEditor | null>(null);
  // Retain only the unsaved editor in memory during a privacy cover or fresh
  // authorization. It is never rendered until this exact scope is authorized.
  useEffect(() => {
    setComposer((previous) => previous && (mode === 'signedOut' || mode === 'preview'
      || (session?.user.id && session.user.id !== previous.accountID)
      || (organizationID && organizationID !== previous.organizationID)) ? null : previous);
  }, [mode, session?.user.id, organizationID]);
  const scope = offlineDraftsReady && !locked && !privacyCovered && mode === 'authenticated' && session && dashboard && organizationID
    ? { accountID: session.user.id, organizationID } : null;
  // Saved guides and notes is one of the signed-out screens (Downloads): it
  // takes the one column, margins and corners of those screens in
  // every state, signed in too (SignedOutLayout).
  return <SignedOutLayout><PinnedHeaderScreen title={title} screenName={title} language={language}>
    <Screen>
      <PublicDownloads readOnly={locked || privacyCovered} />
      {scope ? <LearningNotes key={`${scope.accountID}:${scope.organizationID}`} scope={scope}
        editor={learningEditorForScope(composer, scope)}
        updateEditor={(update) => setComposer((previous) => ({ ...scope, ...update(learningEditorForScope(previous, scope)) }))} /> : <Card>
        <Heading level={3} fitWords>{t('Personal learning notes')}</Heading>
        <Body muted fitWords>{session
          ? t('Notes are hidden while your session is locked or revalidating. Reconnect and refresh to unlock them. Saved guides stay available here.')
          : t('Sign in and load your campaign while connected to unlock notes for that account. Saved guides stay available here.')}</Body>
      </Card>}
      <Card>
        <Heading level={3} fitWords>{t('What needs a connection?')}</Heading>
        <Body fitWords>{t('Sign-in, private records, messages, votes, issue evidence, uploads and changes saved to your campaign need a connection. They are not queued here.')}</Body>
        <Body muted fitWords>{t('Downloaded public guides expire after 30 days. Learning notes stay on this phone for up to seven days.')}</Body>
      </Card>
    </Screen>
  </PinnedHeaderScreen></SignedOutLayout>;
}

function PublicDownloads({ readOnly }: { readOnly: boolean }) {
  const { t, catalogLabel, language } = useNativeUi();
  const theme = useTheme();
  const policy = useLowData();
  const [library, setLibrary] = useState<PublicLearningLibrary | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<NativeUiKey | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [now, setNow] = useState(Date.now());
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const [reading, setReading] = useState(false);
  const [readFailed, setReadFailed] = useState(false);

  const reload = useCallback(async () => {
    if (!mounted.current || inFlight.current) return;
    inFlight.current = true;
    setReading(true);
    setNow(Date.now());
    try {
      const next = await readPublicLearningLibrary();
      if (mounted.current) { setLibrary(next); setReadFailed(false); }
    } catch {
      if (mounted.current) setReadFailed(true);
    } finally {
      inFlight.current = false;
      if (mounted.current) setReading(false);
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void reload();
    const timer = setInterval(() => { void reload(); }, 60_000);
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') void reload(); });
    return () => { mounted.current = false; clearInterval(timer); subscription.remove(); };
  }, [reload]);

  useEffect(() => {
    const remaining = (library?.downloads ?? []).map((item) => item.downloadedAt + PUBLIC_LEARNING_MAX_AGE_MS - Date.now()).filter((age) => age > 0);
    if (!remaining.length) return;
    const nextExpiry = Math.min(...remaining);
    if (nextExpiry > 60_000) return;
    const timer = setTimeout(() => setNow(Date.now()), nextExpiry);
    return () => clearTimeout(timer);
  }, [library, now]);

  async function run(label: string, action: () => Promise<PublicLearningLibrary>) {
    if (busy || readOnly) return;
    setBusy(label); setError(null);
    try {
      const next = await action();
      if (mounted.current) { setLibrary(next); setNow(Date.now()); }
    } catch (nextError) {
      if (mounted.current) setError(failureCopy(nextError, 'The download could not be saved. Try again.'));
    } finally { if (mounted.current) setBusy(null); }
  }

  const saveGuidesLabel = t('Save public guides on this phone');
  const visibleDownloads = library?.downloads.filter((item) => now >= item.downloadedAt && now - item.downloadedAt < PUBLIC_LEARNING_MAX_AGE_MS) ?? [];
  const downloadBlock = busy ? undefined
    : readOnly ? t('Unlock your session to change downloads. Saved public guides can still be read.')
      : !library?.enabled ? t('Turn on Save guides on this phone to download a guide.')
        : policy.signals.connected === false ? t('Connect to the internet to download a guide.')
          : undefined;
  // UX-UNIONGROUND-AUDIT-SIGNEDOUT-APP-OFFLINE-GUIDES-SCREEN-20261207 (#12776):
  // the screen keeps one name (the sign-in link, the title and the Account
  // card all say Saved guides and notes) and this part is its Guides. The
  // switch (SwitchControl, a 48pt target around the native drawing, #12839)
  // sits on its label's line, an empty store says so in words, and each guide
  // is one row with a trailing download icon instead of a card with a
  // full-width button.
  return <>
    <Card>
      <Heading level={3} fitWords>{t('Guides')}</Heading>
      <View style={styles.switchRow}>
        <View style={styles.switchLabel}><Body fitWords>{t('Save guides on this phone')}</Body></View>
        <DisabledStateBoundary disabled={readOnly || Boolean(busy) || !library} accessibilityRole="switch"
          accessibilityLabel={saveGuidesLabel} checked={library?.enabled ?? false}>
        <SwitchControl accessibilityLabel={saveGuidesLabel} disabled={readOnly || Boolean(busy) || !library}
          value={library?.enabled ?? false}
          onValueChange={(enabled) => {
            if (!enabled && visibleDownloads.length) { setConfirmClear(true); return; }
            void run('settings', () => setPublicLearningEnabled(enabled));
          }} />
        </DisabledStateBoundary>
      </View>
      {readOnly ? <Body muted fitWords>{t('Unlock your session to change downloads. Saved public guides can still be read.')}</Body> : null}
      <Body muted fitWords>{t('Download while connected. Read without signing in. These public guides contain no campaign records.')}</Body>
      {library ? <Body fitWords>{visibleDownloads.length ? t(visibleDownloads.length === 1 ? '{count} guide · {size} stored' : '{count} guides · {size} stored', {
        count: visibleDownloads.length, size: storageSize(visibleDownloads.reduce((total, item) => total + item.bytes, 0)),
      }) : t('No guides saved yet')}</Body> : null}
      {(!library && !readFailed) || (readFailed && reading) ? <Body muted fitWords>{t('Checking saved guides on this phone…')}</Body> : null}
      {readFailed ? <>
        {reading ? null : <Notice accessibilityRole="alert" fitWords>{t('Saved guides could not be loaded from this phone.')}</Notice>}
        <Button fitWords label={t('Try again')} variant="secondary" busy={reading} onPress={() => { void reload(); }} />
      </> : null}
      {error ? <Notice>{t(error)}</Notice> : null}
      {busy ? <Body fitWords>{t(busy === 'settings' ? 'Updating…' : busy === 'clear' ? 'Clearing…' : 'Downloading…')}</Body> : null}
      {/* UX-UNIONGROUND-AUDIT-APPS-CONTROL-UNCLEAR-OR-DEAD-20261207 (#12816,
          ios-member-216): Clear downloads shows only when a guide is saved,
          and a disabled Download button says why instead of doing nothing. */}
      {visibleDownloads.length ? <Button fitWords label={t('Clear downloads')} variant="secondary" disabled={readOnly || Boolean(busy)}
        disabledReason={readOnly && !busy ? t('Unlock your session to change downloads. Saved public guides can still be read.') : undefined}
        onPress={() => setConfirmClear(true)} /> : null}
      {confirmClear ? <>
        <Body fitWords>{t('Remove every public guide and turn off downloads on this phone?')}</Body>
        <Button fitWords label={t('Remove downloads')} variant="danger" disabled={readOnly || Boolean(busy)} disabledReason={readOnly ? t('Unlock your session to change downloads. Saved public guides can still be read.') : t('Wait for the current action to finish.')} busy={busy === 'clear'} onPress={() => {
          setOpen(null);
          void run('clear', async () => { await clearPublicLearningDownloads(); const next = await setPublicLearningEnabled(false); setConfirmClear(false); return next; });
        }} />
        <Button fitWords label={t('Keep downloads')} variant="secondary" onPress={() => setConfirmClear(false)} />
      </> : null}
    </Card>
    {library ? <Card>
      {downloadBlock && !readOnly ? <Body muted fitWords>{downloadBlock}</Body> : null}
      {PUBLIC_LEARNING_GUIDES.map((guide, index) => {
        const download = visibleDownloads.find((item) => item.id === guide.id);
        const title = catalogLabel(guide.title);
        const blocked = readOnly || !library.enabled || Boolean(busy) || policy.signals.connected === false;
        // Not `reading`: that name is the load state above (#13155).
        const guideOpen = open === guide.id && Boolean(download);
        const status = download ? `${savedAge(t, download.downloadedAt, now)} · ${storageSize(download.bytes)}` : t('Not downloaded');
        const summary = <>
          <Heading level={3} fitWords>{title}</Heading>
          <View style={styles.guideMeta}>
            {download ? <Ionicons name="checkmark-circle" size={16} color={theme.primary} accessibilityElementsHidden importantForAccessibility="no" /> : null}
            <Body muted fitWords>{status}</Body>
          </View>
        </>;
        return <View key={guide.id} style={[styles.guide, index ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border } : null]}>
          <View style={styles.guideRow}>
            {/* PressableScale styles only its inner surface, so the row's flex sits on a wrapper. */}
            {/* The button's name hides the row's words, so the saved status is its hint (#13155). */}
            <View style={styles.guideSummaryWrap}>{download ? <PressableScale accessibilityRole="button" accessibilityLabel={guideOpen ? t('Close guide') : t('Read {title}', { title })}
              accessibilityHint={status}
              accessibilityState={{ expanded: guideOpen }} resting={elevation.level0} pressedFill={theme.secondary}
              onPress={() => setOpen(guideOpen ? null : guide.id)} style={styles.guideSummary}>{summary}</PressableScale>
              : <View style={styles.guideSummary}>{summary}</View>}</View>
            {/* A blocked icon button says why to a screen reader too; the same words show above the list (#13155). */}
            <PressableScale accessibilityRole="button" accessibilityLabel={t(download ? 'Update {title}' : 'Download {title}', { title })}
              accessibilityHint={blocked && downloadBlock ? downloadBlock : undefined}
              accessibilityState={{ disabled: blocked, busy: busy === guide.id }} disabled={blocked} resting={elevation.level0} pressedFill={theme.secondary}
              onPress={() => { void run(guide.id, () => downloadPublicLearningGuide(guide.id)); }}
              style={[styles.guideAction, { opacity: blocked && busy !== guide.id ? 0.45 : 1 }]}>
              {busy === guide.id ? <ActivityIndicator color={theme.primary} />
                : <Ionicons name={download ? 'refresh' : 'arrow-down-circle-outline'} size={26} color={theme.primary} />}
            </PressableScale>
          </View>
          {guideOpen ? <>
            <Body muted fitWords>{t('Public app guide · revision {revision} · reviewed {date}', { revision: guide.revision, date: deviceCalendarDay(guide.reviewedAt, localeFor(language), { dateOnly: true }) ?? guide.reviewedAt })}</Body>
            <Body fitWords>{catalogLabel(guide.body)}</Body>
          </> : null}
        </View>;
      })}
    </Card> : null}
    {policy.signals.connected === false ? <Body muted fitWords>{t('You’re offline. Saved public guides remain available.')}</Body> : null}
  </>;
}

function LearningNotes({ scope, editor, updateEditor }: { scope: OfflineScope; editor: LearningNoteEditor; updateEditor: (update: (previous: LearningNoteEditor) => LearningNoteEditor) => void }) {
  const reveal = useKeyboardRevealBlocks()('learning-note', { dock: true });
  const { t } = useNativeUi();
  const theme = useTheme();
  const { accountID, organizationID } = scope;
  const [snapshot, setSnapshot] = useState<OfflineAvailabilitySnapshot | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const { body, editing } = editor;
  const editorUpdate = useRef(updateEditor);
  editorUpdate.current = updateEditor;
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const busy = pendingAction !== null;
  const wait = t('Wait for the current action to finish.');
  const writing = useRef(false);
  const [error, setError] = useState<NativeUiKey | null>(null);
  const [notice, setNotice] = useState<NativeUiKey | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [confirmNote, setConfirmNote] = useState<{ action: 'archive' | 'erase'; id: string } | null>(null);
  const mounted = useRef(true);
  // #9460 M2-13: say why Save stays unavailable once the phone holds the most
  // notes. Android reads the mounted polite region when its text appears; iOS
  // hears the sentence once, through the app's announcement queue, when the
  // count reaches the cap (not on load, not on a later render).
  const queueAnnouncement = useAccessibilityAnnouncementQueue(`learning-notes:${accountID}:${organizationID}`);
  const fullText = t('This phone can hold {count} active learning notes. Archive one to save another.', { count: OFFLINE_LIMITS.maxDrafts });
  const atCap = snapshot ? snapshot.enabled && snapshot.drafts.length >= OFFLINE_LIMITS.maxDrafts : null;
  const archived = snapshot?.archived ?? [];
  const archiveFull = archived.length >= OFFLINE_LIMITS.maxArchivedDrafts;
  const archiveLimit = t('The learning note archive is full. Restore or erase an archived note first.');
  const wasAtCap = useRef<boolean | null>(null);
  useEffect(() => {
    if (atCap === null) { wasAtCap.current = null; return undefined; }
    const reached = wasAtCap.current === false && atCap;
    wasAtCap.current = atCap;
    return reached && Platform.OS === 'ios' ? queueAnnouncement(fullText) : undefined;
  }, [atCap, fullText, queueAnnouncement]);
  const noticeText = notice ? t(notice) : '';
  useEffect(() => {
    if (noticeText && Platform.OS === 'ios') return queueAnnouncement(noticeText);
    return undefined;
  }, [noticeText, queueAnnouncement]);
  useEffect(() => {
    mounted.current = true;
    let current = true;
    const reload = () => {
      setReadFailed(false);
      void readOfflineAvailability({ accountID, organizationID }).then((next) => { if (current) { setSnapshot(next); editorUpdate.current((previous) => next.enabled ? reconcileLearningEditor(previous, next.drafts, Date.now()) : emptyLearningNoteEditor()); } })
        .catch(() => { if (current) { setSnapshot(null); setReadFailed(true); } });
    };
    reload();
    const timer = setInterval(reload, 60_000);
    return () => { current = false; mounted.current = false; clearInterval(timer); };
  }, [accountID, organizationID, readAttempt]);

  useEffect(() => {
    const remaining = [...(snapshot?.drafts ?? []), ...(snapshot?.archived ?? [])]
      .map((draft) => draft.createdAt + OFFLINE_LIMITS.draftMaxAgeMs - Date.now()).filter((age) => age > 0);
    if (!remaining.length) return;
    const timer = setTimeout(() => {
      // Remove expired text synchronously before the asynchronous disk purge.
      setSnapshot(null);
      setReadFailed(false);
      editorUpdate.current((previous) => reconcileLearningEditor(previous, snapshot?.drafts ?? [], Date.now()));
      void readOfflineAvailability({ accountID, organizationID }).then((next) => { if (mounted.current) { setSnapshot(next); editorUpdate.current((previous) => next.enabled ? reconcileLearningEditor(previous, next.drafts, Date.now()) : emptyLearningNoteEditor()); } })
        .catch(() => { if (mounted.current) setReadFailed(true); });
    }, Math.min(...remaining));
    return () => clearTimeout(timer);
  }, [snapshot, accountID, organizationID]);

  async function act(key: string, action: () => Promise<unknown>, clearInput = false, success?: NativeUiKey) {
    if (writing.current) return;
    writing.current = true;
    setPendingAction(key); setError(null); setNotice(null);
    let actionCompleted = false;
    try {
      await action();
      actionCompleted = true;
      const next = await readOfflineAvailability(scope);
      if (mounted.current) {
        setSnapshot(next);
        setConfirmNote(null);
        if (success) setNotice(success);
        if (clearInput) { editorUpdate.current(emptyLearningNoteEditor); setConfirmRemove(false); }
      }
    } catch (nextError) {
      if (mounted.current) setError(actionCompleted
        ? 'The change may have been applied. Refresh and check your notes.'
        : failureCopy(nextError, success ? 'The note could not be changed. Try again.' : 'The note could not be saved. Your text is still here.'));
    } finally {
      writing.current = false;
      if (mounted.current) setPendingAction(null);
    }
  }

  const noteHint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: OFFLINE_LIMITS.maxDraftBodyChars });
  const noteError = error ? <Notice>{t(error, {
    count: error === 'A learning note can hold up to {count} characters.' ? OFFLINE_LIMITS.maxDraftBodyChars : OFFLINE_LIMITS.maxDrafts,
  })}</Notice> : null;
  const noteActions = snapshot?.enabled ? <>
    <Button fitWords label={t(pendingAction === 'save' ? 'Saving…' : editing ? 'Save note changes' : 'Save note on this phone')} disabled={busy || !body.trim() || (!editing && snapshot.drafts.length >= OFFLINE_LIMITS.maxDrafts)} disabledReason={busy ? wait : !body.trim() ? t('Write a note first.') : fullText} busy={pendingAction === 'save'}
      onPress={() => { void act('save', () => saveOfflineLearningDraft(scope, { body, ...(editing ? { id: editing.id, expectedRevision: editing.revision } : {}) }), true); }} />
    {body || editing ? <Button fitWords label={t(editing ? 'Cancel editing' : 'Clear draft text')} variant="secondary" disabled={busy} disabledReason={wait} onPress={() => updateEditor(emptyLearningNoteEditor)} /> : null}
  </> : null;
  return <Card>
    <Heading level={3} fitWords>{t('Personal learning notes')}</Heading>
    <Body muted fitWords>{t('Only learning reminders: no issue details, evidence or vote choices. Encrypted on this phone, never sent or synced. Changing accounts or campaigns removes them.')}</Body>
    {snapshot ? <Body fitWords>{t(archived.length ? 'Active notes: {count} · {size} total stored'
      : snapshot.drafts.length === 1 ? '{count} note · {size} stored' : '{count} notes · {size} stored',
    { count: snapshot.drafts.length, size: storageSize(snapshot.bytes) })}</Body> : readFailed ? <>
      <Notice>{t('Notes are locked or unavailable. Reconnect and refresh your account.')}</Notice>
      <Button fitWords label={t('Try again')} variant="secondary" onPress={() => setReadAttempt((attempt) => attempt + 1)} />
    </> : <View accessibilityLiveRegion="polite"><Body fitWords>{t('Loading…')}</Body></View>}
    {snapshot && !snapshot.enabled ? <Button fitWords label={t('Allow learning notes on this phone')} variant="secondary" busy={pendingAction === 'allow'} disabled={busy} disabledReason={wait} onPress={() => { void act('allow', () => setOfflineAvailability(scope, true)); }} /> : null}
    {snapshot?.enabled ? <>
      <View {...reveal.block} style={styles.noteEditor}>
        <DisabledStateBoundary disabled={busy} accessibilityRole="text" accessibilityLabel={t('Personal learning note, saving')}>
          <TextInput {...reveal.field} accessibilityLabel={t('Personal learning note')} accessibilityHint={noteHint} value={body} onChangeText={(value) => updateEditor((previous) => ({ ...previous, body: value }))}
            placeholder={t('A reminder about using the app')} placeholderTextColor={theme.quietForeground}
            maxLength={OFFLINE_LIMITS.maxDraftBodyChars} multiline editable={!busy} keyboardAppearance={theme.appearance} selectionColor={theme.primary}
            style={[styles.input, { color: theme.foreground, backgroundColor: theme.background, borderColor: theme.border }]} />
        </DisabledStateBoundary>
        <Body muted fitWords>{noteHint}</Body>
        <LengthCounter value={body} max={OFFLINE_LIMITS.maxDraftBodyChars} />
        {body ? <Body muted fitWords>{t('Not saved yet.')}</Body> : null}
        <View accessibilityLiveRegion="polite">{atCap && !editing ? <Body muted fitWords>{fullText}</Body> : null}</View>
        <View {...reveal.hiddenWhileDocked} style={styles.noteEditor}>{noteActions}</View>
        <DockedActions docked={reveal.docked} notice={noteError}>{noteActions}</DockedActions>
      </View>
      {snapshot.drafts.filter((draft) => Date.now() - draft.createdAt < OFFLINE_LIMITS.draftMaxAgeMs).map((draft) => <View key={draft.id} style={styles.note}>
        <Body>{draft.body}</Body>
        <Body muted fitWords>{t('{age} · expires seven days after creation · only on this phone', { age: savedAge(t, draft.createdAt) })}</Body>
        <Button fitWords label={t('Edit note')} variant="secondary" disabled={busy || Boolean(body)} disabledReason={busy ? t('Wait for the current action to finish.') : t('Save or clear the current note before editing another.')} onPress={() => updateEditor(() => ({ body: draft.body, editing: { id: draft.id, revision: draft.revision } }))} />
        <Button fitWords label={t('Archive note')} variant="secondary" disabled={busy || archiveFull || editing?.id === draft.id}
          disabledReason={busy ? wait : editing?.id === draft.id ? t('Save or cancel editing this note before archiving it.') : archiveLimit}
          onPress={() => setConfirmNote({ action: 'archive', id: draft.id })} />
        {confirmNote?.action === 'archive' && confirmNote.id === draft.id ? <>
          <Body fitWords>{t('Archive this learning note? You can restore it on this phone before it expires.')}</Body>
          <Button fitWords label={t('Confirm archive')} busy={pendingAction === `archive:${draft.id}`} disabled={busy} disabledReason={wait}
            onPress={() => { void act(`archive:${draft.id}`, () => changeOfflineLearningDraft(scope, 'archive', draft.id, draft.revision), false, 'Learning note archived.'); }} />
          <Button fitWords label={t('Cancel')} variant="secondary" disabled={busy} disabledReason={wait} onPress={() => setConfirmNote(null)} />
        </> : null}
      </View>)}
      <Button fitWords label={t(archiveOpen ? 'Hide archived learning notes' : 'Show archived learning notes')}
        variant="secondary" onPress={() => { setArchiveOpen((open) => !open); setConfirmNote(null); }} />
      {archiveOpen ? <>
        <Heading level={3} fitWords>{t('Archived learning notes')}</Heading>
        <Body muted fitWords>{t('This phone can hold {count} archived learning notes. They still expire seven days after creation.', { count: OFFLINE_LIMITS.maxArchivedDrafts })}</Body>
        {archiveFull ? <Body fitWords>{archiveLimit}</Body> : null}
        {!archived.length ? <Body fitWords>{t('No archived learning notes.')}</Body> : null}
        {archived.filter((draft) => Date.now() - draft.createdAt < OFFLINE_LIMITS.draftMaxAgeMs).map((draft) => <View key={draft.id} style={styles.note}>
          <Body>{draft.body}</Body>
          <Body muted fitWords>{t('{age} · expires seven days after creation · only on this phone', { age: savedAge(t, draft.createdAt) })}</Body>
          <Button fitWords label={t('Restore note')} variant="secondary" busy={pendingAction === `restore:${draft.id}`} disabled={busy || Boolean(atCap)}
            disabledReason={busy ? wait : t('Archive an active note to make room before restoring.')}
            onPress={() => { void act(`restore:${draft.id}`, () => changeOfflineLearningDraft(scope, 'restore', draft.id, draft.revision), false, 'Learning note restored.'); }} />
          <Button fitWords label={t('Erase archived note')} variant="secondary" disabled={busy} disabledReason={wait} onPress={() => setConfirmNote({ action: 'erase', id: draft.id })} />
          {confirmNote?.action === 'erase' && confirmNote.id === draft.id ? <>
            <Body fitWords>{t('Erase this archived note from this phone? This cannot be undone.')}</Body>
            <Button fitWords label={t('Erase note permanently')} variant="danger" busy={pendingAction === `erase:${draft.id}`} disabled={busy} disabledReason={wait}
              onPress={() => { void act(`erase:${draft.id}`, () => changeOfflineLearningDraft(scope, 'erase', draft.id, draft.revision), false, 'Archived note erased.'); }} />
            <Button fitWords label={t('Cancel')} variant="secondary" disabled={busy} disabledReason={wait} onPress={() => setConfirmNote(null)} />
          </> : null}
        </View>)}
      </> : null}
      {noticeText ? <View accessibilityLiveRegion="polite"><Body fitWords>{noticeText}</Body></View> : null}
      <Button fitWords label={t('Turn off and remove learning notes')} variant="danger" disabled={busy} disabledReason={wait} onPress={() => setConfirmRemove(true)} />
      {confirmRemove ? <>
        <Body fitWords>{t('Delete every learning note and unsaved reminder on this phone? This cannot be undone.')}</Body>
        <Button fitWords label={t('Delete all learning notes')} variant="danger" busy={pendingAction === 'remove'} disabled={busy} disabledReason={wait} onPress={() => { void act('remove', () => setOfflineAvailability(scope, false), true); }} />
        <Button fitWords label={t('Keep learning notes')} variant="secondary" disabled={busy} disabledReason={wait} onPress={() => setConfirmRemove(false)} />
      </> : null}
    </> : null}
    {snapshot?.enabled && reveal.docked ? null : noteError}
  </Card>;
}

const styles = StyleSheet.create({
  switchRow: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  switchLabel: { flex: 1, minWidth: 0 },
  guide: { gap: spacing.sm, paddingVertical: spacing.sm },
  guideRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  guideSummaryWrap: { flex: 1, minWidth: 0 },
  guideSummary: { minHeight: minimumTouchTarget, justifyContent: 'center', gap: spacing.xs, borderRadius: radii.md },
  guideMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  guideAction: { width: minimumTouchTarget, height: minimumTouchTarget, alignItems: 'center', justifyContent: 'center', borderRadius: minimumTouchTarget / 2 },
  input: { minHeight: minimumTouchTarget * 2, borderWidth: 1, borderRadius: radii.md, padding: spacing.md, fontSize: 16, textAlignVertical: 'top' },
  noteEditor: { gap: spacing.sm },
  note: { gap: spacing.sm, paddingVertical: spacing.sm },
});
