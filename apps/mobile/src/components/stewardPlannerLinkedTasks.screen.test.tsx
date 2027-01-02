// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

// Steward planner parity with the website (#14473 quality round, December 22,
// 2026): a linked task's due date reads as a calendar day in the reader's
// language and is called overdue only on the task chapter's own day; a plan
// with no linked task says so instead of "0/0"; a conflicting save offers both
// Reopen and Save as a new plan; controls that cannot act while a change is in
// flight say why. Phone layout (verified on an Android emulator, December 23,
// 2026): a plan's name sits one to a line, the way out keeps its own line, a
// finished stage that is open carries one check, and a task's due day stays
// with its date.
const port = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', released: true, answered: true }));
vi.mock('react-native', async () => ({ ...await import('../testing/reactNativeStandIn'), Easing: { bezier: () => undefined } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: port.language, regionalFormats: null }) }));
// The chapter keeps Honolulu time; the organization and the phone are on New York time.
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({
  viewerZone: 'America/New_York',
  resolvedViewerZone: port.answered ? 'America/New_York' : null,
  zones: port.released ? { released: true, units: [], organization: { timeZone: 'America/New_York' }, chapters: [{ chapterId: 'chapter-a', timeZone: 'Pacific/Honolulu' }] } : { released: false },
}) }));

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

const shifts = { id: 'p', title: 'Shifts', revision: 1, tasks: [
  { id: 'a', title: 'Collect signatures', status: 'to_do', dueDate: '2026-12-01' },
  { id: 'b', title: 'Book the room', status: 'to_do', dueDate: '2026-11-30' },
  { id: 'c', title: 'Report back', status: 'done', dueDate: '2026-11-20' },
] };
const empty = { id: 'q', title: 'Nights', revision: 1, tasks: [] };
const answers = Array.from({ length: 13 }, () => ({ value: '', status: '' }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 3:00 AM December 2 in New York is still 10:00 PM December 1 in Honolulu.
  vi.setSystemTime(new Date('2026-12-02T08:00:00Z'));
});
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); vi.useRealTimers(); });

describe.each<'ios' | 'android'>(['ios', 'android'])('linked tasks on %s', (platform) => {
  describe.each<'en' | 'es'>(['en', 'es'])('%s', (language) => {
    const es = language === 'es';
    const copy = {
      resume: es ? 'Retomar mi plan' : 'Resume my plan',
      due: es ? 'Collect signatures · Por hacer · Vence el 1 dic 2026' : 'Collect signatures · To do · Due Dec 1, 2026',
      late: es ? 'Book the room · Por hacer · Atrasada: vencía el 30 nov 2026' : 'Book the room · To do · Overdue: due Nov 30, 2026',
      done: es ? 'Report back · Terminada · Vence el 20 nov 2026' : 'Report back · Done · Due Nov 20, 2026',
      progress: es ? '1/3 tareas terminadas' : '1/3 tasks done',
      none: es ? 'Aún no hay tareas vinculadas.' : 'No tasks linked yet.',
      changed: es ? 'El plan ha cambiado.' : 'This plan has changed.',
      copy: es ? 'Guardar como plan nuevo' : 'Save as a new plan',
      unlink: es ? 'Desvincular: Collect signatures' : 'Unlink: Collect signatures',
    };
    beforeEach(() => { setPlatform(platform); port.language = language; port.released = true; port.answered = true; });

    it('reads due dates as days and calls a task overdue only on its campaign’s day', async () => {
      const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => name === 'steward_former_chapter_plans'
        ? { data: { plans: [] } }
        : { data: { plans: [shifts, empty], id: args.p_plan_id ?? null, answers } });
      view = await render(h(Harness, { language, rpc }));
      await settle();
      await press(getExposed(view.container, copy.resume));
      await press(getExposed(view.container, 'Shifts'));
      await settle();
      expect(getExposed(view.container, copy.due)).toBeTruthy();
      expect(getExposed(view.container, copy.late)).toBeTruthy();
      expect(getExposed(view.container, copy.done)).toBeTruthy();
      expect(getExposed(view.container, copy.unlink)).toBeTruthy();
      expect(text()).toContain(copy.progress);
      expect(text()).not.toContain('2026-12-01');

      await press(getExposed(view.container, es ? 'Crear y vincular tarea' : 'Create and link task'));
      expect(getExposed(view.container, es ? 'Ocultar el formulario de tarea' : 'Hide task form')).toBeTruthy();
      expect(getExposed(view.container, es ? 'Crear y vincular tarea' : 'Create and link task')).toBeTruthy();

      await press(getExposed(view.container, 'Nights'));
      await settle();
      expect(text()).toContain(copy.none);
      expect(text()).not.toMatch(/0\/0/u);
    });

    it('keeps each plan name whole, the way out on its own line and a task’s date in one piece', async () => {
      const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => name === 'steward_former_chapter_plans'
        ? { data: { plans: [] } }
        : { data: { plans: [shifts, empty], id: args.p_plan_id ?? null, answers } });
      view = await render(h(Harness, { language, rpc }));
      await settle();
      // The way out is not a share of the row that holds the other two actions.
      const exit = getExposed(view.container, es ? 'Volver a la Guía' : 'Back to Guide');
      const toolkit = getExposed(view.container, es ? 'Recursos' : 'Toolkit');
      expect(exit.parentElement).not.toBe(toolkit.parentElement);
      expect(toolkit.parentElement).toBe(getExposed(view.container, es ? 'Ver plan' : 'View plan').parentElement);
      await press(getExposed(view.container, copy.resume));
      // One plan to a line inside a named single-choice group; New plan is not one of the choices.
      const group = view.container.querySelector('[role="radiogroup"][aria-label="' + copy.resume + '"]')!;
      expect([...group.children].map((child) => child.textContent)).toEqual(['Shifts', 'Nights']);
      expect(group.contains(getExposed(view.container, es ? 'Nuevo plan' : 'New plan'))).toBe(false);
      await press(getExposed(view.container, 'Shifts'));
      await settle();
      // Read out as written; drawn with each part held to the part before it and the date whole.
      const drawn = getExposed(view.container, copy.due).textContent ?? '';
      expect(drawn.replaceAll('\u00a0', ' ')).toBe(copy.due);
      expect(drawn).toContain(es ? 'signatures\u00a0· Por hacer\u00a0· Vence el 1\u00a0dic\u00a02026' : 'signatures\u00a0· To do\u00a0· Due Dec\u00a01,\u00a02026');
    });

    it('marks a finished stage once, whether or not it is the open one', async () => {
      const done = answers.map((entry, index) => (index < 2 ? { value: 'Workers told us.', status: 'done' } : entry));
      const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => name === 'steward_former_chapter_plans'
        ? { data: { plans: [] } }
        : { data: { plans: [shifts], id: args.p_plan_id ?? null, answers: done } });
      view = await render(h(Harness, { language, rpc }));
      await settle();
      const stage = es ? 'Observar' : 'Observe';
      const finished = `${stage}, ${es ? 'todo respondido' : 'all answered'}`;
      expect(getExposed(view.container, `1. ${stage}`).textContent).toBe(`1. ${stage}`);
      await press(getExposed(view.container, copy.resume));
      await press(getExposed(view.container, 'Shifts'));
      await settle();
      // The plan page is open, so no stage is: the finished stage carries its own mark.
      expect(getExposed(view.container, finished).textContent).toBe(`✓ ${stage}`);
      await press(getExposed(view.container, finished));
      // Open, it takes the shared check of a chosen option and adds no second one.
      expect(getExposed(view.container, finished).textContent).toBe(stage);
    });

    it('calls nothing overdue before the group clock answers, and assumes no zone', async () => {
      port.answered = false;
      const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => name === 'steward_former_chapter_plans'
        ? { data: { plans: [] } }
        : { data: { plans: [shifts], id: args.p_plan_id ?? null, answers } });
      view = await render(h(Harness, { language, rpc }));
      await settle();
      await press(getExposed(view.container, copy.resume));
      await press(getExposed(view.container, 'Shifts'));
      await settle();
      expect(getExposed(view.container, es ? 'Book the room · Por hacer · Vence el 30 nov 2026' : 'Book the room · To do · Due Nov 30, 2026')).toBeTruthy();
      expect(text()).not.toContain(es ? 'Atrasada' : 'Overdue');
    });

    it('judges overdue on the server clock when a held reply has answered', async () => {
      port.released = false;
      const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => name === 'steward_former_chapter_plans'
        ? { data: { plans: [] } }
        : { data: { plans: [shifts], id: args.p_plan_id ?? null, answers } });
      view = await render(h(Harness, { language, rpc }));
      await settle();
      await press(getExposed(view.container, copy.resume));
      await press(getExposed(view.container, 'Shifts'));
      await settle();
      expect(getExposed(view.container, copy.late)).toBeTruthy();
      // Held: the server clock is New York, already on Dec 2, so Dec 1 is past too.
      expect(getExposed(view.container, es ? 'Collect signatures · Por hacer · Atrasada: vencía el 1 dic 2026' : 'Collect signatures · To do · Overdue: due Dec 1, 2026')).toBeTruthy();
    });

    it('offers Reopen and Save as a new plan after a conflicting save', async () => {
      const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
        if (name === 'steward_former_chapter_plans') return { data: { plans: [] } };
        if (args.p_action === 'save') return { error: { code: 'PT409', message: 'stale revision' } };
        return { data: { plans: [shifts], id: args.p_plan_id ?? null, answers } };
      });
      view = await render(h(Harness, { language, rpc }));
      await settle();
      await press(getExposed(view.container, copy.resume));
      await press(getExposed(view.container, 'Shifts'));
      await settle();
      await press(getExposed(view.container, es ? 'Guardar plan privado' : 'Save private plan'));
      await settle();
      expect(text()).toContain(copy.changed);
      expect(getExposed(view.container, copy.copy)).toBeTruthy();
      expect(getExposed(view.container, copy.resume)).toBeTruthy();
      expect(() => getExposed(view!.container, es ? 'Actualizar planes' : 'Refresh plans')).toThrow();
    });
  });
});
