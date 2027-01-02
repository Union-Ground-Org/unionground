// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { samplePersonas } from '../../../../src/lib/sampleBackend';
import { tellDemoPractice } from '../lib/demoPracticeAnswer';
import { Alert, render } from '../testing/reactNativeStandIn';

const port = vi.hoisted(() => ({ language: 'en' }));
vi.mock('react-native', async () => import('../testing/reactNativeStandIn'));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await vi.importActual<typeof import('../lib/nativeUiCopy')>('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ t: nativeUiText(port.language as 'en' | 'es'), language: port.language }) };
});
const { DemoPracticeNotice } = await import('./DemoPracticeNotice');

const visitor = `h.${Buffer.from(JSON.stringify({ email: samplePersonas()[0]!.email, session_id: 's' })).toString('base64url')}.s`;
const refused = () => act(() => { tellDemoPractice({ code: '42501', hint: 'shared-demo-practice-only' }, visitor, '/rpc/submit_form'); });
type Shown = [string, undefined, { text: string; onPress(): void }[], { onDismiss(): void }];
const alert = vi.fn<(...shown: Shown) => void>();
Object.assign(Alert, { alert });
const shown = () => alert.mock.calls;
beforeEach(() => { alert.mockClear(); });
afterEach(() => { port.language = 'en'; });

describe('the practice notice on the phones', () => {
  it.each([['en', 'Practice only. The demo did not keep this.', 'OK'], ['es', 'Solo para practicar. La demostración no guardó esto.', 'Aceptar']])('says it once at a time (%s)', async (language, words, ok) => {
    port.language = language;
    const view = await render(h(DemoPracticeNotice, { canShow: true }));
    refused(); refused();
    expect(shown()).toHaveLength(1);
    expect(shown()[0]![0]).toBe(words);
    expect(shown()[0]![2][0]!.text).toBe(ok);
    shown()[0]![2][0]!.onPress();
    refused();
    expect(shown()).toHaveLength(2);
    shown()[1]![3].onDismiss();
    refused();
    expect(shown()).toHaveLength(3);
    await act(async () => { view.unmount(); });
    refused();
    expect(shown()).toHaveLength(3);
  });

  it('stays silent behind a lock or a cover', async () => {
    const view = await render(h(DemoPracticeNotice, { canShow: false }));
    refused();
    expect(shown()).toHaveLength(0);
    await act(async () => { view.unmount(); });
  });
});
