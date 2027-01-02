// @vitest-environment jsdom
// A signature is saved as it was drawn: on a page scrolled to its end, the box
// moved under the finger when a line below it went at the first touch.
import { act, createElement as h, Fragment, useLayoutEffect, useRef, type ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NativeLanguage } from '../../lib/nativeUiCopy';
import type { FormTemplate } from '../../services/memberForms';
import { gestureOf, panEvent } from '../../testing/gestureHandlerStandIn';
import { getExposed, press, render, type Rendered } from '../../testing/reactNativeStandIn';

type LayoutEvent = { nativeEvent: { layout: { width: number; height: number } } };
const page = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', textScale: 1 }));

// A small layout: words take rows of 20 points, 40 letters wide, at the default
// text size, and a block is as high as what it holds, or its least height.
function heightOf(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return Math.ceil(((node.textContent ?? '').length * page.textScale) / 40) * 20 * page.textScale;
  const held = [...node.childNodes].reduce((sum, child) => sum + heightOf(child), 0);
  return Math.max(held, node instanceof HTMLElement ? Number.parseFloat(node.style.minHeight) || 0 : 0);
}

vi.mock('react-native', async () => {
  const native = await import('../../testing/reactNativeStandIn');
  type Props = Parameters<typeof native.View>[0] & { onLayout?: (event: LayoutEvent) => void };
  function View(props: Props) {
    const box = useRef<HTMLDivElement>(null);
    const told = useRef(-1);
    useLayoutEffect(() => {
      const node = box.current;
      if (!node) return;
      const least = ([props.style].flat(3) as ({ minHeight?: number } | null | undefined)[]).reduce((found, style) => style?.minHeight ?? found, 0);
      node.style.minHeight = `${least}px`;
      const height = heightOf(node);
      if (height === told.current) return;
      told.current = height;
      props.onLayout?.({ nativeEvent: { layout: { width: 320, height } } });
    });
    return h(native.View, { ...props, ref: box });
  }
  return { ...native, View };
});
vi.mock('react-native-gesture-handler', () => import('../../testing/gestureHandlerStandIn'));
vi.mock('react-native-svg', () => ({ default: () => null, Polyline: () => null }));
// The forms' buttons say under themselves why they wait, without a press.
vi.mock('../../components/ui', async () => {
  const ui = await import('../../testing/uiStandIn');
  const native = await import('../../testing/reactNativeStandIn');
  const Button = (props: Parameters<typeof ui.Button>[0]) => h(Fragment, null,
    h(ui.Button, { ...props, disabledReasonInline: false }),
    props.disabled && props.disabledReason ? h(native.Text, null, props.disabledReason) : null);
  return { ...ui, Button };
});
vi.mock('./LiveFormAttachments', () => ({ LiveFormAttachments: () => null }));
vi.mock('../../services/formCosigners', () => ({
  CosignChangedSincePreview: class extends Error {}, CosignRefusal: class extends Error {}, respondToCosign: vi.fn(), withdrawCosign: vi.fn(),
}));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => {} }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: page.language, dashboard: null }) }));
vi.mock('../../theme/ThemeProvider', async () => {
  const palette = (await import('../../theme/palette.json')).default;
  return { useTheme: () => palette['union-ground'] };
});

const { LiveFormFiling } = await import('./LiveFormFiling');
const { LiveCosignRequests } = await import('./LiveCosignRequests');
const { nativeUiText } = await import('../../lib/nativeUiCopy');

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; });

const finger = (step: 'onBegin' | 'onUpdate' | 'onFinalize', x: number, y: number) => act(async () => { gestureOf('signature-pad').handlers[step]?.(panEvent({ x, y })); });
// Through the first touch, the first movement and the lift, the page never gets
// shorter, so a page at its end has nothing to pull the box down with.
async function drawsWithoutMoving() {
  const before = heightOf(screen!.container);
  for (const [step, x, y] of [['onBegin', 0.2, 0.2], ['onUpdate', 0.6, 0.7], ['onFinalize', 0.6, 0.7]] as const) {
    await finger(step, x, y);
    expect(heightOf(screen!.container)).toBe(before);
  }
}

const template: FormTemplate = { key: 'grievance', version: 1, label: 'Issue', blurb: '', steps: [], active: true, startable: true, ownedByOrganization: false };
const filing: ComponentProps<typeof LiveFormFiling> = {
  template, answers: {}, missing: [], unsaved: [], attachments: { target: null, files: [], onFiles: () => {} },
  signatureCurrent: false, signatureStale: false, replacing: false, onReplacing: () => {}, busy: false, submitting: false,
  onSign: async () => true, onSubmit: () => {}, onDrawingChange: () => {},
};

describe.each<[NativeLanguage, number]>([['en', 1], ['es', 1], ['en', 2], ['es', 2]])('the signature box in %s at text size %s', (language, textScale) => {
  const t = nativeUiText(language);
  it.each([false, true])('stays where it is while a form is signed, consent ticked first: %s', async (ticked) => {
    Object.assign(page, { language, textScale });
    screen = await render(h(LiveFormFiling, filing));
    const consent = t('I intend this drawing to be my signature on this version of the form.');
    if (ticked) await press(getExposed(screen.container, consent));
    expect(screen.container.textContent).toContain(t('Nothing to clear yet: draw your signature first.'));
    await drawsWithoutMoving();
    // The line itself is gone; only its room is left.
    expect(screen.container.textContent).not.toContain(t('Nothing to clear yet: draw your signature first.'));
  });

  it.each([false, true])('stays where it is while an issue is co-signed, consent ticked first: %s', async (ticked) => {
    Object.assign(page, { language, textScale });
    screen = await render(h(LiveCosignRequests, {
      requests: [{ formID: 'form-a', status: 'invited', summary: 'Overtime', filerName: 'Jordan R.', reviewDigest: 'digest', previewUnavailable: false, grievance: null }],
      templateFor: () => null, ownerID: 'member-a', drawingChange: () => {}, onChanged: () => {},
    }));
    await press(getExposed(screen.container, t('Accept')));
    if (ticked) await press(getExposed(screen.container, t('I intend this drawing to be my signature on this version of the issue report.')));
    await drawsWithoutMoving();
  });
});
