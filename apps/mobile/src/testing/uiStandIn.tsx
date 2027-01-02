// TEST-UG-PHONE-TESTS-EXECUTE-SCREENS-ON-ONE-SHARED-STAND-IN-20261111 (#8319):
// the app's components/ui primitives, drawn with the shared React Native
// stand-in so a screen test keeps its platform rules without loading the
// real chrome (animation values, blur, safe areas). Use it with
//   vi.mock('../components/ui', () => import('../testing/uiStandIn'));
import { createElement as h, Fragment, useEffect, useState, type ReactNode, type Ref } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from './reactNativeStandIn';

type Children = { children?: ReactNode };

// What the shared notices would say aloud, for a test that checks it: the drawn
// words, or the sentence a screen gives instead (`spoken`).
export const aloud: string[] = [];
export const useOutcomeAnnouncement = (message: string | null, outcome?: string) => {
  useEffect(() => { if (message) aloud.push(message); }, [message, outcome]);
};
export const Screen = ({ children }: Children) => h(View, null, children);
export const Card = ({ children, testID }: Children & { testID?: string }) => h(View, { testID }, children);
// As the shared PressableCard (#12805): a whole card that opens something, a Pressable with the card's content.
export const PressableCard = ({ children, ...props }: Children & Record<string, unknown>) =>
  h(Pressable, { ...props, style: undefined } as never, children);
// As the shared ButtonRow (#12851): a row that may carry a group role and its name.
export const ButtonRow = ({ children, accessibilityRole, accessibilityLabel }: Children & { accessibilityRole?: string; accessibilityLabel?: string }) =>
  h(View, { accessibilityRole, accessibilityLabel } as never, children);
// The shared inset list and its rows (Group, GroupRow), drawn as plain views.
export const Group = ({ children }: Children) => h(View, null, children);
export const GroupRow = ({ children }: Children & { last?: boolean; highlight?: boolean }) => h(View, null, children);
export const InnerTile = ({ children, testID }: Children & { testID?: string }) => h(View, { testID }, children);
export const Heading = ({ children, testID }: Children & { level?: number; testID?: string }) => h(Text, { accessibilityRole: 'header', testID }, children);
export const Body = ({ children, testID }: Children & { muted?: boolean; testID?: string }) => h(Text, testID ? { testID } : null, children);
// As the shared Avatar: the initials are its accessible name (#14450 puts it behind every profile photo).
export const Avatar = ({ initials }: { initials: string; size?: number; square?: boolean; glowUserId?: string | null; glowSelf?: boolean }) =>
  h(View, { accessible: true, accessibilityLabel: initials }, h(Text, null, initials));
// As the shared StepMark and StepRow (#12816): the mark is hidden from screen
// readers; the row speaks the step with its done state.
export const StepMark = (_props: { done: boolean; number?: number }) => null;
export const StepRow = ({ done, text, doneLabel }: { done: boolean; number: number; text: string; doneLabel: string }) =>
  h(View, { accessible: true, accessibilityLabel: done ? `${doneLabel}: ${text}` : text }, h(Text, null, text));
export const StatValue = ({ children }: Children) => h(Text, null, children);
export const StatusPill = ({ label, children }: Children & { label?: string }) => h(Text, null, label ?? children);
export const Notice = ({ title, body, children, accessibilityRole, announce = true, spoken }: Children & { title?: string; body?: string; accessibilityRole?: string; announce?: boolean; spoken?: string }) => {
  useOutcomeAnnouncement(announce ? spoken ?? (typeof children === 'string' ? children : null) : null);
  return h(View, { accessibilityRole }, title ? h(Text, null, title) : null, body ? h(Text, null, body) : null, children);
};
// As the shared StateMessage: its loading form (#12797) draws the spinner and
// body-size words, not a heading; the plain form keeps its heading.
export const StateMessage = ({ title, body, loading, spoken }: { title: string; body?: string; loading?: boolean; spoken?: string }) => {
  useOutcomeAnnouncement(spoken ?? `${title}. ${body ?? ''}`);
  return loading
  ? h(View, { testID: 'loading-state' }, h(ActivityIndicator, null), h(Text, null, title), body ? h(Text, null, body) : null)
  : h(View, null, h(Text, { accessibilityRole: 'header' }, title), body ? h(Text, null, body) : null);
};
// As the shared Button (#9458): a disabled, idle button given a reason stays
// pressable with the reason as its hint, and a press shows the reason under it
// instead of acting (the real one also announces it; buttonDisabledReason.test.ts).
export function Button({ label, onPress, disabled, disabledReason, disabledReasonInline = true, busy, accessibilityLabel, accessibilityHint, expanded }: {
  label: string; onPress?: () => void; disabled?: boolean; disabledReason?: string; disabledReasonInline?: boolean | 'always'; busy?: boolean; accessibilityLabel?: string; accessibilityHint?: string; variant?: string; expanded?: boolean;
}) {
  const reason = disabled && !busy ? disabledReason ?? '' : '';
  const [explained, setExplained] = useState(false);
  if (explained && !reason) setExplained(false);
  // #9460: the real one keeps a held button announced as dimmed while the press
  // still reaches the reason (accessibilityState without `disabled`); the
  // Pressable stand-in refuses any dimmed press, so this case is drawn as the
  // Pressable stand-in draws a button.
  const control = reason
    ? h('div', { role: 'button', 'aria-label': accessibilityLabel ?? label, 'aria-description': reason, 'aria-disabled': true,
      onClick: (event: { stopPropagation: () => void }) => { event.stopPropagation(); setExplained(true); } },
    h('div', { 'aria-hidden': 'true' }, h(Text, null, label)))
    : h(Pressable, { accessibilityRole: 'button', accessibilityLabel: accessibilityLabel ?? label, accessibilityHint,
      accessibilityState: { busy, ...(expanded === undefined ? {} : { expanded }) }, disabled: disabled || busy, onPress }, h(Text, null, label));
  // As the real one: with disabledReasonInline false the reason is announced
  // (its hint), not drawn again under the button; 'always' draws it before a press.
  return reason && (disabledReasonInline === 'always' || (explained && disabledReasonInline)) ? h(Fragment, null, control, h(Text, null, reason)) : control;
}
export const SearchField = ({ value, onChangeText, placeholder, accessibilityLabel, onSubmit, inputRef }: {
  value: string; onChangeText: (value: string) => void; placeholder?: string; accessibilityLabel?: string; onSubmit?: () => void;
  inputRef?: Ref<HTMLElement>;
}) => h(TextInput, { fieldRef: inputRef, value, onChangeText, placeholder, accessibilityLabel: accessibilityLabel ?? placeholder, onSubmitEditing: onSubmit });
