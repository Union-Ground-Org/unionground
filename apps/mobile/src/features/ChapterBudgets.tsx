import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { Alert, Platform, StyleSheet, View } from 'react-native';
import { formatMoneyAmount } from '../../../../src/lib/money.js';
import { DateField } from '../components/DateField';
import { SavedWorkWaiting } from '../components/SavedWorkCheckFailed';
import { TextInput } from '../components/Text';
import { Body, Button, Card, Heading, Notice } from '../components/ui';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { chapterBudgetCopy, fillBudget, type ChapterBudgetCopy } from '../lib/chapterBudgetCopy';
import { deviceCalendarDay } from '../lib/evidenceTimestamp';
import { explicitLiveStaffHat } from '../lib/featureCatalog';
import { defineRetainedSurface, useRetainedDraft, type Held } from '../lib/retainedDraft';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import {
  MAX_BUDGET_LINES, blankBudget, budgetDraft, budgetFailure, budgetProblem, budgetReadRefused, loadBudgetAccess, loadBudgets, saveBudget,
  type BudgetAccess, type BudgetDraft, type BudgetFailure, type BudgetScope, type ChapterBudget,
} from '../services/chapterBudgets';
import { refreshMemberConfiguration, useMemberOrganizationCurrency } from '../services/memberSwitches';
import type { MobileSessionWriter } from '../services/supabase';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

// #14851 (W19): the website's chapter budget panel
// (src/components/ChapterBudgetPanel.jsx) on My chapter. An Admin and the
// Treasurer save a budget; the President and a member who was only given a
// budget office read it, with no New, Edit or Save. Nobody else sees the card.
// Giving somebody a budget office stays on the website.
// `opened` is the budget as the form was opened on it: Cancel asks only when something was changed.
// `unsure`: a try whose reply was lost. `changed`: somebody else changed the budget. Both stay while the person goes on typing, until a save or Cancel.
type Editing = { draft: BudgetDraft | null; opened: BudgetDraft | null; unsure: boolean; changed: boolean };
const CLOSED: Editing = { draft: null, opened: null, unsure: false, changed: false };
export const chapterBudgetSurface = defineRetainedSurface<Held<Editing>>('chapter-budget');

export function ChapterBudgets() {
  const { mode, organizationID, dashboard, authorizedRoles, staffRoleChoices } = useApp();
  const writer = useBusinessWriter();
  const chapterID = dashboard?.member.chapterID ?? null;
  const hat = explicitLiveStaffHat(authorizedRoles ?? []);
  if (mode !== 'authenticated' || !organizationID || !chapterID) return null;
  // Everything here belongs to one person, chapter and role.
  return <ScopedBudgets key={JSON.stringify([writer.userId, organizationID, chapterID, hat])} writer={writer}
    organizationID={organizationID} chapterID={chapterID} hat={hat} adminElsewhere={hat !== 'admin' && (staffRoleChoices ?? []).includes('admin')} />;
}

function ScopedBudgets({ writer, organizationID, chapterID, hat, adminElsewhere }: { writer: MobileSessionWriter; hat: string | null; adminElsewhere: boolean } & BudgetScope) {
  const c = chapterBudgetCopy(useNativeUi().language);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'failed'; access: BudgetAccess | null; read: boolean }>({ status: 'loading', access: null, read: false });
  const generation = useRef(0);
  const load = useCallback(async () => {
    const current = ++generation.current;
    setState((previous) => ({ ...previous, status: 'loading' }));
    try {
      const access = await loadBudgetAccess(writer, { organizationID, chapterID }, hat === 'admin');
      if (current === generation.current) setState((previous) => ({ status: 'ready', access, read: previous.read || access.canRead }));
    } catch (error) {
      // Only a refusal ends what was open; a lost answer says nothing about access.
      if (current === generation.current) setState((previous) => ({ ...previous, status: 'failed', access: budgetReadRefused(error) ? null : previous.access }));
    }
  }, [writer, organizationID, chapterID, hat]);
  useEffect(() => { void load(); return () => { generation.current += 1; }; }, [load]);

  // As on the website: an Admin who works in another role sees budgets there only through the President's role or a budget office.
  if (state.access?.canRead && adminElsewhere && !state.access.byOffice) return null;
  // A member without a budget role is not told about budgets that failed to load.
  const failed = state.status === 'failed' && (state.read || hat === 'admin' || hat === 'vp') ? <Card><Heading level={2}>{c.title}</Heading><Body accessibilityRole="alert">{c.unavailable}</Body>
    <Button label={c.retry} variant="secondary" onPress={() => { void load(); }} /></Card> : null;
  // Somebody who read budgets here a moment ago may have typed one: the card stays for that form alone.
  if (state.access?.canRead || state.read) return <BudgetCard c={c} failed={failed} checking={state.status === 'loading'} writer={writer} organizationID={organizationID} chapterID={chapterID} ended={!state.access?.canRead} canSave={state.access?.canSave ?? false} readAccess={load} />;
  return failed;
}

type Page = { status: 'loading' | 'ready' | 'failed'; budgets: ChapterBudget[]; more: boolean; page: number };

function BudgetCard({ c, failed, checking, writer, organizationID, chapterID, ended, canSave, readAccess }: {
  c: ChapterBudgetCopy; failed: ReactElement | null; checking: boolean; writer: MobileSessionWriter; ended: boolean; canSave: boolean; readAccess: () => Promise<void>;
} & BudgetScope) {
  const { locale } = useNativeUi();
  const currency = useMemberOrganizationCurrency();
  const held = useRetainedDraft<Editing>({ surface: chapterBudgetSurface, item: chapterID, empty: CLOSED, fresh: true });
  const editing = held.shown ? held.value.draft : null;
  const [opened, setOpened] = useState(false);
  const open = opened || editing !== null;
  const [page, setPage] = useState<Page>({ status: 'loading', budgets: [], more: false, page: 0 });
  const [saved, setSaved] = useState(false);
  const generation = useRef(0);
  // The page last asked for: Try again asks for that one, not for the one still on screen.
  const wanted = useRef(0);
  const read = useCallback(async (number: number) => {
    const current = ++generation.current;
    wanted.current = number;
    setPage((previous) => ({ ...previous, status: 'loading' }));
    try {
      const next = await loadBudgets(writer, { organizationID, chapterID }, number);
      if (current === generation.current) setPage({ status: 'ready', ...next, page: number });
    } catch (error) {
      if (current !== generation.current) return;
      setPage((previous) => budgetReadRefused(error) ? { status: 'failed', budgets: [], more: false, page: 0 } : { ...previous, status: 'failed' });
    }
  }, [writer, organizationID, chapterID]);
  // Financial contents are read only once somebody opens the card.
  useEffect(() => { if (open && !ended) void read(wanted.current); return () => { generation.current += 1; }; }, [open, ended, read]);
  const sending = held.pending === 'sending';
  const line = useOutcomeInView(saved ? 'saved' : null, sending);
  useAlertAnnouncement(saved ? c.saved : null);

  const reading = page.status === 'loading';
  // From here on the page to read is the one the budget stands on, also when another was asked for and not reached.
  const start = (draft: BudgetDraft) => { setSaved(false); wanted.current = draft.id ? page.page : 0; held.set({ draft, opened: draft, unsure: false, changed: false }); };
  const cancel = () => {
    const { draft, opened: before } = held.value;
    if (!draft || JSON.stringify(draft) === JSON.stringify(before)) { held.discard(); return; }
    const name = draft.title.trim();
    // The phone cuts a long title; the text below it wraps, so the name stands there.
    Alert.alert(c.discardTitle, name ? `${fillBudget(c.quoted, { text: name })}\n\n${c.discardBody}` : c.discardBody, [
      { text: c.keepEditing, style: 'cancel' },
      { text: c.discard, style: 'destructive', onPress: held.discard },
    ]);
  };
  const save = () => {
    const { draft, unsure } = held.value;
    if (!draft || draft.id || !unsure) { void send(); return; }
    // Nothing tells a second new budget from the first, and there is no delete.
    Alert.alert(c.againTitle, c.againBody, [
      { text: c.lookFirst, style: 'cancel' },
      { text: c.again, onPress: () => { void send(); } },
    ]);
  };
  const send = async () => {
    const attempt = currency ? held.begin() : null;
    if (!attempt?.value.draft || !currency) return;
    const { draft } = attempt.value;
    setSaved(false);
    try {
      await saveBudget(writer, { organizationID, chapterID }, draft, currency);
      attempt.settle('done');
      // The card stays open on the list the budget is in: a new one comes first.
      setOpened(true); setSaved(true);
      await read(draft.id ? wanted.current : 0);
    } catch (error) {
      const answer = budgetFailure(error);
      // A new budget has no latest version to reopen.
      const reason = answer === 'changed' && !draft.id ? 'failed' : answer;
      const changed = reason === 'changed';
      attempt.settle(changed || reason === 'unconfirmed' ? { failed: reason, afterRead: { value: { ...attempt.value, changed, unsure: attempt.value.unsure || !changed }, basis: '' } } : { failed: reason });
      if (reason === 'currency') refreshMemberConfiguration();
      // Nobody knows whether it was saved: read the list again, so the person can look.
      if (reason === 'unconfirmed' || reason === 'changed') { setOpened(true); await read(draft.id ? wanted.current : 0); }
      if (reason === 'reader' || reason === 'refused') await readAccess();
    }
  };
  const { unsure, changed } = held.value;
  const failure = unsure && !changed ? 'unconfirmed' : !unsure && held.failed && held.failed in c.failure ? held.failed as BudgetFailure : changed ? 'changed' : null;
  // The second try may name what the next one needs. It says nothing about the first.
  const also = failure === 'unconfirmed' && held.failed && held.failed in c.also ? c.also[held.failed as keyof ChapterBudgetCopy['also']] : null;
  const editor = editing && currency ? <BudgetEditor c={c} draft={editing} currency={currency} canSave={canSave} sending={sending}
    readOnly={ended || failure === 'reader' ? null : c.readOnly}
    failure={failure ? [c.failure[failure], also].filter(Boolean).join(' ') : null}
    onChange={(change) => held.set((previous) => ({ ...previous, draft: previous.draft ? change(previous.draft) : null }))}
    onSave={save} onCancel={cancel} /> : null;
  // What is saved now stands under the form when the two have to be compared.
  const compare = unsure || changed;
  const inList = editing !== null && !compare && page.budgets.some((budget) => budget.id === editing.id);
  const blocked = editing !== null || sending;

  // The text may say to press Refresh budgets: here it asks again whether the person may read them.
  if (ended) return editor ? <Card><Heading level={2}>{c.title}</Heading>
    <Body muted>{c.privacy}</Body>
    {editor}
    {failed ? <Body accessibilityRole="alert">{c.unavailable}</Body> : null}
    <Button fitWords label={c.refresh} variant="quiet" busy={checking} disabled={checking || sending} disabledReason={c.wait} onPress={() => { void readAccess(); }} /></Card> : failed;
  return <Card>
    <Heading level={2}>{c.title}</Heading>
    <Body muted>{c.privacy}</Body>
    {/* Beside an open form the line stands where Save was: added up here, it pushed the message under the form off the screen. */}
    {canSave || editor ? null : <Body>{c.readOnly}</Body>}
    {/* A budget somebody typed waits until the app has checked them again: say so when that check failed. */}
    {canSave && !held.shown ? <SavedWorkWaiting failure={held.readFailure} /> : null}
    {editing ? null : <Button fitWords label={open ? c.hide : c.show} variant="secondary" expanded={open} onPress={() => { setSaved(false); setOpened(!open); }} />}
    {open ? <>
      <View ref={line} collapsable={false}>{saved ? <Notice tone="good">{c.saved}</Notice> : null}</View>
      {currency === null ? <View style={styles.block}><Body>{c.currency}</Body><Button label={c.retry} variant="secondary" onPress={refreshMemberConfiguration} /></View> : null}
      {canSave && currency && !editing ? <Button fitWords label={c.create} busy={reading} disabled={reading || !held.shown} disabledReason={c.wait} onPress={() => start(blankBudget())} /> : null}
      {inList ? null : editor}
      {reading && !page.budgets.length ? <Body muted>{c.loading}</Body> : null}
      {page.status === 'failed' ? <View style={styles.block}><Body accessibilityRole="alert">{c.unavailable}</Body>
        <Button label={c.retry} variant="secondary" onPress={() => { void read(wanted.current); }} /></View> : null}
      {page.status === 'ready' && !page.budgets.length ? <Body>{c.empty}</Body> : null}
      {currency ? page.budgets.map((budget) => budget.id === editing?.id && inList ? <View key={budget.id}>{editor}</View>
        // Only a list that was just read says what is saved now.
        : budget.id === editing?.id && page.status !== 'ready' ? null : <View key={budget.id} style={styles.block}>
        {budget.id === editing?.id ? <Body>{c.savedNow}</Body> : null}
        <Heading level={3}>{budget.title}</Heading>
        <Body muted>{`${day(budget.periodStart, locale)} – ${day(budget.periodEnd, locale)}`}</Body>
        {budget.notes ? <Body>{budget.notes}</Body> : null}
        {budget.items.map((item, index) => <View key={index} style={styles.line}>
          <Body>{item.name}</Body>
          <Body muted>{`${fillBudget(c.planned, { currency })}: ${formatMoneyAmount(item.planned, currency, locale)}`}</Body>
          <Body muted>{`${fillBudget(c.actual, { currency })}: ${formatMoneyAmount(item.actual, currency, locale)}`}</Body>
        </View>)}
        {canSave ? <Button fitWords label={c.editShort} accessibilityLabel={fillBudget(c.edit, { title: budget.title })} variant="secondary"
          disabled={blocked || reading || !held.shown} disabledReason={blocked ? c.editorOpen : c.wait} onPress={() => start(budgetDraft(budget))} /> : null}
      </View>) : null}
      {page.page > 0 || page.more ? <View style={styles.block}>
        {page.page > 0 ? <Button fitWords label={c.previous} variant="secondary" disabled={blocked || reading} disabledReason={blocked ? c.editorOpen : c.wait} onPress={() => { void read(page.page - 1); }} /> : null}
        {page.more ? <Button fitWords label={c.next} variant="secondary" disabled={blocked || reading} disabledReason={blocked ? c.editorOpen : c.wait} onPress={() => { void read(page.page + 1); }} /> : null}
      </View> : null}
      <Button fitWords label={c.refresh} variant="quiet" busy={reading} disabled={reading || sending} disabledReason={c.wait} onPress={() => { void readAccess(); void read(wanted.current); }} />
    </> : null}
  </Card>;
}

const day = (value: string, locale: string) => deviceCalendarDay(value, locale, { dateOnly: true }) ?? value;

function BudgetEditor({ c, draft, currency, canSave, readOnly, sending, failure, onChange, onSave, onCancel }: {
  c: ChapterBudgetCopy; draft: BudgetDraft; currency: string; canSave: boolean; readOnly: string | null; sending: boolean; failure: string | null;
  onChange: (change: (previous: BudgetDraft) => BudgetDraft) => void; onSave: () => void; onCancel: () => void;
}) {
  const theme = useTheme();
  const line = useOutcomeInView(failure, sending);
  useAlertAnnouncement(sending ? null : failure);
  const problem = budgetProblem(draft, currency);
  const change = (patch: Partial<BudgetDraft>) => onChange((previous) => ({ ...previous, ...patch }));
  const changeLine = (index: number, patch: Partial<BudgetDraft['items'][number]>) => onChange((previous) => ({
    ...previous, items: previous.items.map((item, at) => at === index ? { ...item, ...patch } : item),
  }));
  const dates = [['periodStart', c.start, undefined], ['periodEnd', c.end, draft.periodStart || undefined]] as const;
  const full = draft.items.length >= MAX_BUDGET_LINES;
  return <View style={styles.block}>
    <Heading level={3}>{c.editor}</Heading>
    <Field label={c.name} value={draft.title} maxLength={160} locked={sending} onChange={(title) => change({ title })} />
    {dates.map(([key, label, minimum]) => <DateField key={key} title={label} label={label} value={draft[key]} editable={!sending} clearable={false}
      minimumDate={minimum} onChange={(value) => change({ [key]: value })}
      fallback={<Field label={label} hint={c.dateFormat} value={draft[key]} maxLength={10} locked={sending} onChange={(value) => change({ [key]: value })} />} />)}
    <Field label={c.notes} value={draft.notes} maxLength={4000} multiline locked={sending} onChange={(notes) => change({ notes })} />
    {draft.items.map((item, index) => {
      const heading = fillBudget(c.line, { number: index + 1 });
      return <View key={index} style={styles.line}>
        <Body>{heading}</Body>
        <Field label={c.lineName} spoken={`${heading}, ${c.lineName}`} value={item.name} maxLength={160} locked={sending} onChange={(name) => changeLine(index, { name })} />
        {(['planned', 'actual'] as const).map((key) => {
          const label = fillBudget(c[key], { currency });
          return <Field key={key} amount label={label} spoken={`${heading}, ${label}`} value={item[key]} maxLength={16} locked={sending} onChange={(value) => changeLine(index, { [key]: value })} />;
        })}
        <Button fitWords label={fillBudget(c.removeLine, { number: index + 1 })} variant="quiet" disabled={sending || draft.items.length === 1}
          disabledReason={sending ? c.wait : c.lastLine} onPress={() => onChange((previous) => ({ ...previous, items: previous.items.filter((_, at) => at !== index) }))} />
      </View>;
    })}
    <Button fitWords label={c.addLine} variant="secondary" disabled={sending || full} disabledReason={sending ? c.wait : c.lineLimit}
      onPress={() => onChange((previous) => ({ ...previous, items: [...previous.items, { name: '', planned: '0', actual: '0' }] }))} />
    <View ref={line} collapsable={false}>{failure ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{failure}</Body> : null}</View>
    {canSave ? <Button fitWords label={sending ? c.saving : c.save} busy={sending} disabled={sending || problem !== null}
      disabledReason={sending ? c.wait : problem ? c.problem[problem] : undefined} onPress={onSave} /> : readOnly ? <Body>{readOnly}</Body> : null}
    <Button fitWords label={c.cancel} variant="quiet" disabled={sending} disabledReason={c.wait} onPress={onCancel} />
  </View>;
}

function Field({ label, spoken, hint, value, onChange, locked, maxLength, multiline = false, amount = false }: {
  label: string; spoken?: string; hint?: string; value: string; onChange: (value: string) => void; locked: boolean; maxLength: number; multiline?: boolean; amount?: boolean;
}) {
  const theme = useTheme();
  return <View style={styles.field}>
    <Body>{label}</Body>
    {hint ? <Body muted>{hint}</Body> : null}
    <TextInput accessibilityLabel={spoken ?? label} accessibilityHint={hint} value={value} onChangeText={onChange} editable={!locked} maxLength={maxLength} multiline={multiline}
      // An amount can be below zero, and iPhone's number pad has no minus sign.
      keyboardType={amount ? Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'numeric' : 'default'}
      keyboardAppearance={theme.appearance} selectionColor={theme.primary}
      style={[styles.input, multiline ? styles.multiline : null, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]} />
  </View>;
}

const styles = StyleSheet.create({
  block: { gap: spacing.sm, marginTop: spacing.md },
  line: { gap: spacing.xs, marginTop: spacing.sm },
  field: { gap: spacing.xs },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16 },
  multiline: { minHeight: minimumTouchTarget * 2, textAlignVertical: 'top' },
});
