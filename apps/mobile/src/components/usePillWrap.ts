import { useState } from 'react';
import type { NativeSyntheticEvent, TextLayoutEventData } from 'react-native';

import { radii, spacing } from '../theme/tokens';

// UX-UNIONGROUND-PHONE-SECTION-TABS-BREAK-WORDS-20261223 (#15602): words that
// wrap inside a filter pill stay inside its outline. The pill then takes the
// shared capped corner and the space that corner needs, as the shared Button
// does (#14315); on one line it keeps its own look.
const WRAPPED = { borderRadius: radii.wrappedPill, paddingHorizontal: spacing.lg, paddingVertical: spacing.md };

export function usePillWrap() {
  const [wrapped, setWrapped] = useState(false);
  return {
    pill: wrapped ? WRAPPED : null,
    onTextLayout: (event: NativeSyntheticEvent<TextLayoutEventData>) => setWrapped(event.nativeEvent.lines.length > 1),
  };
}
