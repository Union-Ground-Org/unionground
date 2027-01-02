// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type as enter, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

// #15817: when the server refuses a Steward's plan, what they typed stays on
// the screen and can be copied. Only a new scope clears it.
const port = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', copied: vi.fn(() => ({ ok: true })) }));
vi.mock('react-native', async () => ({ ...await import('../testing/reactNativeStandIn'), Easing: { bezier: () => undefined } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('../lib/clipboardRequest', () => ({ requestWordsCopy: port.copied }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: port.language, regionalFormats: null, t: (key: string) => key }) }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({
  viewerZone: 'America/New_York', resolvedViewerZone: 'America/New_York', zones: { released: false },
}) }));

import { plannerScript } from '../../../../src/features/compass/plannerScript.js';
import { useActionPlanner } from '../../../../src/features/compass/useActionPlanner.js';
import { StewardActionPlanner } from './StewardActionPlanner';

type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
let view: Rendered | null = null;
// A role never breaks at its slash: an unseen joiner sits behind it.
const text = () => (view!.container.textContent ?? '').replaceAll('\u2060', '');
const typed = () => [...view!.container.querySelectorAll<HTMLInputElement>('input, textarea')].map((field) => field.value);
async function settle() {
  for (let turn = 0; turn < 6; turn += 1) await act(async () => { await Promise.resolve(); });
}
function Harness({ language, rpc, scope = 'steward:chapter-a' }: { language: 'en' | 'es'; rpc: Rpc; scope?: string }) {
  const planner = useActionPlanner(language, scope, {
    organization: 'org-a', chapter: 'chapter-a', temporary: false, client: async () => ({ rpc }), openTask: () => undefined,
  });
  return h(StewardActionPlanner, { planner });
}
const refusal = { error: { code: '42501', message: 'active steward access required' } };

afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); port.copied.mockClear(); });

describe.each<'ios' | 'android'>(['ios', 'android'])('a refused plan on %s', (platform) => {
  describe.each<'en' | 'es'>(['en', 'es'])('%s', (language) => {
    const es = language === 'es';
    const copy = {
      open: es ? 'Plan de acción' : 'Action plan',
      name: es ? 'Nombre privado del plan' : 'Private plan name',
      save: es ? 'Guardar plan privado' : 'Save private plan',
      refresh: es ? 'Actualizar planes' : 'Refresh plans',
      copy: es ? 'Copiar mi texto' : 'Copy my text',
      refused: plannerScript(language).refused,
    };
    beforeEach(() => { setPlatform(platform); port.language = language; });
    const write = async (rpc: Rpc) => {
      view = await render(h(Harness, { language, rpc }));
      await settle();
      await enter(view.container.querySelector('textarea, input')!, 'The night shift wants notice');
      await press(getExposed(view.container, copy.open));
      await enter(getExposed(view.container, copy.name), 'Nights');
    };
    const kept = async () => {
      expect(text()).toContain(copy.refused);
      expect(typed()).toEqual(expect.arrayContaining(['The night shift wants notice', 'Nights']));
      await press(getExposed(view!.container, copy.copy));
      expect(port.copied).toHaveBeenCalledTimes(1);
      expect(port.copied.mock.calls[0]).toEqual([expect.stringMatching(/^Nights\n\n[^]*The night shift wants notice$/u)]);
      expect(text()).toContain('Copy requested. Paste to check the words.');
    };

    it('keeps the answer and the name after a refused save, offers a copy, and clears them in another campaign', async () => {
      const rpc = vi.fn<Rpc>(async (name, args) => name === 'steward_former_chapter_plans' ? { data: { plans: [] } }
        : args.p_action === 'save' ? refusal : { data: { plans: [], id: null } });
      await write(rpc);
      await press(getExposed(view!.container, copy.save));
      await settle();
      await kept();
      await view!.rerender(h(Harness, { language, rpc, scope: 'steward:chapter-b' }));
      await settle();
      expect(typed().join()).not.toMatch(/night shift|Nights/u);
      expect(text()).not.toContain('The night shift wants notice');
    });

    it('keeps them when the list is read again and refused', async () => {
      let refuse = false;
      const rpc = vi.fn<Rpc>(async (name, args) => {
        if (name === 'steward_former_chapter_plans') return { data: { plans: [] } };
        if (args.p_action === 'save') throw new Error('offline');
        return refuse ? refusal : { data: { plans: [], id: null } };
      });
      await write(rpc);
      await press(getExposed(view!.container, copy.save));
      await settle();
      refuse = true;
      await press(getExposed(view!.container, copy.refresh));
      await settle();
      await kept();
    });
  });
});
