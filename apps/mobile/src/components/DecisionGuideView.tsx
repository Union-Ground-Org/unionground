// REQ-UNIONGROUND-DECISION-GUIDE-PHONE-SCREENS-20261218 (#14696): a decision
// guide on a steward notice or a survey, read as a Timeline (the whole flow) or
// walked one step at a time (Guided). Reading or walking a guide never answers
// anything: no choice here reaches a survey, a poll or the server. The model is
// the website's (src/lib/decisionGuide.js); this file only draws it.
//
// <DecisionGuideButton guide /> opens the guide in the shared sheet and gives
// focus back to the button on close, so a survey card behind it keeps its
// unsubmitted answers and its place. <DecisionGuideSlot read /> is the line a
// notice or survey card shows: the button, a guide that is still loading, or
// a guide that could not be loaded, with the card still usable around it.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, findNodeHandle, StyleSheet, View, type Text as NativeText, type View as NativeView } from 'react-native';

import {
  advanceGuideWalkthrough,
  backGuideWalkthrough,
  startGuideWalkthrough,
  type DecisionGuide,
  type GuideStep,
  type GuideWalkthrough,
} from '../../../../src/lib/decisionGuide.js';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { STATUS_PILL_EDGE_WIDTH, statusTonePair } from '../theme/statusRamp';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { BottomSheet } from './BottomSheet';
import { Text } from './Text';
import { Body, Button, ButtonRow, Heading } from './ui';

export type DecisionGuideRead =
  | { status: 'none' }
  | { status: 'loading' }
  | { status: 'ready'; guide: DecisionGuide }
  | { status: 'failed'; retry?: () => void }
  | { status: 'unreadable' };

type Mode = 'timeline' | 'guided';

function moveFocus(ref: { current: NativeText | NativeView | null }) {
  requestAnimationFrame(() => {
    const node = ref.current ? findNodeHandle(ref.current) : null;
    if (node) AccessibilityInfo.setAccessibilityFocus(node);
  });
}

/** The kind word on its soft colour, as the case tree draws its states (2.8). */
function KindPill({ label, tone, onHeight }: { label: string; tone: 'info' | 'neutral' | 'ok'; onHeight?: (height: number) => void }) {
  const theme = useTheme();
  const pair = statusTonePair(theme, tone);
  return <Text onLayout={onHeight ? (event) => onHeight(event.nativeEvent.layout.height) : undefined}
    style={[styles.pill, { color: pair.ink, backgroundColor: pair.surface, borderColor: pair.edge }]}>{label}</Text>;
}

function TimelineRow({ kind, tone, label, accessibilityLabel, last = false }: {
  kind: string; tone: 'info' | 'neutral' | 'ok'; label: string; accessibilityLabel: string; last?: boolean;
}) {
  const theme = useTheme();
  // The marker sits level with the kind word, which grows with the text size.
  const [pillHeight, setPillHeight] = useState(0);
  return <View style={styles.row} accessible accessibilityLabel={accessibilityLabel}>
    <View style={styles.rail}>
      <View style={[styles.marker, pillHeight > MARKER ? { marginTop: (pillHeight - MARKER) / 2 } : null,
        { borderColor: theme.primary, backgroundColor: tone === 'ok' ? theme.primary : theme.card }]} />
      {last ? null : <View style={[styles.line, { backgroundColor: theme.border }]} />}
    </View>
    <View style={styles.rowText}>
      <KindPill label={kind} tone={tone} onHeight={setPillHeight} />
      <Text style={[styles.label, { color: theme.foreground }]}>{label}</Text>
    </View>
  </View>;
}

function TimelineSteps({ steps }: { steps: GuideStep[] }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  return <>{steps.map((step, index) => step.type === 'action'
    ? <TimelineRow key={index} kind={t('decisionGuide.kind.action')} tone="neutral" label={step.label} accessibilityLabel={t('Action: {label}', { label: step.label })} />
    : <View key={index}>
      <TimelineRow kind={t('decisionGuide.kind.decision')} tone="info" label={step.label}
        accessibilityLabel={t('Decision with two paths, {first} or {second}: {label}', { label: step.label, first: step.branches[0].label, second: step.branches[1].label })} />
      {step.branches.map((branch, branchIndex) => <View key={branchIndex} style={[styles.branch, { borderColor: theme.border }]}>
        <Text style={[styles.branchLabel, { color: theme.primary }]} accessibilityRole="header">{t('If {answer}', { answer: branch.label })}</Text>
        <TimelineSteps steps={branch.steps} />
      </View>)}
      {/* Both paths come back together: what follows is for everyone. */}
      <Text style={[styles.rejoin, { color: theme.mutedForeground }]}>{t('After either path, go on to the next step.')}</Text>
    </View>)}</>;
}

export function DecisionGuideTimeline({ guide }: { guide: DecisionGuide }) {
  const { t } = useNativeUi();
  return <View style={styles.timeline}>
    <TimelineRow kind={t('decisionGuide.kind.start')} tone="ok" label={guide.start} accessibilityLabel={t('Start: {label}', { label: guide.start })} />
    <TimelineSteps steps={guide.steps} />
    <TimelineRow kind={t('decisionGuide.kind.finish')} tone="ok" label={guide.finish} accessibilityLabel={t('Finish for every path: {label}', { label: guide.finish })} last />
  </View>;
}

function GuidedWalk({ guide, walk, onWalk, onTimeline }: {
  guide: DecisionGuide; walk: GuideWalkthrough; onWalk: (next: GuideWalkthrough) => void; onTimeline: () => void;
}) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const headingRef = useRef<NativeText>(null);
  const position = walk.previous.length;
  useEffect(() => { moveFocus(headingRef); }, [position]);
  const node = walk.current;
  const back = walk.previous.length > 0
    ? <Button label={t('Back a step')} variant="secondary" onPress={() => onWalk(backGuideWalkthrough(walk))} /> : null;
  if (!node) {
    return <View style={styles.guided}>
      <Heading level={3} focusRef={headingRef}>{t('You reached the end of this guide.')}</Heading>
      <Body muted>{t('Nothing you chose here was sent or saved.')}</Body>
      <ButtonRow>
        <Button label={t('Walk through again')} onPress={() => onWalk(startGuideWalkthrough(guide))} />
        <Button label={t('See the Timeline')} variant="secondary" onPress={onTimeline} />
      </ButtonRow>
      {back}
    </View>;
  }
  const kind = node.type === 'decision' ? t('decisionGuide.kind.decision') : node.type === 'start' ? t('decisionGuide.kind.start') : node.type === 'finish' ? t('decisionGuide.kind.finish') : t('decisionGuide.kind.action');
  return <View style={styles.guided}>
    <Text style={[styles.stepCount, { color: theme.mutedForeground }]}>{t('Step {number} · {kind}', { number: position + 1, kind })}</Text>
    <View style={[styles.stepCard, { borderColor: node.type === 'decision' ? theme.primary : theme.border, backgroundColor: theme.card }]}>
      <Heading level={3} focusRef={headingRef}>{node.label}</Heading>
      {node.type === 'decision'
        ? <Body muted>{t('Choose a path to see what comes next. Your choice is not sent or saved.')}</Body>
        : node.type === 'start' ? <Body muted>{t('This is where the guide begins.')}</Body>
          : node.type === 'finish' ? <Body muted>{t('Every path comes back to this step.')}</Body> : null}
    </View>
    {node.type === 'decision'
      ? <View style={styles.choices} accessibilityLabel={t('Paths')}>
        {node.branches.map((branch, index) => <Button key={index} label={branch.label}
          accessibilityLabel={t('Take the path: {answer}', { answer: branch.label })}
          onPress={() => onWalk(advanceGuideWalkthrough(walk, index))} />)}
      </View>
      : <Button label={node.type === 'finish' ? t('Finish walkthrough') : t('Continue')} onPress={() => onWalk(advanceGuideWalkthrough(walk))} />}
    {back}
  </View>;
}

/** The guide itself, with the Timeline and Guided choice. Used in the sheet and in the steward's review. */
export function DecisionGuideView({ guide, initialMode = 'timeline' }: { guide: DecisionGuide; initialMode?: Mode }) {
  const { t } = useNativeUi();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [walk, setWalk] = useState<GuideWalkthrough>(() => startGuideWalkthrough(guide));
  const timelineRef = useRef<NativeText>(null);
  function choose(next: Mode) {
    if (next === mode) return;
    setMode(next);
    if (next === 'timeline') moveFocus(timelineRef);
  }
  return <View style={styles.view}>
    <View style={styles.modes} accessibilityRole="radiogroup" accessibilityLabel={t('How to read this guide')}>
      <Button fitWords keepPill label={t('Timeline')} selected={mode === 'timeline'} variant={mode === 'timeline' ? 'primary' : 'secondary'} onPress={() => choose('timeline')} />
      <Button fitWords keepPill label={t('Guided')} selected={mode === 'guided'} variant={mode === 'guided' ? 'primary' : 'secondary'} onPress={() => choose('guided')} />
    </View>
    {mode === 'timeline' ? <>
      <Heading level={3} focusRef={timelineRef}>{t('The whole flow, from start to finish')}</Heading>
      <Body muted>{t('Switch to Guided to take it one step at a time.')}</Body>
      <DecisionGuideTimeline guide={guide} />
    </> : <GuidedWalk guide={guide} walk={walk} onWalk={setWalk} onTimeline={() => choose('timeline')} />}
  </View>;
}

/** A button that opens the guide in the shared sheet; focus comes back to it on close. */
export function DecisionGuideButton({ guide, variant = 'secondary' }: { guide: DecisionGuide; variant?: 'primary' | 'secondary' }) {
  const { t } = useNativeUi();
  const [open, setOpen] = useState(false);
  const opener = useRef<NativeView>(null);
  return <>
    <Button label={t('Open decision guide')} accessibilityLabel={t('Open decision guide: {title}', { title: guide.title })}
      variant={variant} expanded={open} focusRef={opener} onPress={() => setOpen(true)} />
    <BottomSheet open={open} title={guide.title} onClose={() => setOpen(false)} returnFocusRef={opener}>
      <Body muted>{t('Reading this guide never answers or sends anything.')}</Body>
      {open ? <DecisionGuideView guide={guide} /> : null}
    </BottomSheet>
  </>;
}

/** What a notice or survey card shows for its guide. Every state leaves the card usable. */
export function DecisionGuideSlot({ read, children }: { read: DecisionGuideRead; children?: ReactNode }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  if (read.status === 'none') return null;
  if (read.status === 'loading') return <Body muted>{t('Checking for a decision guide…')}</Body>;
  if (read.status === 'failed') {
    return <View style={styles.slot}>
      <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t('The decision guide could not be loaded. Everything else here still works.')}</Body>
      {read.retry ? <Button label={t('Load the guide again')} variant="secondary" onPress={read.retry} /> : null}
    </View>;
  }
  if (read.status === 'unreadable') return <Body muted>{t('This decision guide cannot be shown. Everything else here still works.')}</Body>;
  return <View style={[styles.slot, styles.attached, { borderColor: theme.border, backgroundColor: theme.card }]}>
    <Text style={[styles.eyebrow, { color: theme.mutedForeground }]}>{t('DECISION GUIDE')}</Text>
    <Text style={[styles.label, { color: theme.foreground }]}>{read.guide.title}</Text>
    {children}
    <DecisionGuideButton guide={read.guide} />
  </View>;
}

const MARKER = 14;
const styles = StyleSheet.create({
  view: { gap: spacing.md },
  modes: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  timeline: { gap: 0 },
  row: { flexDirection: 'row', gap: spacing.sm, minHeight: minimumTouchTarget },
  rail: { width: MARKER + 6, alignItems: 'center' },
  marker: { width: MARKER, height: MARKER, marginTop: 6, borderRadius: MARKER / 2, borderWidth: 2 },
  line: { flex: 1, width: 2, marginTop: 2 },
  rowText: { flex: 1, minWidth: 0, alignItems: 'flex-start', gap: 2, paddingBottom: spacing.sm },
  label: { flexShrink: 1, fontSize: 16, lineHeight: 22, ...typeface.bodyMedium },
  pill: { fontSize: 13, paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radii.pill, borderWidth: STATUS_PILL_EDGE_WIDTH, overflow: 'hidden' },
  branch: { marginLeft: (MARKER + 6) / 2, paddingLeft: spacing.md, borderLeftWidth: 2, gap: spacing.xs, paddingBottom: spacing.sm },
  rejoin: { fontSize: 14, lineHeight: 20, marginLeft: MARKER + 6 + spacing.sm, paddingBottom: spacing.sm, ...typeface.body },
  branchLabel: { fontSize: 14, lineHeight: 20, ...typeface.controlStrong, paddingVertical: spacing.xs },
  guided: { gap: spacing.md },
  stepCount: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  stepCard: { borderWidth: 1, borderRadius: radii.cardRadius, padding: spacing.lg, gap: spacing.sm },
  choices: { gap: spacing.sm },
  slot: { gap: spacing.sm },
  attached: { borderWidth: 1, borderRadius: radii.cardRadius, padding: spacing.md },
  eyebrow: { fontSize: 11, lineHeight: 15, letterSpacing: 0.8, ...typeface.controlStrong },
});
