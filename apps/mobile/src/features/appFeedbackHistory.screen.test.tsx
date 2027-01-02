// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { getExposed, press, render } from '../testing/reactNativeStandIn';
import { resolveTheme } from '../theme/tokens';
import { ChapterReportsByType } from './ChapterReportsByType';

// #13905: use the real chapter count adapter, category catalogue, Spanish
// translation and chart. Only the transport and phone chrome stand in.
const from = vi.hoisted(() => vi.fn());
// #14158: the group step under the reports chart has its own test, StewardEscalationCards.test.tsx.
vi.mock('./StewardEscalationCards', () => ({ GroupStepProposals: () => null }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({ from }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: 'es' }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', false) }));
vi.mock('../lib/useChartArrival', () => ({ useChartArrival: () => ({ ref: { current: null }, elapsed: null }) }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('react-native-svg', () => ({
  default: () => null, Line: () => null, Rect: () => null, Polyline: () => null, Text: () => null,
}));

it('keeps the Spanish historical label, clears stale counts on feedback failure and retries beyond the list limit', async () => {
  let feedback: number | null = 24;
  const reads: string[] = [];
  from.mockImplementation((table: string) => ({
    select: () => ({
      eq: async (column: string, category: string) => {
        reads.push(`${table}.${column}:${category}`);
        if (category === 'app_feedback') return feedback === null
          ? { count: null, error: new Error('Count unavailable') } : { count: feedback, error: null };
        return { count: category === 'question' ? 75 : 0, error: null };
      },
    }),
  }));
  const batch = ['workplace_issue', 'safety', 'question', 'app_feedback', 'other']
    .map((key) => `member_intake_reports.category:${key}`);
  const screen = await render(<ChapterReportsByType refresh="H2" />);
  const text = () => screen.container.textContent?.replace(/\s+%/gu, '%');
  const tap = (name: string) => press(getExposed(screen.container, name));
  try {
    await tap('Ver como tabla');
    expect(text()).toContain('Comentarios sobre la aplicación: Oculto: menos de 25, para proteger a un grupo pequeño.');
    expect(text()).toContain('Pregunta: Cantidad 75, Porcentaje del total 100%');
    expect(reads).toEqual(batch);

    feedback = null;
    await screen.rerender(<ChapterReportsByType refresh="H2|H4" />);
    expect(text()).toContain('No se pudo cargar este gráfico.');
    expect(text()).not.toContain('Pregunta');
    expect(text()).not.toContain('Comentarios sobre la aplicación');

    feedback = 201;
    await tap('Reintentar');
    await tap('Ver como tabla');
    expect(text()).toContain('Comentarios sobre la aplicación: Cantidad 201, Porcentaje del total 73%');
    expect(text()).toContain('Pregunta: Cantidad 75, Porcentaje del total 27%');
    expect(reads).toEqual([...batch, ...batch, ...batch]);
  } finally {
    await screen.unmount();
  }
});
