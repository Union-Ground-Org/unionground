// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

// #14473: plans from chapters the steward
// no longer stewards show titles and last-saved times only, with the zone
// named once, and delete after a confirmation beside the row.
const port = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }));
vi.mock('react-native', async () => ({ ...await import('../testing/reactNativeStandIn'), Easing: { bezier: () => undefined } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: port.language, regionalFormats: null }) }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/Los_Angeles', resolvedViewerZone: 'America/Los_Angeles', zones: { released: false } }) }));

import { plannerScript } from '../../../../src/features/compass/plannerScript.js';
import { useActionPlanner } from '../../../../src/features/compass/useActionPlanner.js';
import { StewardActionPlanner } from './StewardActionPlanner';

let view: Rendered | null = null;
const text = () => view!.container.textContent ?? '';
async function settle() {
  for (let turn = 0; turn < 6; turn += 1) await act(async () => { await Promise.resolve(); });
}

function Harness({ language, rpc }: { language: 'en' | 'es'; rpc: (name: string, args: Record<string, unknown>) => Promise<unknown> }) {
  const planner = useActionPlanner(language, 'steward:chapter-a', {
    organization: 'org-a', chapter: 'chapter-a', temporary: false,
    client: async () => ({ rpc }), openTask: () => undefined,
  });
  return h(StewardActionPlanner, { planner });
}

afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('plans from other campaigns on %s', (platform) => {
  describe.each<'en' | 'es'>(['en', 'es'])('%s', (language) => {
    const es = language === 'es';
    const copy = {
      open: es ? 'Plan de acción' : 'Action plan',
      section: es ? 'De otras campañas (1)' : 'From other campaigns (1)',
      saved: es ? 'Guardado por última vez (PST)' : 'Last saved (PST)',
      remove: es ? 'Eliminar: Night shift notes' : 'Delete: Night shift notes',
      confirm: es ? 'Confirmar' : 'Confirm',
      ask: es ? '¿Eliminar este plan para siempre?' : 'Delete this plan for good?',
      done: es ? 'Plan eliminado' : 'Plan deleted',
      failed: plannerScript(language).formerUnavailable,
      retry: es ? 'Actualizar planes' : 'Refresh plans',
    };
    beforeEach(() => { setPlatform(platform); port.language = language; });

    it('shows the title and time with the zone named once, and deletes only after a confirmation', async () => {
      let former = [{ id: 'old', title: 'Night shift notes', updatedAt: '2026-12-01T20:15:00.123456+00:00' }];
      const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
        if (name === 'steward_former_chapter_plans') {
          if (args.p_action === 'delete') former = [];
          return { data: { plans: former } };
        }
        return { data: { plans: [], id: null } };
      });
      view = await render(h(Harness, { language, rpc }));
      await settle();
      await press(getExposed(view.container, copy.open));
      await press(getExposed(view.container, copy.section));
      expect(text()).toContain('Night shift notes');
      expect(text()).toContain(copy.saved);
      expect(text()).not.toMatch(/\d PST/u);
      await press(getExposed(view.container, copy.remove));
      expect(text()).toContain(copy.ask);
      expect(rpc.mock.calls.some(([, args]) => args.p_action === 'delete')).toBe(false);
      await press(getExposed(view.container, copy.confirm));
      await settle();
      expect(rpc).toHaveBeenCalledWith('steward_former_chapter_plans', { p_action: 'delete', p_plan_id: 'old' });
      expect(text()).toContain(copy.done);
      expect(text()).not.toContain('Night shift notes');
    });

    it('names a failed read and offers a refresh instead of an empty list', async () => {
      const rpc = vi.fn(async (name: string) => name === 'steward_former_chapter_plans'
        ? { error: { code: '08006', message: 'offline' } }
        : { data: { plans: [], id: null } });
      view = await render(h(Harness, { language, rpc }));
      await settle();
      await press(getExposed(view.container, copy.open));
      expect(text()).toContain(copy.failed);
      expect(getExposed(view.container, copy.retry)).toBeTruthy();
    });
  });
});
