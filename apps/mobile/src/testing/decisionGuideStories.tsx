// Fictional decision guides for the shared part's tests.
import type { DecisionGuide } from '../../../../src/lib/decisionGuide.js';
import { DecisionGuideSlot, DecisionGuideView, type DecisionGuideRead } from '../components/DecisionGuideView';

const meetingTime: DecisionGuide = {
  version: 1,
  title: 'Choosing the next meeting time',
  start: 'Read the two meeting times',
  finish: 'Answer the meeting poll when you are ready',
  steps: [
    { type: 'decision', label: 'Can you come on Thursday evening?', branches: [
      { label: 'Yes', steps: [{ type: 'action', label: 'Note Thursday as your first choice' }] },
      { label: 'No', steps: [
        { type: 'decision', label: 'Can you come on Saturday morning?', branches: [
          { label: 'Yes', steps: [{ type: 'action', label: 'Note Saturday as your first choice' }] },
          { label: 'No', steps: [{ type: 'action', label: 'Tell your committee what time would work' }] },
        ] },
      ] },
    ] },
  ],
};

type ViewStory = { args: { guide: DecisionGuide; initialMode: 'timeline' | 'guided' }; render: typeof renderView };
type SlotStory = { args: { read: DecisionGuideRead }; render: typeof renderSlot };

export function renderView({ guide, initialMode }: ViewStory['args']) {
  return <DecisionGuideView guide={guide} initialMode={initialMode} />;
}
export function renderSlot({ read }: SlotStory['args']) {
  return <DecisionGuideSlot read={read} />;
}



export const Timeline: ViewStory = { args: { guide: meetingTime, initialMode: 'timeline' }, render: renderView };
export const Guided: ViewStory = { args: { guide: meetingTime, initialMode: 'guided' }, render: renderView };
export const OnACard: SlotStory = { args: { read: { status: 'ready', guide: meetingTime } }, render: renderSlot };
export const CouldNotLoad: SlotStory = { args: { read: { status: 'failed', retry: () => undefined } }, render: renderSlot };
export const CannotBeShown: SlotStory = { args: { read: { status: 'unreadable' } }, render: renderSlot };
