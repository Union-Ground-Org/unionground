import { useEffect, useEffectEvent, useRef, type ReactNode, type RefObject } from 'react';
import { Dimensions, Keyboard, StyleSheet, View } from 'react-native';
import type { UnansweredMessagesState } from '../lib/unansweredMessages';
import { spacing } from '../theme/tokens';
import { useRevealAboveKeyboard } from './keyboardRevealContext';
import { UnansweredMessages } from './UnansweredMessages';
import { OUTCOME_LAYOUT_MS } from './useOutcomeInView';

type Measured = Pick<View, 'measureInWindow'>;

// A send can close the keyboard, and the warning can come before it is gone.
const KEYBOARD_CLOSES_MS = 1_000;
// The page can still be on its way to the warning when Retry and Discard come.
const ON_ITS_WAY_MS = 500;

// iPhone 16e, largest text, January 1, 2027: the warning about a message without
// an answer is as tall as the phone. In the private conversation it stood in the
// bar of the message field and pushed Retry, Discard, the field and Send off the
// screen for good; in a channel it stood between the field and its buttons. So it
// stands in the scrolling part, above the field, in every chat, and a new one
// brings its buttons and the field onto the screen together. Who scrolled up to
// older messages meanwhile is left there.
export function SendWarning<D>({ lost, shown, busy, off = false, docked = false, linked = false, field, typing, toEnd, children }: {
  lost: UnansweredMessagesState<D>;
  /** What the page says about the message in its field; null without a warning. Only
   *  the sentence: its buttons come and go as the person types, and that moves nothing. */
  shown: string | null;
  /** The send still goes on, as in a task chat that reads its messages again first: Retry
   *  and Discard come when it has ended, and then the page looks once more. */
  busy: boolean;
  /** The page has no message field for this person right now. */
  off?: boolean;
  /** The sentence stands on the keyboard for now. Back on the page it is not a new one. */
  docked?: boolean;
  /** The page was opened on one message: the person came to read that one. */
  linked?: boolean;
  /** The message field with Send, on a page that scrolls as a whole. */
  field?: RefObject<Measured | null>;
  /** Whether that field has focus, where the page does not lift it by itself. */
  typing?: RefObject<boolean>;
  /** A page with a scroll area of its own moves it, told where the warning begins, and
   *  whether it is to show wherever the page stands. */
  toEnd?: (top: number, always: boolean) => void;
  children?: ReactNode;
}) {
  // What was seen, never drawn or said: a sentence counts again once its send has ended.
  // Not where the field stands fixed: nothing pushes it off the screen there.
  const sentence = shown !== null && busy && !toEnd ? `${shown} …` : shown;
  const { bringIntoView, reveal } = useRevealAboveKeyboard();
  const block = useRef<View>(null);
  const seen = useRef<readonly string[] | null>(null);
  const pending = useRef<{ drawn: boolean; first?: boolean } | null>(null);
  const onItsWayUntil = useRef(0);
  const now = off ? [] : [...lost.rows.map((row) => `${row.id}:${row.state}`), ...(sentence === null || docked ? [] : [sentence])];
  const show = useEffectEvent((waiting: { drawn: boolean; first?: boolean }) => {
    const warning = block.current;
    if (!warning) return;
    const opening = lost.opening.current;
    lost.opening.current = false;
    // What became of a message just sent shows in every case: below the screen it would
    // leave the person believing that it went. So it does again when the page is drawn anew.
    const own = shown !== null && lost.own.current !== 'none';
    if (own && lost.own.current === 'pressed') { waiting.first = true; lost.own.current = 'shown'; onItsWayUntil.current = Date.now() + ON_ITS_WAY_MS; }
    const anew = opening || waiting.drawn;
    if (linked && anew && !own) return;
    const always = anew || waiting.first === true;
    warning.measureInWindow((x, top, width, height) => {
      if (toEnd) { toEnd(top, always); return; }
      const keyboard = Keyboard.isVisible() ? Keyboard.metrics()?.screenY : undefined;
      if (!always && Date.now() >= onItsWayUntil.current && top > (keyboard ?? Dimensions.get('window').height)) return;
      if (keyboard !== undefined) {
        if (typing?.current && field?.current) reveal(field.current);
        return;
      }
      bringIntoView({
        // Reply was pressed just now: the page is on its way to the field (ReplyingToStrip).
        yields: true,
        // Both do not fit at the largest text: the field and the buttons above it do.
        atEnd: () => true,
        measureInWindow: (tell) => {
          if (!field?.current) { tell(x, top, width, height); return; }
          field.current.measureInWindow((_x, fieldTop, _width, fieldHeight) => {
            // A channel's field grows with its words. Of one that leaves no room for the
            // buttons the first half screen comes into view below them, not its end.
            tell(x, top, width, fieldTop + Math.min(fieldHeight, Dimensions.get('window').height / 2) - top);
          });
        },
      });
    });
  });
  // Read on the keyboard: it is no news any more when the sentence is back on the page.
  const readOnKeyboard = useEffectEvent(() => { if (lost.own.current === 'pressed') lost.own.current = 'shown'; });
  const list = now.join('\n');
  const onKeyboard = docked ? sentence : null;
  // Where the field stands fixed, a message that is named because its words were changed
  // is the one this sentence was about: the person typed, nothing new was said.
  const said = toEnd ? shown : null;
  useEffect(() => {
    if (onKeyboard !== null) readOnKeyboard();
    const before = seen.current;
    const entries = list ? list.split('\n') : [];
    seen.current = onKeyboard !== null && before?.includes(onKeyboard) ? [...entries, onKeyboard] : entries;
    // A listed message whose answer runs out says something new beside the sentence too.
    const isNew = (entry: string) => !before?.includes(entry)
      && !(said !== null && before?.includes(said) && !before.some((other) => other.startsWith(entry.slice(0, entry.lastIndexOf(':') + 1))));
    // Not for one that ended: the page stays where the person pressed.
    // `before` is null when the page was drawn just now, also after the app came back to it.
    if (entries.some((entry) => isNew(entry))) pending.current = { drawn: before === null || pending.current?.drawn === true, first: pending.current?.first };
    // One that ends before the page moved does not keep the others off the screen.
    if (!entries.length) pending.current = null;
    const waiting = pending.current;
    if (!waiting) return undefined;
    const look = () => { if (!closing) pending.current = null; show(waiting); };
    let timer = setTimeout(look, OUTCOME_LAYOUT_MS);
    const closing = Keyboard.isVisible() ? Keyboard.addListener('keyboardDidHide', () => {
      closing?.remove();
      clearTimeout(timer);
      timer = setTimeout(() => { pending.current = null; show(waiting); }, OUTCOME_LAYOUT_MS);
    }) : null;
    // One that stays open longer was not closed by the send.
    const open = setTimeout(() => { closing?.remove(); pending.current = null; }, KEYBOARD_CLOSES_MS);
    return () => { clearTimeout(timer); clearTimeout(open); closing?.remove(); };
  }, [list, onKeyboard, said]);
  return now.length ? <View ref={block} collapsable={false} style={styles.stack}>
    <UnansweredMessages lost={lost} />
    {children}
  </View> : null;
}

const styles = StyleSheet.create({ stack: { gap: spacing.sm } });
