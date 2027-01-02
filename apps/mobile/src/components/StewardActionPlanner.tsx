import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, View } from 'react-native';
import type { useActionPlanner } from '../../../../src/features/compass/useActionPlanner.js';
import { formerPlanRows } from '../../../../src/features/compass/formerPlanRows.js';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { requestWordsCopy } from '../lib/clipboardRequest';
import { wrapRowLabel } from '../lib/lineBreaks';
import { zoneForGroup } from '../../../../src/lib/groupTimeZoneModel.js';
import { zoneDay } from '../../../../src/lib/zoneTime.js';
import { useNativeUi } from '../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { Body, Button, ButtonRow, Card, Heading, InnerTile, Screen } from './ui';
import { StewardFailure } from './StewardFailure';
import { Text, TextInput } from './Text';

type Props = { planner: ReturnType<typeof useActionPlanner> };

function Question({ planner: p }: Props) {
  const theme = useTheme();
  const { copy: c, question, lesson, entry } = p;
  const [checks, setChecks] = useState(0);
  return <>
    <Card>
      <Body muted>{p.position}</Body>
      {p.context.length === 1 ? <Body>{c.written}: “{p.context[0]!.value}”</Body> : null}
      <Heading level={2}>{question.prompt}</Heading>
      <Body>{question.lead}</Body>
      {p.context.length > 1 ? <InnerTile>
        {p.context.map(row => <Body key={row.index}>{row.label}: {row.value}</Body>)}
      </InnerTile> : null}
      {/* Three shares of a row are too narrow for these words in Spanish ("Reflexionar"): each is as wide as its words. */}
      <View style={styles.phases}>
        {p.help.map(item => <Button key={item.name} variant="quiet" label={item.title}
          expanded={item.name === p.hint} onPress={() => p.toggle(item.name)} />)}
      </View>
      {p.note ? <InnerTile>
        <Body>{p.note}</Body>
        {p.hint === 'example' && !entry.value.trim()
          ? <Button variant="secondary" label={c.use} onPress={() => p.change(question.example)} /> : null}
      </InnerTile> : null}
      <Body>{c.answer} · {entry.value.length}/{c.answerLimit}</Body>
      <TextInput
        key={p.index}
        multiline
        maxLength={c.answerLimit}
        keyboardAppearance={theme.appearance}
        accessibilityLabel={question.prompt}
        placeholder={c.placeholder}
        placeholderTextColor={theme.mutedForeground}
        value={entry.value}
        onChangeText={value => p.change(value)}
        style={[styles.input, { backgroundColor: theme.input, color: theme.foreground, borderColor: theme.border }]}
      />
      {p.error ? <>
        <StewardFailure key={checks}>{c.blank}</StewardFailure>
        <Text accessibilityRole="alert" style={{ color: theme.statusDanger }}>{c.blank}</Text>
      </> : null}
      {p.canGoBack ? <Button label={c.back} variant="quiet" onPress={p.previous} /> : null}
      <ButtonRow>
        <Button label={c.later} variant="quiet" onPress={() => p.advance(true)} />
        <Button label={p.next} onPress={() => { p.advance(); setChecks((n) => n + 1); }} />
      </ButtonRow>
    </Card>
    <Card>
      <Body muted>{c.optional}</Body>
      <Heading level={3}>{lesson.title}</Heading>
      <Body>{lesson.idea}</Body>
      <Button label={c.explore} variant="secondary" onPress={() => p.explore(lesson)} />
    </Card>
    <Button label={c.conversation} variant="secondary" onPress={() => p.show('practice')} />
    {p.phase !== 4 ? <Button label={c.debrief} variant="secondary" onPress={() => p.go(p.stages[4]!.rows[0]!.index)} /> : null}
  </>;
}

function Plan({ planner: p }: Props) {
  const c = p.copy;
  return <>
    <Body>{p.count}</Body>
    {p.pickupLabel ? <Button variant="secondary" label={p.pickupLabel} onPress={p.resume} /> : null}
    <Body muted>{c.review}</Body>
    {p.stages.map(stage => <Card key={stage.number}>
      <Heading level={3}>{stage.label}</Heading>
      {stage.rows.map(row => <InnerTile key={row.index}>
        <Body>{row.label}</Body>
        {row.status !== 'done' ? <Body muted>{row.status === 'draft' ? c.draft : row.status === 'deferred' ? c.deferred : c.add}</Body> : null}
        {row.value ? <Body>{row.value}</Body> : null}
        <Button variant="quiet" label={c.edit} accessibilityLabel={c.edit + ': ' + row.label} onPress={() => p.go(row.index, true)} />
      </InnerTile>)}
    </Card>)}
  </>;
}

function Learning({ planner: p }: Props) {
  const { copy: c, lesson, feedback } = p;
  if (p.page === 'toolkit') return <>
    {c.lessons.map(topic => <Card key={topic.collection}>
      <Body>{topic.collection}</Body>
      <Button label={topic.title} variant="secondary" onPress={() => p.explore(topic)} />
    </Card>)}
    <Button label={c.conversation} variant="secondary" onPress={() => p.show('practice')} />
  </>;
  if (p.page === 'lesson') return <Card>
    <Body>{lesson.idea}</Body>
    <InnerTile><Heading level={3}>{c.scenario}</Heading><Body>{lesson.story}</Body></InnerTile>
    <Heading level={3}>{c.apply}</Heading>
    <Body>{lesson.apply}</Body>
    <Button label={c.conversation} variant="secondary" onPress={() => p.show('practice')} />
  </Card>;
  return <Card>
    <InnerTile><Body>{p.practice.opener}</Body></InnerTile>
    {feedback ? <>
      <Body>{c.you}: {feedback.say}</Body>
      <Body>{c.colleague}: {feedback.reply}</Body>
      <InnerTile><Body>{c.compass}: {feedback.feedback}</Body></InnerTile>
      {p.followUp ? <>
        <Body>{c.you}: {p.followUp.say}</Body>
        <Body>{c.colleague}: {p.followUp.reply}</Body>
        <InnerTile><Body>{c.compass}: {p.followUp.feedback}</Body></InnerTile>
      </> : feedback.next ? <>
        <Heading level={3}>{c.follow}</Heading>
        {feedback.next.map((item, i) => <Button key={item.say} label={item.say} variant="secondary" onPress={() => p.follow(i)} />)}
      </> : null}
      <Button label={c.again} variant="secondary" onPress={() => p.respond(-1)} />
    </> : <>
      <Heading level={3}>{c.respond}</Heading>
      {p.practice.options.map((option, i) => <Button key={option.say} label={option.say} variant="secondary" onPress={() => p.respond(i)} />)}
    </>}
  </Card>;
}

export function PlanTools({ planner: p, detail = false }: Props & { detail?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const theme = useTheme();
  const { copy: c, work: w } = p;
  if (!w.enabled) return null;
  const related = detail ? w.plans.filter(plan => plan.tasks.some(task => task.id === w.source?.id)) : [];
  return <>
    <ButtonRow>
      <Button label={c.enter} variant="secondary" onPress={p.enter} />
      {related.map(plan => <Button key={plan.id} label={c.resume + ': ' + plan.title} variant="quiet"
        onPress={() => { p.enter(); w.choose(plan.id); }} />)}
      {!detail && w.plans.length ? <Button variant="quiet" expanded={expanded}
        label={w.filter ? c.summary + ': ' + w.filter.title : c.summary} onPress={() => setExpanded(!expanded)} /> : null}
    </ButtonRow>
    {!detail && w.filter ? <ButtonRow>
      <Body>{w.filterProgress}</Body>
      <Button variant="quiet" label={c.resume} onPress={() => { p.enter(); w.choose(w.filter!.id); }} />
    </ButtonRow> : null}
    {!detail && expanded ? <Card>
      <Button label={c.all} selected={!w.filter} variant="quiet" onPress={() => { w.update({ filter: '' }); setExpanded(false); }} />
      {w.plans.map(plan => <Button key={plan.id} label={plan.title} selected={plan.id === w.filter?.id} variant="quiet"
        onPress={() => { w.update({ filter: plan.id }); setExpanded(false); }} />)}
    </Card> : null}
    {w.message && w.message !== c.saved ? <InnerTile>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: theme.foreground }}>{w.message}</Text>
      <Button label={c.retry} variant="quiet" busy={w.busy} onPress={() => void w.run('list')} />
    </InnerTile> : null}
  </>;
}

// #14473: titles and last-saved times of the
// author's own plans the planner can no longer reach; delete only, confirmed
// beside the row it removes. Never answers, tasks or links.
type FormerWork = {
  temporary: boolean; formerFailed: boolean; busy: boolean; prompt: string; promptText: string;
  former: { id: string; title: string; updatedAt: string }[] | null;
  run: (action: string, id?: string) => Promise<void>; update: (patch: { prompt: string }) => void; confirm: () => void;
};
type FormerCopy = Record<'formerUnavailable' | 'retry' | 'former' | 'formerNote' | 'formerSaved' | 'formerDelete' | 'waiting' | 'accept' | 'cancel', string>;

function FormerPlans(props: { work: FormerWork; copy: FormerCopy; retry: () => void; reads: number }) {
  const w = props.work;
  const c = props.copy;
  const { language, regionalFormats } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  if (w.temporary) return null;
  if (w.formerFailed) return <InnerTile>
    <StewardFailure key={props.reads}>{c.formerUnavailable}</StewardFailure>
    <Text accessibilityRole="alert" style={{ color: theme.foreground }}>{c.formerUnavailable}</Text>
    <Button label={c.retry} variant="quiet" onPress={props.retry} />
  </InnerTile>;
  if (!w.former?.length) return null;
  const { zone, rows } = formerPlanRows(w.former, language, viewerZone, regionalFormats, parseDatabaseTimestamp);
  return <>
    <Button label={`${c.former} (${rows.length})`} variant="quiet" expanded={open} onPress={() => setOpen(!open)} />
    {open ? <>
      <Body muted>{c.formerNote}</Body>
      <Body muted>{c.formerSaved}{zone ? ` (${zone})` : ''}</Body>
      {rows.map(row => <InnerTile key={row.id}>
        <Body>{row.title}</Body>
        {row.saved ? <Body muted>{row.saved}</Body> : null}
        <Button label={c.formerDelete} accessibilityLabel={c.formerDelete + ': ' + row.title} variant="destructive"
          disabled={w.busy} disabledReason={c.waiting} onPress={() => w.update({ prompt: 'former:' + row.id })} />
        {w.prompt === 'former:' + row.id ? <>
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: theme.foreground }}>{w.promptText}</Text>
          <ButtonRow><Button label={c.accept} variant="danger" onPress={w.confirm} />
            <Button label={c.cancel} variant="quiet" onPress={() => w.update({ prompt: '' })} /></ButtonRow>
        </> : null}
      </InnerTile>)}
    </> : null}
  </>;
}

// A plan that may not be saved here can still be taken along (#15817).
function CopyText(props: Props) {
  const p = props.planner;
  const { t } = useNativeUi();
  const text = p.text();
  // What was said belongs to the words it was said about: more typing ends it.
  const [said, setSaid] = useState<{ text: string; ok: boolean; attempt: number } | null>(null);
  return <>
    <Button label={p.copy.copyText} variant="secondary" onPress={() => setSaid({ text, ok: requestWordsCopy(text).ok, attempt: (said?.attempt ?? 0) + 1 })} />
    {said?.text === text && !said.ok ? <StewardFailure key={said.attempt}>{p.copy.copyFailed}</StewardFailure> : null}
    {said?.text === text ? <View accessibilityLiveRegion={said.ok ? 'polite' : undefined}>
      <Body>{said.ok ? t('Copy requested. Paste to check the words.') : p.copy.copyFailed}</Body>
    </View> : null}
  </>;
}

function PlanWorkspace({ planner: p }: Props) {
  const { work: w, copy: c } = p;
  const theme = useTheme();
  // A due date is the task chapter's calendar day; overdue is judged on that chapter's clock, not the phone's.
  // Until the group clock read has answered (held or released), nothing is called overdue: no zone is assumed.
  const { zones, resolvedViewerZone } = useSessionViewerTimeZone();
  const today = resolvedViewerZone ? zoneDay(new Date(), zoneForGroup(zones, { chapterId: w.chapter })) : null;
  const [expanded, setExpanded] = useState(false);
  const [find, setFind] = useState(false);
  const [creating, setCreating] = useState(false);
  // Only fixed failure copy, never a title, answer, prompt or success.
  const failure = [c.changed, c.removed, c.taskMissing, c.searchFailed, c.failed, c.notSaved,
    c.saveUnsure, c.refused, c.denied, c.unavailable, c.formerFailed].find((line) => line === w.message);
  const receipt = w.message === c.saved || w.message === c.formerRemoved || w.message === c.taskCreated;
  const [reads, setReads] = useState(0);
  const retry = async () => {
    await w.run('list');
    if (!w.busy) setReads((n) => n + 1);
  };
  // A failed primary list never requested the former plans. Keep the
  // previous result quiet until a list actually reaches that second read.
  const [last, setLast] = useState({ reads, former: 0 });
  if (reads !== last.reads) setLast({ reads, former: failure ? last.former : reads });
  const source = w.source;
  const input = (label: string, value: string, change: (value: string) => void) => <>
    <Body>{label} · {value.length}/{c.titleLimit}</Body>
    <TextInput keyboardAppearance={theme.appearance} accessibilityLabel={label} value={value}
      maxLength={c.titleLimit} editable={!w.busy} onChangeText={change}
      style={[styles.field, { backgroundColor: theme.input, color: theme.foreground, borderColor: theme.border }]} />
  </>;
  const unsaved = w.dirty && !w.temporary ? <Body muted>{c.unsaved}</Body> : null;
  const summary = w.selected ? [w.selected.title, w.progress].filter(Boolean).join(' · ') : w.plans.length ? c.resume : c.summary;
  if (p.page !== 'plan' && !expanded && !w.prompt && !w.conflict && (!w.message || w.message === c.saved)) return <>
    <Button label={wrapRowLabel(summary)} accessibilityLabel={summary}
      variant="secondary" expanded={false} onPress={() => setExpanded(true)} />
    {unsaved}
  </>;
  return <Card>
    {p.page !== 'plan' ? <Button label={c.summary} variant="quiet" expanded onPress={() => setExpanded(false)} /> : null}
    {w.plans.length ? <><Heading level={3}>{c.resume}</Heading>
      {/* A plan's name is the steward's own words, up to 120 characters: one to a line, never a share of a row. */}
      <View accessibilityRole="radiogroup" accessibilityLabel={c.resume} style={styles.plans}>
        {w.plans.map(plan => <Button key={plan.id} label={plan.title} variant="quiet" selected={plan.id === w.selected?.id}
          disabled={w.busy} disabledReason={c.waiting} onPress={() => w.choose(plan.id)} />)}
      </View>
      <Button label={c.fresh} variant="secondary" disabled={w.busy} disabledReason={c.waiting} onPress={() => w.choose('')} />
    </> : null}
    {unsaved}
    {input(c.name, w.name, name => w.update({ name }))}
    <ButtonRow>
      <Button label={w.temporary ? c.keep : c.save} busy={w.busy} disabled={!w.name.trim()} disabledReason={c.needName} onPress={() => void w.run('save')} />
      {w.selected ? <Button label={c.remove} variant="destructive" disabled={w.busy} disabledReason={c.waiting} onPress={() => w.update({ prompt: 'delete' })} /> : null}
    </ButtonRow>
    {w.prompt && !w.prompt.startsWith('former:') ? <InnerTile>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: theme.foreground }}>{w.promptText}</Text>
      <ButtonRow><Button label={c.accept} variant="danger" onPress={w.confirm} />
        <Button label={c.cancel} variant="quiet" onPress={() => w.update({ prompt: '' })} /></ButtonRow>
    </InnerTile> : null}
    {failure ? <StewardFailure key={reads}>{failure}</StewardFailure> : null}
    {w.message && !(w.message === c.saved && w.dirty) ? <Text
      accessibilityRole={w.message === c.saved || w.message === c.formerRemoved ? undefined : 'alert'}
      accessibilityLiveRegion={receipt ? 'polite' : undefined} style={{ color: theme.foreground }}>{w.message}</Text> : null}
    {w.message && w.message !== c.saved && w.message !== c.formerRemoved && !w.conflict
      ? <Button label={c.retry} variant="quiet" busy={w.busy} onPress={() => { void retry(); }} /> : null}
    {w.message === c.refused ? <CopyText planner={p} /> : null}
    {w.conflict && w.selected ? <ButtonRow>
      <Button label={c.resume} disabled={w.busy} disabledReason={c.waiting} onPress={() => w.choose(w.selected!.id)} />
      <Button label={c.copyPlan} variant="secondary" busy={w.busy} disabled={!w.name.trim()} disabledReason={c.needName} onPress={() => void w.run('copy')} />
    </ButtonRow> : null}
    <FormerPlans work={w} copy={c} retry={() => { void retry(); }} reads={last.former} />
    {!w.selected && source ? <Body>{source.title} · {c.pending}</Body> : null}
    {w.selected ? <>
      <Heading level={3}>{c.linked}</Heading>
      <Body muted={!w.progress}>{w.progress || c.noLinked}</Body>
      {w.linked.map(task => <InnerTile key={task.id}>
        <Button label={wrapRowLabel(w.taskLabel(task, today))} accessibilityLabel={w.taskLabel(task, today)} variant="secondary"
          disabled={w.busy} disabledReason={c.waiting}
          onPress={() => task.id === source?.id ? p.exit() : void w.run('task', task.id)} />
        <Button label={c.unlink} accessibilityLabel={c.unlink + ': ' + task.title} variant="quiet"
          disabled={w.busy} disabledReason={c.waiting} onPress={() => void w.run('unlink', task.id)} />
      </InnerTile>)}
      {w.done > 0 && w.done === w.linked.length ? <>
        <Body>{c.complete}</Body>
        {p.page === 'plan' ? <Button label={c.debrief} onPress={() => p.go(p.stages[4]!.rows[0]!.index)} /> : null}
      </> : null}
      {source && !w.linked.some(row => row.id === source.id)
        ? <Button label={c.link + ': ' + source.title} disabled={w.busy} disabledReason={c.waiting} onPress={() => void w.run('link', source.id)} /> : null}
      <Button label={c.existing} variant="secondary" expanded={find} onPress={() => setFind(!find)} />
      {find ? <>
        {input(c.existing, w.query, query => w.update({ query, found: null }))}
        <Button label={c.find} busy={w.busy} onPress={() => void w.run('search')} />
        {w.found?.length === 0 ? <Text accessibilityLiveRegion="polite" style={{ color: theme.foreground }}>{c.none}</Text> : null}
        {w.found?.map(task => <Button key={task.id} label={wrapRowLabel(c.link + ': ' + w.taskLabel(task, today))}
          accessibilityLabel={c.link + ': ' + w.taskLabel(task, today)} variant="quiet"
          disabled={w.busy} disabledReason={c.waiting} onPress={() => void w.run('link', task.id)} />)}
      </> : null}
      {!w.temporary ? <Button label={creating ? c.hideTaskForm : c.create} variant="secondary" expanded={creating} onPress={() => setCreating(!creating)} /> : null}
      {creating && !w.temporary ? <>
        <Body>{c.confirmTask}</Body>
        {input(c.taskTitle, w.taskTitle, taskTitle => w.update({ taskTitle }))}
        <Button label={c.create} busy={w.busy} disabled={!w.taskTitle.trim()} disabledReason={c.needTask} onPress={() => void w.run('create_task')} />
      </> : null}
    </> : null}
  </Card>;
}

export function StewardActionPlanner({ planner: p, fromTasks = false, tabInset }: Props & { fromTasks?: boolean; tabInset?: number }) {
  const c = p.copy;
  const scroll = useRef<ScrollView>(null);
  const header = useRef<Text>(null);
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
    if (header.current) AccessibilityInfo.sendAccessibilityEvent(header.current, 'focus');
  }, [p.focusKey]);
  return <Screen scrollRef={scroll} tabRoot={tabInset !== undefined} bottomInset={tabInset}>
    {/* The way out keeps a line of its own: its Spanish label has a word too long for a third of a row. */}
    <Button variant="quiet" label={fromTasks ? c.close : c.exit} onPress={p.exit} />
    <ButtonRow>
      <Button variant="quiet" label={c.toolkit} onPress={() => p.show('toolkit')} />
      <Button variant="secondary" label={c.plan} onPress={() => p.show('plan')} />
    </ButtonRow>
    <Heading focusRef={header}>{c.title}</Heading>
    <Body muted>{p.work.enabled ? p.work.temporary ? c.sampleNotice : c.privateNotice : c.notice}</Body>
    {p.work.enabled ? <PlanWorkspace planner={p} /> : null}
    <View accessibilityRole="radiogroup" accessibilityLabel={c.title} style={styles.phases}>
      {p.stages.map(stage => {
        const complete = stage.rows.every(row => row.status === 'done');
        const current = p.page === 'question' && stage.number === p.phase;
        // The open stage already carries the shared check of a chosen option, so
        // a finished stage adds its own mark only while another stage is open.
        return <Button key={stage.number} variant="quiet"
          selected={current}
          label={complete ? `${current ? '' : '✓ '}${stage.label}` : `${stage.number + 1}. ${stage.label}`}
          accessibilityLabel={complete ? stage.label + ', ' + c.stageDone : `${stage.number + 1}. ${stage.label}`}
          onPress={() => p.go(stage.rows[0]!.index)} />;
      })}
    </View>
    {p.page === 'question' ? <Question planner={p} /> : <>
      <Heading level={2}>{p.title}</Heading>
      {p.page === 'plan' ? <Plan planner={p} /> : <Learning planner={p} />}
      <Button label={c.returnTo} onPress={() => p.show('question')} />
    </>}
  </Screen>;
}

const styles = StyleSheet.create({
  phases: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  plans: { alignItems: 'flex-start', gap: spacing.sm },
  field: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.sm, padding: spacing.md },
  input: {
    minHeight: minimumTouchTarget * 2, borderWidth: 1, borderRadius: radii.sm,
    padding: spacing.md, textAlignVertical: 'top',
  },
});
