import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { flattenTextStyle } from '../lib/textFace';

// UX-UG-NATIVE-ARCHIVO-AND-PUBLIC-SANS-TYPEFACES-20261115 (#8928): the
// app's Text and TextInput draw in the theme's faces and pass everything else on.
const drawn: { name: string; face: ReturnType<typeof flattenTextStyle>; numberOfLines?: number }[] = [];

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', Version: '27.0' },
  Text: ({ style, children, numberOfLines }: { style?: unknown; children?: ReactNode; numberOfLines?: number }) => {
    drawn.push({ name: 'Text', face: flattenTextStyle(style), numberOfLines });
    return h('span', null, children);
  },
  TextInput: ({ style }: { style?: unknown }) => {
    drawn.push({ name: 'TextInput', face: flattenTextStyle(style) });
    return h('input');
  },
}));

const { TEXT_LAYOUT_SLACK, Text, TextInput, withLayoutSlack } = await import('./Text');
const { typeface } = await import('../theme/typeface');

beforeEach(() => { drawn.length = 0; });

describe("the app's Text", () => {
  it('draws plain text in Public Sans and keeps its other props', () => {
    renderToStaticMarkup(h(Text, { numberOfLines: 2 }, 'Hello'));
    expect(drawn).toEqual([{ name: 'Text', face: { fontFamily: 'Public Sans' }, numberOfLines: 2 }]);
  });

  it('turns a weight into an embedded face', () => {
    renderToStaticMarkup(h(Text, { style: [{ fontSize: 11 }, { fontWeight: '900' }] }, 'LABEL'));
    expect(drawn[0]?.face).toEqual({ fontFamily: 'Public Sans', fontWeight: '700' });
  });

  it('leaves a heading in Archivo, with the Text nested in it', () => {
    renderToStaticMarkup(h(Text, { style: { ...typeface.heading, fontSize: 22 } }, 'Issues ', h(Text, { style: { fontWeight: '700' } }, '(3)'), h(Text, null, 'open')));
    expect(drawn.map((entry) => entry.face)).toEqual([
      { fontFamily: 'Archivo', fontWeight: '800' },
      { fontWeight: '700' },
      {},
    ]);
  });

  it('lets a Text nested in Public Sans keep its parent weight', () => {
    renderToStaticMarkup(h(Text, { style: { fontWeight: '600' } }, 'Due ', h(Text, null, 'today')));
    expect(drawn.map((entry) => entry.face)).toEqual([
      { fontFamily: 'Public Sans', fontWeight: '600' },
      { fontFamily: 'Public Sans' },
    ]);
  });

  // Record #15926, follow-up list: a line could end after the slash of a
  // Spanish role name and the next one begin with a lone "a".
  it('keeps the ending of a role name with its word, also in parts and beside another Text', () => {
    const WJ = '\u2060';
    const text = (...parts: ReactNode[]) => renderToStaticMarkup(h(Text, null, ...parts)).replace(/<[^>]*>/gu, '');
    expect(text('Presidente/a, Encargado/a de la lista y Asesores/as')).toBe(`Presidente/${WJ}a, Encargado/${WJ}a de la lista y Asesores/${WJ}as`);
    expect(text('Tu papel: ', 'Asesor/a', 2)).toBe(`Tu papel: Asesor/${WJ}a2`);
    expect(text('Asesor/a ', h(Text, { style: { fontWeight: '700' } }, 'Administrador/a'))).toBe(`Asesor/${WJ}a Administrador/${WJ}a`);
    for (const same of ['Comité', 'and/or', '1/2', 'example.org/calendar']) expect(text(same)).toBe(same);
  });

  it('leaves a text that can be copied as it was written', () => {
    expect(renderToStaticMarkup(h(Text, { selectable: true }, 'miembro del comité'))).toBe('<span>miembro del comité</span>');
  });

  it('leaves Georgia where a design set it', () => {
    renderToStaticMarkup(h(Text, { style: { fontFamily: 'Georgia', fontWeight: '600' } }, 'Union Ground'));
    expect(drawn[0]?.face).toEqual({ fontFamily: 'Georgia', fontWeight: '600' });
  });

  it('draws typed input in Public Sans', () => {
    renderToStaticMarkup(h(TextInput, { style: { fontSize: 16 } }));
    expect(drawn).toEqual([{ name: 'TextInput', face: { fontFamily: 'Public Sans' } }]);
  });

  // #12755: the Fern reward theme draws the same roles in Plus Jakarta Sans.
  it('gives text a sliver of bottom slack unless its style pads the bottom itself', () => {
    expect(TEXT_LAYOUT_SLACK).toBeGreaterThan(0);
    expect(TEXT_LAYOUT_SLACK).toBeLessThan(1 / 3);
    const body = { fontSize: 16, lineHeight: 23 };
    expect(withLayoutSlack(body)).toEqual([{ paddingBottom: TEXT_LAYOUT_SLACK }, body]);
    for (const padded of [{ paddingBottom: 4 }, { paddingVertical: 2 }, { padding: 8 }, [body, { paddingBottom: 0 }]]) {
      expect(withLayoutSlack(padded)).toBe(padded);
    }
    // The caller's style comes after the slack, so it still wins.
    renderToStaticMarkup(h(Text, { style: body }, 'Paragraph'));
    expect(drawn[0]?.face).toEqual({ fontFamily: 'Public Sans' });
  });
});
