// @vitest-environment jsdom
import { createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// #13582: the row of tiles under search on the phone's Messages home.
// It draws nothing until a record adds a tile; then the tiles keep the drawn
// order (Catch up, Threads, Later, Drafts), a count that could not be read is a
// dash and never a zero (standards 3.3), and a screen reader hears the name
// with its count.
let language: 'en' | 'es' = 'en';
let fontScale = 1;
const layouts: Record<string, unknown>[] = [];
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  return { ...rn, useWindowDimensions: () => ({ ...rn.Dimensions.get(), fontScale }),
    View: (props: { style?: unknown; children?: ReactNode }) => {
      layouts.push(rn.StyleSheet.flatten(props.style) ?? {});
      return h(rn.View, props);
    } };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ language, t: nativeUiText(language) }) };
});
// The stand-in keeps the props the row passes, so a test can read them.
const pressableProps: Record<string, unknown>[] = [];
vi.mock('./PressableScale', async () => {
  const { Pressable } = await import('../testing/reactNativeStandIn');
  return { PressableScale: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
    pressableProps.push(props);
    return h(Pressable as never, props, children);
  } };
});

import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { MessagesTileRow } from './MessagesTileRow';
import type { MessagesTile } from '../lib/messagesHomeTiles';

let view: Rendered | null = null;
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); language = 'en'; fontScale = 1; layouts.length = 0; pressableProps.length = 0; });

const tile = (key: MessagesTile['key'], label: string, count: MessagesTile['count'], extra: Partial<MessagesTile> = {}): MessagesTile =>
  ({ key, label, count, onPress: () => {}, ...extra });

describe('the Messages tile row', () => {
  describe.each<'ios' | 'android'>(['ios', 'android'])('on %s', (platform) => {
    it('draws nothing at all with no tile', async () => {
      setPlatform(platform);
      view = await render(h(MessagesTileRow, { tiles: [null, undefined] }));
      expect(view.container.querySelector('[data-testid="messages-tile-row"]')).toBeNull();
      expect(view.container.textContent).toBe('');
    });

    // Ledger 1485: each tile fills its share of the row, so a tile whose name
    // wraps never stands taller than the one beside it, and it rests flat on
    // the card hairline as drawn, with no shadow until it is pressed.
    it('moves the same four tiles between two columns and one line as text size changes (#15752)', async () => {
      setPlatform(platform);
      language = 'es';
      const tiles = [
        tile('catchUp', 'Ponerse al día', 1), tile('threads', 'Hilos', 2),
        tile('later', 'Para después', 0), tile('drafts', 'Borradores', 3),
      ];
      view = await render(h(MessagesTileRow, { tiles }));
      const { container } = view;
      const buttons = () => [...container.querySelectorAll('[role="button"]')];
      const original = buttons();
      expect(original).toHaveLength(4);
      for (const scale of [3.12, 1, 1.4]) {
        layouts.length = 0;
        fontScale = scale;
        await view.rerender(h(MessagesTileRow, { tiles }));
        expect(layouts.some(layout => layout.flexWrap === 'wrap')).toBe(scale >= 1.4);
        const cells = layouts.filter(layout => layout.width === (scale >= 1.4 ? '48%' : '0%'));
        expect(cells).toHaveLength(4);
        for (const cell of cells) {
          expect(cell.flexGrow).toBe(1);
          expect(cell.flex ?? 0).toBe(0);
          expect(cell.flexBasis ?? 'auto').toBe('auto');
        }
        const current = buttons();
        original.forEach((button, index) => expect(current[index]).toBe(button));
        expect(container.textContent).toBe('1Ponerse al día2Hilos0Para después3Borradores');
      }
    });

    it('lets every tile fill its cell and rest flat', async () => {
      setPlatform(platform);
      view = await render(h(MessagesTileRow, { tiles: [tile('catchUp', 'Catch up', 5), tile('later', 'Later', 2)] }));
      expect(pressableProps).toHaveLength(2);
      for (const props of pressableProps) {
        expect(props.hostStyle).toMatchObject({ flexGrow: 1 });
        expect(props.resting).toMatchObject({ shadowOpacity: 0, elevation: 0 });
      }
    });

    it('keeps the drawn order whatever order the records list their tiles in', async () => {
      setPlatform(platform);
      view = await render(h(MessagesTileRow, { tiles: [
        tile('drafts', 'Drafts', 0), tile('later', 'Later', 2), tile('catchUp', 'Catch up', 5), tile('threads', 'Threads', 1),
      ] }));
      const order = [...view.container.querySelectorAll('[data-testid^="messages-tile-"]')]
        .map((node) => node.getAttribute('data-testid'))
        .filter((id) => id !== 'messages-tile-row');
      expect(order).toEqual(['messages-tile-catchUp', 'messages-tile-threads', 'messages-tile-later', 'messages-tile-drafts']);
      // A real zero is shown, as drawn ("0 Drafts").
      expect(view.container.textContent).toBe('5Catch up1Threads2Later0Drafts');
    });

    it.each<'en' | 'es'>(['en', 'es'])('reads a count, a loading tile and a count it could not read (%s)', async (lang) => {
      setPlatform(platform);
      language = lang;
      const onPress = vi.fn();
      view = await render(h(MessagesTileRow, { tiles: [
        tile('later', 'Later', 2, { spokenCount: '2 in progress', onPress }),
        tile('threads', 'Threads', 'failed'),
        tile('catchUp', 'Catch up', 'loading'),
      ] }));
      const unread = lang === 'es' ? 'no se pudo cargar el recuento' : 'count could not be loaded';
      const loading = lang === 'es' ? 'Cargando' : 'Loading';
      getExposed(view.container, `Catch up, ${loading}`);
      getExposed(view.container, `Threads, ${unread}`);
      await press(getExposed(view.container, 'Later, 2 in progress'));
      expect(onPress).toHaveBeenCalledTimes(1);
      // A count it could not read is a dash, never a zero; a loading count shows nothing yet.
      expect(view.container.textContent).toBe('Catch up–Threads2Later');
    });
  });
});
