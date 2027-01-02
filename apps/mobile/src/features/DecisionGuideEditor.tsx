// REQ-UNIONGROUND-DECISION-GUIDE-PHONE-SCREENS-20261218 (#14696): the
// steward builds a notice's decision guide in the shared sheet. Every edit is
// handed straight to the composer's draft, so a closed sheet, a failed send or
// a remount keeps the guide with the notice. The model is the website's
// (src/lib/decisionGuide.js): a name, a start, steps that are actions or
// two-path decisions, and one finish every path returns to.
import { useEffect, useRef, useState, type RefObject } from 'react';
import { AccessibilityInfo, findNodeHandle, StyleSheet, View, type Text as NativeText, type View as NativeView } from 'react-native';

import {
  DECISION_GUIDE_LIMITS,
  guideStepsAt,
  guideWithStepsAt,
  newGuideDecision,
  type DecisionGuide,
  type GuidePath,
  type GuideStep,
} from '../../../../src/lib/decisionGuide.js';
import { BottomSheet } from '../components/BottomSheet';
import { SheetAnswer } from '../components/SheetAnswer';
import { Text, TextInput } from '../components/Text';
import { Body, Button, ButtonRow, Heading } from '../components/ui';
import { canNestDecision, countGuideNodes, guideInputText } from '../lib/decisionGuideChecks';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

type Props = {
  open: boolean;
  guide: DecisionGuide;
  onChange: (guide: DecisionGuide) => void;
  onRemove: () => void;
  onClose: () => void;
  returnFocusRef: RefObject<NativeView | null>;
  /** Where the editor starts, so a named problem opens at its own path. */
  startPath?: GuidePath;
};

function Field({ label, value, onChange, hint }: { label: string; value: string; onChange: (value: string) => void; hint?: string }) {
  const theme = useTheme();
  return <View style={styles.field}>
    <Body>{label}</Body>
    <TextInput
      accessibilityLabel={label}
      accessibilityHint={hint}
      value={value}
      maxLength={DECISION_GUIDE_LIMITS.label}
      onChangeText={(text) => onChange(guideInputText(text))}
      keyboardAppearance={theme.appearance}
      style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]}
    />
  </View>;
}

export function DecisionGuideEditorSheet({ open, guide, onChange, onRemove, onClose, returnFocusRef, startPath = [] }: Props) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const [path, setPath] = useState<GuidePath>(startPath);
  const [removed, setRemoved] = useState<{ path: GuidePath; index: number; step: GuideStep } | null>(null);
  useAlertAnnouncement(removed ? t('Step removed.') : null, removed);
  // A path that no longer exists (its decision was removed) falls back to the top.
  let here: GuidePath = path;
  try { guideStepsAt(guide, here); } catch { here = []; }
  const steps = guideStepsAt(guide, here);
  const total = countGuideNodes(guide.steps);
  const full = total >= DECISION_GUIDE_LIMITS.nodes;
  const last = here[here.length - 1];
  const parent = last ? guideStepsAt(guide, here.slice(0, -1))[last[0]] ?? null : null;
  const branchName = last && parent?.type === 'decision' ? parent.branches[last[1]].label : '';
  const lineHint = t('Up to {count} characters.', { count: DECISION_GUIDE_LIMITS.label });
  // Opening a path or going back a level unmounts the pressed button; the
  // screen reader's focus moves to the new level's heading instead of being
  // lost (strict round, #15393). Not on first open: the sheet places it.
  const levelHeading = useRef<NativeText>(null);
  const levelKey = here.map((part) => part.join('.')).join('/');
  const shownLevel = useRef(levelKey);
  useEffect(() => {
    if (shownLevel.current === levelKey) return;
    shownLevel.current = levelKey;
    requestAnimationFrame(() => {
      const node = levelHeading.current ? findNodeHandle(levelHeading.current) : null;
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
    });
  }, [levelKey]);

  function setSteps(next: GuideStep[]) {
    setRemoved(null);
    onChange(guideWithStepsAt(guide, here, next));
  }
  function edit(index: number, step: GuideStep) {
    setSteps(steps.map((item, at) => at === index ? step : item));
  }
  function add(kind: 'action' | 'decision') {
    if (full) return;
    setSteps([...steps, kind === 'action' ? { type: 'action', label: '' } : newGuideDecision(t('Yes'), t('No answer choice'))]);
  }
  function remove(index: number) {
    const step = steps[index];
    if (!step) return;
    onChange(guideWithStepsAt(guide, here, steps.filter((_, at) => at !== index)));
    setRemoved({ path: here, index, step });
  }
  function undo() {
    if (!removed) return;
    const list = guideStepsAt(guide, removed.path);
    onChange(guideWithStepsAt(guide, removed.path, [...list.slice(0, removed.index), removed.step, ...list.slice(removed.index)]));
    setPath(removed.path);
    setRemoved(null);
  }
  function moveUp(index: number) {
    if (index === 0) return;
    const above = steps[index - 1];
    const step = steps[index];
    if (!above || !step) return;
    setSteps(steps.map((item, at) => at === index - 1 ? step : at === index ? above : item));
  }

  // #16457: the answer stands where the removed step stood, so the reader stays there.
  const removedAnswer = removed ? <SheetAnswer key="removed" answer={removed} style={styles.undo}>
    <Body accessibilityRole="alert">{t('Step removed.')}</Body>
    <Button label={t('Undo')} variant="secondary" onPress={undo} />
  </SheetAnswer> : null;

  return <BottomSheet open={open} title={t('Decision guide')} onClose={onClose} returnFocusRef={returnFocusRef}
    footer={<Button label={t('Done')} onPress={onClose} />}>
    <Body muted>{t('Workers can read this guide as a Timeline or walk it one step at a time. It never asks them for an answer.')}</Body>
    {here.length === 0 ? <>
      <Field label={t('Guide name')} value={guide.title} hint={lineHint} onChange={(title) => onChange({ ...guide, title })} />
      <Field label={t('How it starts')} value={guide.start} hint={lineHint} onChange={(start) => onChange({ ...guide, start })} />
      <Field label={t('How every path finishes')} value={guide.finish} hint={lineHint} onChange={(finish) => onChange({ ...guide, finish })} />
      <Heading level={3} focusRef={levelHeading}>{t('Steps')}</Heading>
    </> : <>
      <Button label={t('Back to the previous level')} variant="secondary" onPress={() => { setRemoved(null); setPath(here.slice(0, -1)); }} />
      <Heading level={3} focusRef={levelHeading}>{t('Path “{path}” of “{label}”', { path: branchName, label: parent?.label ?? '' })}</Heading>
    </>}
    <Body muted>{t('{count} of {max} steps used.', { count: total, max: DECISION_GUIDE_LIMITS.nodes })}</Body>
    {steps.length === 0 ? <Body muted>{here.length ? t('This path has no steps yet. Add one.') : t('No steps yet. Add an action or a decision.')}</Body> : null}
    {steps.flatMap((step, index) => {
      const number = index + 1;
      const kind = step.type === 'decision' ? t('Decision {number}', { number }) : t('Action {number}', { number });
      const drawn = <View key={index} style={[styles.step, { borderColor: step.type === 'decision' ? theme.primary : theme.border }]}>
        <Text style={[styles.kind, { color: theme.mutedForeground }]}>{kind}</Text>
        <Field label={step.type === 'decision' ? t('Question for decision {number}', { number }) : t('What happens at step {number}', { number })}
          value={step.label} hint={lineHint} onChange={(label) => edit(index, { ...step, label })} />
        {step.type === 'decision' ? <>
          {step.branches.map((branch, branchIndex) => <Field key={branchIndex}
            label={branchIndex === 0 ? t('First path name') : t('Second path name')} value={branch.label} hint={lineHint}
            onChange={(label) => edit(index, { ...step, branches: branchIndex === 0
              ? [{ ...step.branches[0], label }, step.branches[1]] : [step.branches[0], { ...step.branches[1], label }] })} />)}
          {step.branches.map((branch, branchIndex) => <Button key={`open-${branchIndex}`} variant="secondary"
            label={t(branch.steps.length === 1 ? 'Open path “{path}” · 1 step' : 'Open path “{path}” · {count} steps', { path: branch.label || (branchIndex === 0 ? t('First path') : t('Second path')), count: branch.steps.length })}
            onPress={() => { setRemoved(null); setPath([...here, [index, branchIndex === 0 ? 0 : 1]]); }} />)}
        </> : null}
        <ButtonRow>
          {index > 0 ? <Button label={t('Move up')} accessibilityLabel={t('Move {kind} up', { kind })} variant="quiet" onPress={() => moveUp(index)} /> : null}
          <Button label={t('Remove')} accessibilityLabel={t('Remove {kind}', { kind })} variant="destructive" onPress={() => remove(index)} />
        </ButtonRow>
      </View>;
      return removed?.index === index ? [removedAnswer, drawn] : [drawn];
    })}
    {removed && removed.index >= steps.length ? removedAnswer : null}
    <ButtonRow>
      <Button label={t('Add an action')} variant="secondary" disabled={full}
        disabledReason={t('A guide can have up to {max} steps. Remove some to send it.', { max: DECISION_GUIDE_LIMITS.nodes })} onPress={() => add('action')} />
      <Button label={t('Add a decision')} variant="secondary" disabled={full || !canNestDecision(here)}
        disabledReason={full ? t('A guide can have up to {max} steps. Remove some to send it.', { max: DECISION_GUIDE_LIMITS.nodes })
          : t('Decisions can go {max} levels deep. Add an action here instead.', { max: DECISION_GUIDE_LIMITS.depth })} onPress={() => add('decision')} />
    </ButtonRow>
    {here.length === 0 ? <Button label={t('Remove the guide from this notice')} variant="destructive" onPress={onRemove} /> : null}
  </BottomSheet>;
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, lineHeight: 22 },
  step: { borderWidth: 1, borderRadius: radii.cardRadius, padding: spacing.md, gap: spacing.sm },
  kind: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  undo: { gap: spacing.xs },
});
