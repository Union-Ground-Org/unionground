import { StyleSheet, View } from 'react-native';
import { Text } from './Text';

import { STATUS_PILL_EDGE_WIDTH, statusToneFor, statusTonePair, type StatusState, type StatusTone } from '../theme/statusRamp';
import { radii, spacing } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';

import { typeface } from '../theme/typeface';
// The work-record status pill: a 22-24px capsule (full-capsule radius) in
// sentence case. Record 12808 and standards 2.8 ("Status is a word on its soft
// colour (ok, due, danger, info). Red means late or wrong and nothing else.
// Never colour alone"): the word sits on its tone's soft surface in that
// tone's ink. The old khaki body with a 6px dot made Confirmed, Cancelled,
// Completed and No-show look alike on both phones, so the dot is gone and the
// body carries the tone; the word is still the primary cue.
export const STATUS_PILL_HEIGHT = 24;

/**
 * Sentence case, not title case. The pill inherited `textTransform:
 * 'capitalize'`, which renders "in progress" as "In Progress"; the brief asks
 * for sentence case, so only the first character is raised and the rest of the
 * label is left exactly as the record supplied it.
 */
export function sentenceCase(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return trimmed;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export function StatusPill({ label, state, tone }: {
  label: string;
  /** Omit to derive the state from the label (free-text record statuses). */
  state?: StatusState;
  /** A caller that knows the meaning (late, ended) names the tone directly. */
  tone?: StatusTone;
}) {
  const theme = useTheme();
  const { surface, ink, edge } = statusTonePair(theme, tone ?? statusToneFor(label, state));
  return (
    <View style={[styles.pill, { backgroundColor: surface, borderColor: edge }]}>
      <Text style={[styles.pillText, { color: ink }]}>{sentenceCase(label)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    minHeight: STATUS_PILL_HEIGHT,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    borderWidth: STATUS_PILL_EDGE_WIDTH,
    paddingHorizontal: spacing.sm - STATUS_PILL_EDGE_WIDTH,
    // The 1pt edge (grey's light line) sits inside the pill's size.
    paddingVertical: 4 - STATUS_PILL_EDGE_WIDTH,
  },
  pillText: { fontSize: 12, lineHeight: 16, ...typeface.controlStrong },
});
