// Fictional work rows for the shared part's tests.
import { Ionicons } from '@expo/vector-icons';
import { View } from 'react-native';

import { StatusPill } from '../components/StatusPill';
import { Text } from '../components/Text';
import { WorkRowContent, WorkRowKindMark, WorkRowList, workRowEdge, workRowStyles } from '../components/WorkRow';
import { useTheme } from '../theme/ThemeProvider';
import type { StatusTone } from '../theme/statusRamp';

export type WorkRowStory = {
  mark: string;
  title: string;
  meta?: string | null;
  done?: boolean;
  /** The title and grey line wrap, as My work draws them at large text sizes; otherwise each keeps to one line. */
  wraps?: boolean;
  due?: string | null;
  stage?: { step: string; tone: StatusTone } | null;
  /** A longer line about the row's date, below the grey line. */
  note?: string | null;
  /** The row opens something: it ends in an arrow. */
  opens?: boolean;
};

function StoryRow({ row, first }: { row: WorkRowStory; first: boolean }) {
  const theme = useTheme();
  return (
    <View style={[workRowStyles.row, workRowEdge(first, theme.border)]}>
      <WorkRowKindMark mark={row.mark} />
      <View style={workRowStyles.rowBody}>
        <WorkRowContent
          title={row.title}
          meta={row.meta}
          note={row.note ? { text: row.note, color: theme.statusDue } : null}
          done={row.done}
          titleLines={row.wraps ? undefined : 1}
          end={(
            <>
              {row.stage ? <StatusPill label={row.stage.step} tone={row.stage.tone} /> : null}
              {row.due ? <Text style={{ color: theme.mutedForeground }}>{row.due}</Text> : null}
              {row.opens ? <Ionicons name="chevron-forward" size={18} color={theme.mutedForeground} /> : null}
            </>
          )}
        />
      </View>
    </View>
  );
}

type Args = { rows: readonly WorkRowStory[] };
type Story = { args: Args; render: typeof WorkRowsExample };

/** Draws a story's rows in the one card, as both screens do. */
export function WorkRowsExample({ rows }: { rows: readonly WorkRowStory[] }) {
  return <WorkRowList>{rows.map((row, index) => <StoryRow key={`${row.mark}-${row.title}`} row={row} first={index === 0} />)}</WorkRowList>;
}


const task: WorkRowStory = { mark: 'T', title: 'Bring the sign-in sheet to the break room', meta: 'Task · Tamarack campaign', due: 'Today' };
const kase: WorkRowStory = { mark: 'C', title: 'Overtime denied on the night shift', meta: 'UG-2026-92042 · Overtime', stage: { step: 'In review', tone: 'info' }, opens: true };


export const Task: Story = { args: { rows: [task] }, render: WorkRowsExample };
export const CaseWithStage: Story = { args: { rows: [kase] }, render: WorkRowsExample };
export const Done: Story = { args: { rows: [{ ...task, done: true, due: null }] }, render: WorkRowsExample };
export const NoGreyLine: Story = { args: { rows: [{ mark: 'E', title: 'Campaign meeting', opens: true }] }, render: WorkRowsExample };
export const LargeTextWraps: Story = {
  args: { rows: [{ ...kase, title: 'Overtime denied on the night shift after the schedule changed without notice', wraps: true }] },
  render: WorkRowsExample,
};
export const OneList: Story = { args: { rows: [task, kase, { mark: 'V', title: 'Next campaign step', meta: 'Vote · closes Friday' }] }, render: WorkRowsExample };
