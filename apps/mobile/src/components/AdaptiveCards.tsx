import { Children, isValidElement, type ComponentProps, type PropsWithChildren, type ReactElement, useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { usePageHalves } from '../lib/sideTabTools';
import { Half, useHalfColumns } from './HalfColumns';
import { spacing } from '../theme/tokens';

// Measure the actual column, after navigation, safe areas and page padding.
// Keep child keys stable on resize so charts do not replay their arrival.
//
// A card component can render nothing (an update slot with no update, a
// deadline card with nothing due, a dismissed guide). React cannot tell that
// from here, so each cell reports its own height: a cell that measures 0 is
// taken out of the flow (absolute, so it adds no gap and no half-width hole)
// and out of the pairing, and comes back as soon as its card draws something.
// `reach` (PairedCards on a readable page) widens the row past the page's
// readable column by that much on each side, only while two or more cards
// show; a card alone on its row keeps the readable column.
// While a fold or hinge divides the page (record 15492) the first card of a
// pair fills the first half and the second the other, whatever their widths;
// the page's own column, and so a card alone on its row, is the first half.
// `beside` cards stand in the page's two columns there instead, from the top of
// the second half, next to what leads the first (Pulse's controls).
export function AdaptiveCards({ children, reach = 0, beside = false, pairOnly }: PropsWithChildren<{ reach?: number; beside?: boolean; pairOnly?: ReactElement['type'] }>) {
  const [width, setWidth] = useState(0);
  const [empty, setEmpty] = useState<Readonly<Record<string, boolean>>>({});
  const { fontScale } = useWindowDimensions();
  const halves = usePageHalves();
  const columns = useHalfColumns() && beside;
  const cards = Children.toArray(children);
  if (!cards.length) return null;
  const cell = Math.floor((width - spacing.lg) / 2);
  const sides = halves
    ? { first: Math.floor(halves.left - 2 * spacing.lg), second: Math.floor(halves.right - 2 * spacing.lg) }
    : { first: cell, second: cell };
  const paired = halves !== null || cell >= 320 * Math.max(1, fontScale);
  const keyOf = (card: ReturnType<typeof Children.toArray>[number], index: number) =>
    typeof card === 'object' && card !== null && 'key' in card && card.key !== null ? String(card.key) : String(index);
  // Section headings and pagination break a run of cards without changing
  // their React parent when an item moves to another section.
  const pairs = new Map<string, 'first' | 'second'>();
  let pending: string | undefined;
  let shown = 0;
  cards.forEach((card, index) => {
    const key = keyOf(card, index);
    if (empty[key]) return;
    shown++;
    if (pairOnly && (!isValidElement(card) || card.type !== pairOnly)) {
      pending = undefined;
    } else if (pending !== undefined) {
      pairs.set(pending, 'first');
      pairs.set(key, 'second');
      pending = undefined;
    } else {
      pending = key;
    }
  });
  const reaching = pairs.size && !halves ? reach : 0;
  const across = halves && pairs.size ? halves.gap + halves.right : 0;
  return (
    // alignItems flex-start: a stretched cell would report its partner's
    // height and never read as empty. With every card empty the row itself
    // leaves the page's flow, so it adds no gap to the page either.
    <View onLayout={event => setWidth(event.nativeEvent.layout.width)}
      style={columns ? { display: 'contents' } : [{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: spacing.lg },
        halves ? { columnGap: halves.gap + 2 * spacing.lg, marginRight: across ? -across : 0 } : null,
        reaching ? { marginHorizontal: -reaching } : null,
        shown === 0 ? { position: 'absolute', left: 0, right: 0, opacity: 0 } : null]}>
      {Children.map(cards, (card, index) => {
        const key = keyOf(card, index);
        const hidden = empty[key];
        const side = paired ? pairs.get(key) : undefined;
        const box: ComponentProps<typeof View> = {
          pointerEvents: hidden ? 'box-none' : 'auto',
          onLayout: (event) => {
            const isEmpty = event.nativeEvent.layout.height === 0;
            setEmpty((current) => (Boolean(current[key]) === isEmpty ? current : { ...current, [key]: isEmpty }));
          },
          style: hidden
            ? { position: 'absolute', left: 0, top: 0, opacity: 0, width: paired ? sides.first : '100%' }
            : side ? { width: sides[side] } : { width: '100%', paddingHorizontal: reaching, paddingRight: across || reaching },
        };
        return beside
          ? <Half side={index % 2 ? 'left' : 'right'} order={index + 1} whole={box}>{card}</Half>
          : <View {...box}>{card}</View>;
      })}
    </View>
  );
}

export function pulseCards(cards: ReactElement[], beside = false) {
  return <AdaptiveCards beside={beside}>{cards}</AdaptiveCards>;
}
