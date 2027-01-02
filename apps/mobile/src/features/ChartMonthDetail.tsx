import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { pulseRowLabel } from '../../../../src/features/pulse/pulseCharts.js';
import { MAX_GOAL, NOTE_LIMIT, NOTE_MONTHS, goalValue, noteTextAllowed } from '../../../../src/features/pulse/pulseTimeline.js';
import { monthsAvailable } from '../../../../src/features/pulse/pulseMonths.js';
import { Body, Button } from '../components/ui';
import { TextInput } from '../components/Text';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useScreenKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import type { SavedChart } from '../lib/savedPulseCharts';
import { useNativeUi } from '../lib/useNativeUi';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { ChartReadError, TimelineError, updateTimeline, type ChartRpc, type TimelineChange } from '../services/savedPulseCharts';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import type { Sheet } from './SavedPulseCharts';

type Editor = {
  client: ChartRpc; hat: string; busy: boolean; valid: () => boolean; beginWrite: () => () => void;
  replace: (prior: SavedChart, next: SavedChart) => void; Sheet: typeof Sheet;
};
type Action = TimelineChange['action'];
const labels: Record<Action, NativeUiKey> = {
  save: 'Save privately', publish: 'Share note', withdraw: 'Make private', remove: 'Remove note', goal: 'Save goal',
};
const success: Record<Action, NativeUiKey> = {
  save: 'Note saved privately.', publish: 'Note shared.', withdraw: 'Note made private.', remove: 'Note removed.', goal: 'Monthly goal saved.',
};
const failure: Record<TimelineError['reason'], NativeUiKey> = {
  connection: 'Connection interrupted. Check your connection and try again.',
  invalid: 'Write one line of up to {limit} characters without < or >.',
  limit: 'This chart has notes for {count} months. Remove one before adding another.',
  changed: 'The chart, note or your access changed. Refresh saved charts to check before trying again.',
  unconfirmed: 'Couldn’t confirm the change. Try again or refresh saved charts.',
};

export function ChartMonthDetail({ chart, row, editor }: {
  chart: SavedChart; row: SavedChart['figures']['rows'][number]; editor?: Editor;
}) {
  const { t, language } = useNativeUi();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<NativeUiKey | null>(null);
  useAlertAnnouncement(notice && t(notice));
  if (!monthsAvailable(chart) || chart.readOnlySpec) return null;
  const owner = chart.owned && editor && chart.notes ? editor : null;
  const shareable = chart.scope !== 'personal' && !chart.figures.person;
  if (!owner && !shareable) return null;
  const month = row.label;
  const date = pulseRowLabel(month, language);
  const note = chart.notes?.find(item => item.month === month);
  const text = note && (owner || note.shared) ? note.text : '';
  const audience = t(chart.scope === 'personal' ? 'Only me' : chart.scope === 'chapter' ? 'My campaign' : 'Organization staff');
  const gap = row.value - (chart.goal ?? 0);
  if (!owner && !chart.goal && !text) return null;
  return <View style={{ gap: spacing.sm }}>
    {chart.goal ? <Body fitWords>{t('{date} · Monthly goal: {goal}', { date, goal: chart.goal })} · {gap === 0
      ? t('Goal met') : t(gap > 0 ? '{count} above goal' : '{count} below goal', { count: Math.abs(gap) })}</Body> : null}
    {text ? <Body fitWords>{t(note?.shared ? '{date} · Shared note' : '{date} · Private note', { date })}{'\n'}{text}</Body> : null}
    {owner ? <>
      <Button fitWords keepPill variant="secondary" label={t('Notes and goal · {date}', { date })} disabled={owner.busy || saving}
        disabledReason={t('Wait for the current chart change to finish.')} onPress={() => { setNotice(null); setOpen(true); }} />
      {open ? <owner.Sheet title={chart.title} onClose={() => setOpen(false)} keyboardActions>
        <TimelineForm chart={chart} month={month} date={date} audience={audience} editor={owner} busy={saving} setBusy={setSaving}
          done={message => { setOpen(false); setNotice(message); }} />
      </owner.Sheet> : null}
    </> : null}
    {notice ? <Body fitWords accessibilityRole="alert">{t(notice)}</Body> : null}
  </View>;
}

function TimelineForm({ chart, editor, month, date, audience, busy, setBusy, done }: {
  chart: SavedChart; editor: Editor; month: string; date: string; audience: string; done: (message: NativeUiKey) => void;
  busy: boolean; setBusy: (value: boolean) => void;
}) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const note = chart.notes?.find(item => item.month === month);
  const [action, choose] = useState<Action | null>(null);
  const [text, setText] = useState(note?.text ?? '');
  const [target, setTarget] = useState(String(chart.goal ?? ''));
  const [error, setError] = useState<NativeUiKey | null>(null);
  // Each step replaces the last one's buttons; a screen reader goes to its question.
  const lead = useRef<View>(null);
  useEffect(() => {
    const node = action && lead.current;
    if (node) requestAnimationFrame(() => AccessibilityInfo.sendAccessibilityEvent(node, 'focus'));
  }, [action]);
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const { block, relay } = useScreenKeyboardRevealBlocks();
  const reveal = block('chart-month', { dock: true });
  const params = { date, audience, limit: NOTE_LIMIT, count: NOTE_MONTHS, max: MAX_GOAL };
  const message = error && t(error, params);
  useAlertAnnouncement(message);
  const goalLabel = 'Monthly goal · whole number from 1 to {max}' as const;
  const noteLabel = 'Private note for {date}' as const;
  const saved = note?.text ?? '';
  async function submit(kind: Action) {
    if (pending.current || !editor.valid()) return;
    let change: TimelineChange;
    if (kind === 'goal') {
      try { change = { action: 'goal', goal: goalValue(target.trim()) }; }
      catch { setError(goalLabel); return; }
    } else {
      if (kind === 'save' && (!text.trim() || !noteTextAllowed(text))) { setError(failure.invalid); return; }
      change = { action: kind, month, text: kind === 'save' ? text : saved, revision: note?.revision ?? 0 };
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    const finish = editor.beginWrite();
    const current = () => mounted.current && editor.valid();
    // Only feedback expires. The checked write can still commit after the
    // deadline, even if the sheet closes. Keep both locks until it settles.
    const feedbackTimer = setTimeout(() => {
      if (current()) setError('Waiting for confirmation. If the save fails, you can try again.');
    }, READ_DEADLINE_MS);
    try {
      const updated = await updateTimeline(editor.client, editor.hat, chart, change, current);
      if (editor.valid()) {
        editor.replace(chart, updated);
        if (mounted.current) done(kind === 'goal' && !updated.goal ? 'Monthly goal removed.' : success[kind]);
      }
    } catch (cause) {
      const reason = cause instanceof TimelineError ? cause.reason : cause instanceof ChartReadError
        ? cause.reason === 'connection' ? 'connection' : 'changed' : 'unconfirmed';
      if (current()) setError(failure[reason]);
    } finally {
      clearTimeout(feedbackTimer);
      pending.current = false;
      setBusy(false);
      finish();
    }
  }
  if (!action) return <>
    <Body fitWords>{date} · {audience}</Body>
    {saved ? <Body fitWords>{saved}</Body> : null}
    <Button fitWords keepPill label={t(saved ? 'Edit note' : 'Add note')} onPress={() => choose('save')} />
    {saved && chart.scope !== 'personal' && !chart.figures.person
      ? <Button fitWords keepPill label={t(note?.shared ? 'Make private' : 'Review and share')} variant="secondary"
        onPress={() => choose(note?.shared ? 'withdraw' : 'publish')} /> : null}
    {saved ? <Button fitWords keepPill label={t('Remove note')} variant="destructive" onPress={() => choose('remove')} /> : null}
    <Button fitWords keepPill label={t(chart.goal ? 'Edit monthly goal' : 'Set monthly goal')} variant="secondary" onPress={() => choose('goal')} />
  </>;
  const label = t(action === 'goal' ? goalLabel : noteLabel, params);
  const feedback = message ? <Body fitWords accessibilityRole="alert">{message}</Body> : null;
  return <>
    {relay}
    <View {...reveal.block} style={{ gap: spacing.md }}>
      {action === 'goal' || action === 'save' ? <>
        <View ref={lead} accessible><Body fitWords>{label}</Body></View>
        <Body fitWords muted>{action === 'goal' ? t('Visible to: {audience}. Clear the field to remove the goal.', params)
          : t('One line without < or >, up to {limit} characters. One note per month, up to {count} months.', params)}</Body>
        {action === 'save' ? <Body fitWords muted>{t(note?.shared ? 'Saving removes the shared version. Only you will see this note.'
          : 'Only you can see a private note. Downloads leave notes out.')}</Body> : null}
        <TextInput {...reveal.field} accessibilityLabel={label} editable={!busy}
          keyboardType={action === 'goal' ? 'number-pad' : 'default'} multiline={action === 'save'}
          keyboardAppearance={theme.appearance} selectionColor={theme.primary}
          value={action === 'goal' ? target : text} onChangeText={value => {
            setError(null);
            if (action === 'goal') setTarget(value);
            else setText(value.replace(/[\r\n\t]+/g, ' '));
          }}
          style={{ color: theme.foreground, backgroundColor: theme.card, borderColor: theme.foreground,
            borderWidth: 1, borderRadius: radii.sm, minHeight: minimumTouchTarget, padding: spacing.sm }} />
      </> : <>
        <View ref={lead} accessible><Body fitWords>{t(action === 'publish' ? 'Share this exact note for {date} with {audience}?'
          : action === 'withdraw' ? 'Make the note for {date} private again?' : 'Remove the note for {date} from the chart and all shared views?', params)}</Body></View>
        <Body fitWords>{saved}</Body>
      </>}
      {!reveal.docked && feedback}
      <ActionsWithDock reveal={reveal} notice={feedback}>
        <Button fitWords keepPill label={t(labels[action])} busy={busy} disabled={busy}
          variant={action === 'remove' ? 'destructive' : 'primary'} onPress={() => void submit(action)} />
      </ActionsWithDock>
    </View>
  </>;
}
