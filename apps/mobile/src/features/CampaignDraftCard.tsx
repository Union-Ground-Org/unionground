import { isDemoPractice, PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { useBusinessOperation } from '../lib/useBusinessWriter';
import { settleBusinessWrite } from '../lib/businessWriteContinuation';
import { useBusinessRequests, useBusinessWriter, useBusinessState } from '../lib/useBusinessWriter';
import { useCallback, useRef } from 'react';
import { AccessibilityInfo, StyleSheet, View, type TextInput as NativeTextInput } from 'react-native';
import { Text, TextInput } from '../components/Text';
import { LengthCounter } from '../components/LengthCounter';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { useRevealAboveKeyboard } from '../components/ScreenKeyboardReveal';

import { Body, Button, Card, Heading } from '../components/ui';
import {
  campaignDraftProblem,
  DRAFT_MAX_BALLOT_OPTIONS,
  DRAFT_MAX_QUORUM,
  draftMaxOptions,
  DRAFT_MIN_OPTIONS,
  emptyCampaignDraft,
  saveCampaignDraftArgs,
  stepCampaignCloseDay,
  stepCampaignCloseTime,
  type CampaignDraft,
  type CampaignDraftProblem,
  type CampaignScope,
  type DraftOption,
} from '../lib/campaignDraft';
import { useNativeUi } from '../lib/useNativeUi';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { defineRetainedSurface, useRetainedDraft, type Held, type RetainedAttempt } from '../lib/retainedDraft';
import { lookForSaved } from '../lib/unansweredWrite';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { SavedWorkCheckFailed } from '../components/SavedWorkCheckFailed';
import { nativeChapterText, type NativeUiKey } from '../lib/nativeUiCopy';
import { mobileScreenFormatter } from '../lib/organizationRegionalFormats';
import { findOwnCampaignDraft, saveMobileCampaignDraft } from '../services/campaignRegistry';
import { haptics } from '../services/haptics';
import { useTheme } from '../theme/ThemeProvider';
import { radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { Stepper } from './AppointmentHoursCard';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { businessRpcProvenance } from '../services/businessWriters';
import { groupTimeZone, zoneLabel } from '../../../../src/lib/zoneTime.js';
import { MULTI_PICK_BALLOT_AUTHORING_OPEN } from '../../../../src/lib/campaignOptions.js';

// `field` marks a refusal shown beside that field instead of above the buttons.
/** `spoken`: said instead of a text that holds the title the person typed. */
type Outcome = { tone: 'error' | 'status'; text: string; spoken?: string; field?: 'quorum' | undefined } | null;

// #9240 pull request C (design R-9240D, row C): an open campaign draft waits
// through a foreground session check on the shared draft hook (memory only),
// so the same person returns to it after the Campaigns screen remounts behind
// the session check. The holder keys it to the person, every role set, the hat
// and the organization (the organization kind, so a chapterless union-wide
// manager keeps one too); any confirmed chapter or organization change,
// sign-out, another account, MFA or an authoritative refusal retires it. An
// open draft is a held value; a closed card holds nothing. The draft keeps its
// own audience, so a save goes only to the audience it was written for. A save
// makes a new draft with no key, so a save with no answer stays locked as
// unconfirmed (Check, Save again, Cancel) until a deliberate tap, after an
// unmount too, and nothing is ever sent again on its own. Every save ends at
// the 20-second deadline.
const campaignSurface = defineRetainedSurface<Held<CampaignDraft | null>>('campaign-draft');
// The Campaigns screen's registry read is this editor's fresh read, so the
// screen hands an authoritative refusal of it here, and the held draft retires.
export function useCampaignDraftRefusal(): (error: unknown) => void {
  return useRetainedDraft<CampaignDraft | null>({ surface: campaignSurface, item: 'new', empty: null, fresh: false, scope: 'organization' }).refused;
}
const CAMPAIGN_FAILURES: Record<string, NativeUiKey> = {
  practice: PRACTICE_ONLY,
  refused: 'This account cannot write a campaign for that audience.',
  failed: 'The draft could not be saved. Try again.',
};

// BUG-UG-NATIVE-OFFICERS-CANNOT-INVITE-SCHEDULE-OR-DRAFT-ON-THE-PHONE-20261118
// (#9099, part 3 of 4): Campaigns' "Write a draft" form. A campaign manager
// writes a vote or a pulse survey (title, optional Spanish title, details,
// close time, quorum for a vote, and 2 to 100 choices for a vote or 2 to 20
// for a pulse, #11586), as the website's
// Campaigns page does, for the scopes the registry says this account may
// manage. The saved draft is listed with Publish; `onSaved` reloads the list.
//
// The save rules #9099 parts 1 and 2 ended with (reviews R-9216, R-9216b,
// R-9219). save_vote_campaign_draft makes a new draft's id itself (an id sent
// by the phone means "update that draft"), so the phone cannot reuse one id
// across retries. A save with no answer is looked for in the registry instead
// (#16114): a draft this person made with every field as sent, and not on the
// list before, is that draft. Otherwise the draft stays open, locked and marked
// unconfirmed, with three choices: check the campaign list, save again (which
// looks once more before it sends) or cancel.
//
// R-9224 R1: the screen keeps this card mounted once it has offered
// authoring, and a refreshed registry that withdraws the draft's audience
// does not remove an open draft. The draft stays, read only, with its
// uncertainty line, Check and Cancel; Save is withdrawn and a plain line says
// the permission changed (the website says so too, CampaignsView.jsx). A
// closed card with no audience to offer draws nothing.
export function CampaignDraftCard({ canManageChapter, canManageUnion, chapterTerm, listed = [], onSaved }: {
  canManageChapter: boolean;
  canManageUnion: boolean;
  chapterTerm?: string;
  /** The campaigns now on the screen's list. */
  listed?: readonly string[];
  onSaved: () => void;
}) {
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, null);
  const { t, language, locale } = useNativeUi();
  const chapterCopy = (key: NativeUiKey) => nativeChapterText(t(key), language === 'en' ? chapterTerm : undefined, language);
  const zone: string = groupTimeZone(null);
  const theme = useTheme();
  const draftReveal = useKeyboardRevealBlocks()('campaign-draft', { dock: true });
  const firstScope: CampaignScope = canManageChapter ? 'chapter' : 'union';
  // The card is shown only once the registry read has said who may write, so
  // that read is this editor's fresh read.
  const retained = useRetainedDraft<CampaignDraft | null>({ surface: campaignSurface, item: 'new', empty: null, fresh: true, scope: 'organization' });
  const held = retained.value;
  const open = held !== null;
  const draft = held ?? emptyCampaignDraft(new Date(), firstScope, zone);
  const [busy, setBusy] = useBusinessState(false);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, false);
  // A save with no answer may have committed: the draft is then locked.
  const locked = retained.pending === 'uncertain';
  const sending = retained.pending === 'sending';
  // The draft's audience as the registry now reports it.
  const allowed = draft.scope === 'union' ? canManageUnion : canManageChapter;
  const permissionGone = open && !allowed;
  const frozen = busy || sending || locked || permissionGone;
  const wait = t('Wait for the current action to finish.');
  const frozenReason = busy || sending ? wait : permissionGone
    ? t('You no longer have permission to edit this draft.')
    : t('Check the campaign list before retrying or discarding this draft.');
  const [outcome, setOutcome] = useBusinessDraftState<Outcome>(null);
  // A second Save before React commits busy is refused here.

  function change(patch: Partial<CampaignDraft>) {
    retained.set((current) => (current ? { ...current, ...patch } : current));
  }

  function changeOption(index: number, patch: Partial<DraftOption>) {
    retained.set((current) => (current ? { ...current, options: current.options.map((option, at) => (at === index ? { ...option, ...patch } : option)) } : current));
  }

  function problemText(problem: NonNullable<CampaignDraftProblem>): string {
    if (problem === 'title') return t('Give the campaign a title of 3 to 160 characters.');
    if (problem === 'details') return t('Keep the details to 1,000 characters.');
    if (problem === 'closes') return t('Pick a closing time that has not passed.');
    if (problem === 'quorum') return t('Enter a quorum between 1 and 1,000,000, then save again.');
    return t('Give every choice a label, with {min} to {max} choices.', { min: DRAFT_MIN_OPTIONS, max: draftMaxOptions(draft.kind) });
  }

  // What the last look for an unconfirmed draft found; null before the first
  // look and on a card drawn again.
  const [looked, setLooked] = useBusinessDraftState<{ result: 'absent' | 'unread' } | null>(null);
  // Counts finished Save presses: the attempt identity of what each one says.
  const saveResults = useRef(0);
  // Reads the registry again for a draft whose answer was lost. One that is
  // there is saved: it is named and the form closes. Otherwise the caller
  // decides whether the attempt goes on or stays unconfirmed.
  async function look(attempt: RetainedAttempt<CampaignDraft | null>, current: () => boolean): Promise<'found' | 'absent' | 'unread'> {
    const sent = attempt.value;
    if (!sent) return 'unread';
    const result = await lookForSaved(writer, current, () => findOwnCampaignDraft(writer.userId, saveCampaignDraftArgs(sent), sent.known ?? []));
    saveResults.current += 1;
    if (typeof result === 'string') { setLooked({ result }); return result; }
    attempt.settle('done');
    setLooked(null);
    void haptics.success();
    const title = language === 'es' && result.entry.titleEs ? result.entry.titleEs : result.entry.titleEn;
    setOutcome({ tone: 'status', text: t('Your draft was saved: {title}. Publish it from the list when it is ready.', { title }), spoken: t('Draft saved. Publish it from the list when it is ready.') });
    await settleBusinessWrite(writer, { current, accepted: () => {}, stale: () => setOutcome({ tone: 'status', text: t('Your draft was saved: {title}. Refresh to see it in the list.', { title }), spoken: t('Draft saved. Refresh to see it in the list.') }), refresh: onSaved });
    return 'found';
  }
  // Check the campaign list: looks, sends nothing, and reads the list again.
  async function check() {
    await operate(true, async () => {
      const current = requests.capture().isCurrent;
      const attempt = retained.begin();
      if (!attempt) return;
      setOutcome(null);
      if (await look(attempt, current) === 'found') return;
      attempt.settle('uncertain');
      if (current()) onSaved();
    });
  }
  async function save() {
    if (busy || sending || permissionGone || !retained.shown || !held) return;
    const refused = () => {
      const problem = campaignDraftProblem(held, new Date());
      if (!problem) return false;
      saveResults.current += 1;
      setOutcome({ tone: 'error', text: problemText(problem), field: problem === 'quorum' ? problem : undefined });
      if (problem === 'quorum') goToQuorum();
      return true;
    };
    // Checked before the press takes the form: Android refuses focus to a field
    // that a busy form has just turned off and on again (#15904, seen on Android
    // 16). An unconfirmed draft is looked for first.
    if (!locked) {
      if (refused()) return;
      retained.set((draftNow) => (draftNow ? { ...draftNow, known: [...listed] } : draftNow));
    }
    await operate(true, async () => {
    const current = requests.capture().isCurrent;
    // One attempt at a time, held through an unmount and settled after it.
    const attempt = retained.begin();
    if (!attempt?.value) return;

    setOutcome(null);
    if (locked) {
      const earlier = await look(attempt, current);
      if (earlier === 'found') return;
      // Not sent while the list cannot be read, or after its closing time went by.
      if (earlier === 'unread' || refused()) { attempt.settle('uncertain'); return; }
    }
    try {
      // Record 15068: the save waits for its answer with no read deadline, as on
      // the website: a timer that does not stop the request locked a slow save as
      // unconfirmed while it still landed, and Save again saved a second draft.
      await saveMobileCampaignDraft(writer, saveCampaignDraftArgs(attempt.value));
      attempt.settle('done');
      if (await writer.isCurrent() && current()) void haptics.success();
      saveResults.current += 1;
      setOutcome({ tone: 'status', text: t('Draft saved. Publish it from the list when it is ready.') });
      await settleBusinessWrite(writer, { current, accepted: () => {}, stale: () => setOutcome({ tone: 'status', text: t('Draft saved. Refresh to see it in the list.') }), refresh: onSaved });
    } catch (error) {
      const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : null;
      // Ledger 714: the writer's own refusal before sending, never a copied marker.
      const sessionRefused = error instanceof WriterSessionChanged && businessRpcProvenance(error) === null;
      // A code means the server answered and refused, so nothing was saved;
      // an error with no code is a save with no answer.
      const unconfirmed = !sessionRefused && !(typeof code === 'string' && code !== '');
      const failure = isDemoPractice(error) ? 'practice' : code === '42501' ? 'refused' : 'failed';
      if (unconfirmed) {
        if (await look(attempt, current) === 'found') return;
        attempt.settle('uncertain');
        if (current()) onSaved();
        return;
      }
      saveResults.current += 1;
      attempt.settle({ failed: failure });
      setOutcome({ tone: 'error', text: t(CAMPAIGN_FAILURES[failure]!) });
    }

    });
  }

  const closesDay = mobileScreenFormatter(locale, { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' }).format(draft.closesAt);
  const clock = draft.closesAt.toLocaleTimeString(locale, { timeZone: zone, hour: 'numeric', minute: '2-digit' }); // zone-labelled: zoneLabel follows
  const closesTime = `${clock} ${zoneLabel(draft.closesAt, zone) ?? zone}`;
  const context = `${closesDay} ${closesTime}`;
  const inputStyle = [styles.input, { color: theme.foreground, borderColor: theme.border, backgroundColor: theme.card }];
  // A failure held with the draft shows after a remount, when this mount has
  // no outcome of its own; an unconfirmed save says so whenever it is shown.
  const heldFailure = retained.failed ? CAMPAIGN_FAILURES[retained.failed] : undefined;
  const shownOutcome: Outcome = outcome ?? (open && heldFailure ? { tone: 'error', text: t(heldFailure) } : null);
  // Save outcomes and refusals are announced when they appear, on both
  // platforms (#10918). They were shown only, so a blind officer could not
  // tell a saved draft from a refused or unconfirmed one. Each Save result is
  // its own attempt, so the same refusal after a second press is heard again.
  const lockedText = !locked ? null
    : looked?.result === 'absent' ? t('We could not confirm this draft was saved. We read the campaign list again and it is not there. Save again looks once more before it saves.')
      : looked?.result === 'unread' ? t('We could not confirm this draft was saved, and the campaign list could not be read. When you are connected, Save again looks there first, so it is not saved twice.')
        : t('We could not confirm this draft was saved. Save again looks in the campaign list first, so it is not saved twice.');
  const permissionText = permissionGone ? t('Your permission to write campaigns for this audience changed, so this draft cannot be saved here. It stays below to copy from; cancel when you are done.') : null;
  useAlertAnnouncement(lockedText, saveResults.current);
  useAlertAnnouncement(shownOutcome?.spoken ?? shownOutcome?.text, saveResults.current);
  useAlertAnnouncement(permissionText);
  // #15904: a Save without a usable quorum says so beside the field and moves
  // there, since Save sits below every choice. While the actions are docked on
  // the keyboard the line reads there, as every refusal here does.
  const { bringIntoView } = useRevealAboveKeyboard();
  const quorumBlock = useRef<View | null>(null);
  const quorumInput = useRef<NativeTextInput | null>(null);
  const quorumReveal = draftReveal.fieldFor('quorum');
  const quorumRevealRef = quorumReveal.ref;
  const quorumRef = useCallback((node: NativeTextInput | null) => {
    quorumInput.current = node;
    quorumRevealRef(node);
  }, [quorumRevealRef]);
  const quorumRefusal = outcome?.field === 'quorum' ? outcome : null;
  function goToQuorum() {
    // The label and its field first, below the page's top line: focus alone
    // left the field under Android's status bar.
    bringIntoView(quorumBlock.current, () => {
      const input = quorumInput.current;
      if (!input) return;
      // With the keyboard put away the field keeps focus, and asking again for
      // the focus it has opens nothing.
      if (input.isFocused()) input.blur();
      input.focus();
      AccessibilityInfo.sendAccessibilityEvent(input, 'focus');
    });
  }
  const quorumHelp = t('Enter how many votes this vote needs to count, as your bylaws set it. If your bylaws set none, enter 1.');
  const besideQuorum = quorumRefusal !== null && !draftReveal.docked;
  // A saved draft folds a long form away, and the words about a lost answer
  // come in above the buttons: both can end up off the screen.
  const outcomeLine = useOutcomeInView(outcome?.tone === 'status' ? outcome : null, busy);
  const lookedLine = useOutcomeInView(locked && !draftReveal.docked ? looked : null, busy || sending);
  const outcomeView = <View ref={outcomeLine} collapsable={false}>
    {lockedText ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{lockedText}</Body> : null}
    {shownOutcome && !besideQuorum ? <Body accessibilityRole={shownOutcome.tone === 'error' ? 'alert' : undefined} style={shownOutcome.tone === 'error' ? { color: theme.destructive } : undefined}>{shownOutcome.text}</Body> : null}
  </View>;
  const draftFeedback = lockedText || shownOutcome || permissionText ? <>
    {outcomeView}
    {permissionText ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{permissionText}</Body> : null}
  </> : null;
  const field = (key: string, label: string, value: string, onChange: (value: string) => void, max: number, multiline = false) => {
    const hint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: max });
    return <>
      <TextInput
        {...draftReveal.fieldFor(key)}
        accessibilityLabel={label}
        accessibilityHint={hint}
        value={value}
        onChangeText={onChange}
        placeholder={label}
        placeholderTextColor={theme.quietForeground}
        keyboardAppearance={theme.appearance}
        maxLength={max}
        multiline={multiline}
        editable={!frozen}
        style={multiline ? [...inputStyle, styles.details] : inputStyle}
      />
      <Body muted>{hint}</Body>
      <LengthCounter value={value} max={max} />
    </>;
  };

  // Nothing held shows while the session check is unresolved; a failed check
  // says so to an officer who can write campaigns (#9459 M1-21).
  if (!retained.shown) {
    return retained.checkFailed && (canManageChapter || canManageUnion)
      ? <Card><Heading level={3}>{t('New campaign')}</Heading><SavedWorkCheckFailed /></Card>
      : null;
  }
  if (!open && !canManageChapter && !canManageUnion) return null;

  return (
    <Card>
      <Heading level={3}>{t('New campaign')}</Heading>
      <Body muted>{t('Write a vote or a pulse survey. It stays a draft until you publish it.')}</Body>
      {!open ? <>
        {outcomeView}
        <Button disabled={busy} disabledReason={wait} label={t('Write a draft')} onPress={() => { retained.set(() => emptyCampaignDraft(new Date(), firstScope, zone)); setOutcome(null); }} />
      </> : <View {...draftReveal.block} style={styles.form}>
        <View style={styles.actions} accessibilityRole="radiogroup" accessibilityLabel={t('Campaign type')}>
          <Button label={t('Vote')} selected={draft.kind === 'ballot'} variant={draft.kind === 'ballot' ? 'primary' : 'secondary'} disabled={frozen} disabledReason={frozenReason} onPress={() => change({ kind: 'ballot' })} />
          <Button fitWords keepPill label={t('Pulse survey')} selected={draft.kind === 'pulse'} variant={draft.kind === 'pulse' ? 'primary' : 'secondary'} disabled={frozen} disabledReason={frozenReason} onPress={() => { change({ kind: 'pulse' }); if (quorumRefusal) setOutcome(null); }} />
        </View>
        {canManageChapter && canManageUnion ? (
          <View style={styles.actions} accessibilityRole="radiogroup" accessibilityLabel={t('Who can respond')}>
            <Button fitWords keepPill label={chapterCopy('My campaign')} selected={draft.scope === 'chapter'} variant={draft.scope === 'chapter' ? 'primary' : 'secondary'} disabled={frozen} disabledReason={frozenReason} onPress={() => change({ scope: 'chapter' })} />
            <Button fitWords keepPill label={t('Whole union')} selected={draft.scope === 'union'} variant={draft.scope === 'union' ? 'primary' : 'secondary'} disabled={frozen} disabledReason={frozenReason} onPress={() => change({ scope: 'union' })} />
          </View>
        ) : <Body muted>{draft.scope === 'chapter' ? chapterCopy('For workers in your campaign.') : t('For all eligible union workers.')}</Body>}
        {field('title-en', t('Title in English'), draft.titleEn, (titleEn) => change({ titleEn }), 160)}
        {field('title-es', t('Title in Spanish (optional)'), draft.titleEs, (titleEs) => change({ titleEs }), 160)}
        {field('details', t('Details (optional)'), draft.bodyEn, (bodyEn) => change({ bodyEn }), 1000, true)}
        <Stepper label={t('Closes')} value={closesDay} earlier={t('Earlier day')} later={t('Later day')} context={context} disabled={frozen} disabledReason={frozenReason}
          onEarlier={() => change({ closesAt: stepCampaignCloseDay(draft.closesAt, -1, zone) })} onLater={() => change({ closesAt: stepCampaignCloseDay(draft.closesAt, 1, zone) })} />
        <Stepper label={t('At')} value={closesTime} earlier={t('Close earlier')} later={t('Close later')} context={context} disabled={frozen} disabledReason={frozenReason}
          onEarlier={() => change({ closesAt: stepCampaignCloseTime(draft.closesAt, -1) })} onLater={() => change({ closesAt: stepCampaignCloseTime(draft.closesAt, 1) })} />
        {draft.kind === 'ballot' ? (
          <>
            <View ref={quorumBlock} collapsable={false} style={styles.form}>
              <Text style={[styles.label, { color: theme.foreground }]}>{t('Required quorum')}</Text>
              <TextInput
                {...quorumReveal}
                ref={quorumRef}
                accessibilityLabel={t('Required quorum')}
                accessibilityHint={quorumRefusal ? `${quorumRefusal.text} ${quorumHelp}` : quorumHelp}
                value={draft.quorumTarget}
                onChangeText={(quorumTarget) => { change({ quorumTarget }); if (quorumRefusal) setOutcome(null); }}
                keyboardType="number-pad"
                keyboardAppearance={theme.appearance}
                maxLength={String(DRAFT_MAX_QUORUM).length}
                editable={!frozen}
                style={quorumRefusal ? [...inputStyle, { borderColor: theme.destructive }] : inputStyle}
              />
              {quorumRefusal && besideQuorum ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{quorumRefusal.text}</Body> : null}
              <Body muted>{quorumHelp}</Body>
            </View>
            <Body muted>{t('A vote can list {min} to {max} options.', { min: DRAFT_MIN_OPTIONS, max: DRAFT_MAX_BALLOT_OPTIONS })}</Body>
            {MULTI_PICK_BALLOT_AUTHORING_OPEN ? <Stepper label={t('Each voter can choose up to')} value={String(Math.min(draft.maxSelections, draft.options.length))} earlier={t('Fewer choices')} later={t('More choices')} context={t('Each voter can choose up to')} disabled={frozen} disabledReason={frozenReason}
              onEarlier={() => change({ maxSelections: Math.max(1, Math.min(draft.maxSelections, draft.options.length) - 1) })} onLater={() => change({ maxSelections: Math.min(draft.options.length, draft.maxSelections + 1) })} /> : null}
          </>
        ) : null}
        {draft.options.map((option, index) => (
          <View key={index} style={[styles.option, { borderColor: theme.border }]}>
            {field(`choice-en-${index}`, t('Choice {number}', { number: index + 1 }), option.labelEn, (labelEn) => changeOption(index, { labelEn }), 160)}
            {field(`choice-es-${index}`, t('Choice {number} in Spanish (optional)', { number: index + 1 }), option.labelEs, (labelEs) => changeOption(index, { labelEs }), 160)}
            {draft.options.length > DRAFT_MIN_OPTIONS ? (
              <Button label={t('Remove this choice')} accessibilityLabel={t('Remove choice {number}', { number: index + 1 })} variant="secondary" disabled={frozen} disabledReason={frozenReason}
                onPress={() => change({ options: draft.options.filter((_, at) => at !== index) })} />
            ) : null}
          </View>
        ))}
        {draft.options.length < draftMaxOptions(draft.kind) ? (
          <Button label={t('Add a choice')} variant="secondary" disabled={frozen} disabledReason={frozenReason} onPress={() => change({ options: [...draft.options, { labelEn: '', labelEs: '' }] })} />
        ) : draft.kind === 'ballot' ? (
          <Body muted>{t('This vote already has {max} options. Remove one to add another.', { max: DRAFT_MAX_BALLOT_OPTIONS })}</Body>
        ) : null}
        {!draftReveal.docked ? draftFeedback : null}
        <ActionsWithDock reveal={draftReveal} notice={draftFeedback} style={styles.actions}>
          {locked ? <Button label={t('Check the campaign list')} variant="secondary" disabled={busy || sending} disabledReason={wait} onPress={() => { void check(); }} /> : null}
          {permissionGone ? null : <Button label={locked ? t('Save again') : t('Save draft')} busy={busy} onPress={() => { void save(); }} disabled={Boolean(busy) || sending} disabledReason={wait} />}
          <Button label={t('Cancel')} variant="secondary" disabled={busy || sending} disabledReason={wait} onPress={() => { retained.discard(); setOutcome(null); setLooked(null); }} />
        </ActionsWithDock>
        <View ref={lookedLine} collapsable={false} />
      </View>}
    </Card>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  input: { minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16 },
  label: { flexShrink: 1, fontSize: 15, lineHeight: 21, ...typeface.controlStrong },
  details: { minHeight: 96, paddingTop: spacing.sm, textAlignVertical: 'top' },
  option: { gap: spacing.sm, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
});
