import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { StatusPill } from './StatusPill';
import { WORK_ROW_LARGE_TEXT, WorkRowContent, WorkRowKindMark, WorkRowList, workRowEdge, workRowStyles } from './WorkRow';
import { useTextScale } from '../lib/textScale';
import { useTheme } from '../theme/ThemeProvider';
import type { StatusTone } from '../theme/statusRamp';

// Record #12812: Search results are
// one list in one card with a line between rows, each row drawn as My work's
// row through the shared work row (WorkRow.tsx, tooling ledger 1494): a 24 pt
// kind mark in a 48 pt lead, the title on one line (at large text sizes both
// lines wrap and the stage goes below), one grey line,
// then a case's stage pill and an arrow when the row opens something. The
// screen reader hears the row's own spoken name from its Pressable or View;
// nothing in here is read on its own.

/** The one card that holds every result row. */
export function SearchResultList({ children }: { children: ReactNode }) {
  return <WorkRowList testID="search-result-list">{children}</WorkRowList>;
}

/** The line above every row but the first. */
export const searchRowEdge = workRowEdge;

export function SearchResultRow({ mark, title, meta, stage, opens }: {
  mark: string;
  title: string;
  meta: string;
  stage?: { step: string; tone: StatusTone } | null;
  /** The row opens its result: it ends in an arrow. */
  opens: boolean;
}) {
  const theme = useTheme();
  const large = useTextScale() >= WORK_ROW_LARGE_TEXT;
  return (
    <View style={workRowStyles.row} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <WorkRowKindMark mark={mark} />
      <View style={workRowStyles.rowBody}>
        <WorkRowContent
          title={title}
          meta={meta}
          titleLines={large ? undefined : 1}
          end={(
            <>
              {stage ? <StatusPill label={stage.step} tone={stage.tone} /> : null}
              {opens ? <Ionicons testID="search-row-chevron" name="chevron-forward" size={18} color={theme.mutedForeground} /> : null}
            </>
          )}
        />
      </View>
    </View>
  );
}
