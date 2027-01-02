import { StyleSheet } from 'react-native';

import { minimumTouchTarget, radii, spacing } from '../../theme/tokens';

import { typeface } from '../../theme/typeface';
export const mi1Styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  // A field and its button, lifted together above the keyboard (record 11071).
  stack: { gap: spacing.sm },
  // A numbered step after the previous step's button (PayToolsScreen publisher):
  // 8 + 16 = 24 pt, more than the 16 pt between field groups.
  stepStart: { marginTop: spacing.lg },
  chip: {
    minHeight: minimumTouchTarget,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    justifyContent: 'center',
  },
  chipText: { fontSize: 14, lineHeight: 18, ...typeface.controlStrong },
  // #12809 (ios-member-315, ios-steward-459): with the stack's even gap a label
  // floated midway between the field above and its own; the extra space above
  // it groups each label with the field it names.
  fieldLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong, marginTop: spacing.sm },
  input: {
    minHeight: minimumTouchTarget,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 16,
    lineHeight: 22,
  },
  multiline: { minHeight: 120, textAlignVertical: 'top' },
  noticeAction: { minHeight: minimumTouchTarget, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  // A row's title takes the room left beside its status chip and wraps there;
  // the chip keeps its full width, so a long title never pushes it off the
  // card (record 12780, finding ios-member-152).
  rowTitle: { flex: 1, minWidth: 0 },
  rowChip: { flexShrink: 0 },
  goalTrack: { height: 8, marginTop: 6, borderRadius: radii.pill, overflow: 'hidden' },
  goalFill: { height: '100%', borderRadius: radii.pill },
});
