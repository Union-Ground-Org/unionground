// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// #12797 (UX-UNIONGROUND-AUDIT-APPS-LOADING-STATE-20261207): a page still
// reading its list showed only a large centred headline over a left-indented
// caption in an empty page. The shared StateMessage now has a loading form:
// the standard spinner and body-size words at the page margin, then still
// skeleton cards in the page's own card shape, hidden from screen readers.
vi.mock('react-native', async () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));

import { render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { LOADING_SKELETON_ROWS } from './LoadingSkeleton';
import { StateMessage } from './ui';

let view: Rendered | null = null;
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('the shared loading state on %s', (platform) => {
  it.each([
    { language: 'en', title: 'Loading meetings', body: 'Reading the campaign calendar and your attendance history.' },
    { language: 'es', title: 'Cargando reuniones', body: 'Consultando el calendario de la campaña y tu historial de asistencia.' },
  ])('draws a spinner, its words and skeleton cards, not a headline ($language)', async ({ title, body }) => {
    setPlatform(platform);
    view = await render(h(StateMessage, { loading: true, title, body }));
    const root = view.container.querySelector('[data-testid="loading-state"]');
    expect(root).not.toBeNull();
    expect(root?.textContent).toContain(title);
    expect(root?.textContent).toContain(body);
    // The standard spinner, and no heading: the words are body text.
    expect(root?.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(root?.querySelector('[role="header"]')).toBeNull();
    // Still placeholders in the card shape, hidden from screen readers.
    const skeleton = root?.querySelector('[data-testid="loading-skeleton"]');
    expect(skeleton?.getAttribute('aria-hidden')).toBe('true');
    expect(skeleton?.children).toHaveLength(LOADING_SKELETON_ROWS);
    expect(skeleton?.textContent).toBe('');
  });

  it('keeps the plain form for an empty or failed state', async () => {
    setPlatform(platform);
    view = await render(h(StateMessage, { title: 'No meetings', body: 'Meetings your campaign schedules will appear here.' }));
    expect(view.container.querySelector('[data-testid="loading-state"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="loading-skeleton"]')).toBeNull();
    expect(view.container.querySelector('[role="progressbar"]')).toBeNull();
  });

  it('draws as many skeleton cards as the page asks for', async () => {
    setPlatform(platform);
    view = await render(h(StateMessage, { loading: true, title: 'Loading', body: 'Getting the list.', skeletonRows: 2 }));
    expect(view.container.querySelector('[data-testid="loading-skeleton"]')?.children).toHaveLength(2);
  });

  it.each<'ios' | 'android'>(['ios', 'android'])('draws the spinner and words without rows beside real content on %s', async (platform) => {
    setPlatform(platform);
    view = await render(h(StateMessage, { loading: true, title: 'Loading reminders', body: '', skeletonRows: 0 }));
    expect(view.container.querySelector('[data-testid="loading-state"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="loading-skeleton"]')).toBeNull();
    expect(view.container.textContent).toContain('Loading reminders');
  });
});

// #12797, area staff and organization desks (android-admin-036,
// android-advisor-034, android-vp-055 and the rest): seven desks per role opened
// on a bare loading headline. Every page-level "Loading …" message on these
// desks now uses the loading form, so none can drift back to the plain one.
describe('staff and organization desks load with the shared loading form', () => {
  const desks = [
    'src/features/LiveFeatureScreens.tsx',
    'src/features/StewardDeskSectionsScreen.tsx',
    'src/features/FeatureScreen.tsx',
    'src/features/mi1/OrganizationIntelligenceScreens.tsx',
    'src/features/mi1/AnalyticsCoreScreen.tsx',
    'src/features/mi1/IntegrationControlsScreen.tsx',
    'src/features/LiveLivedInScreens.tsx',
  ];
  // Read with the TypeScript parser, so props holding arrow functions or
  // nested JSX cannot hide an element, and the word "loading" in body text
  // does not count as the prop.
  function plainLoads(file: string): string[] {
    const source = ts.createSourceFile(file, readFileSync(resolve(file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const found: string[] = [];
    const visit = (node: ts.Node) => {
      const opening = ts.isJsxSelfClosingElement(node) ? node : ts.isJsxElement(node) ? node.openingElement : null;
      if (opening && opening.tagName.getText(source) === 'StateMessage') {
        const props = opening.attributes.properties.filter(ts.isJsxAttribute);
        const title = props.find((prop) => prop.name.getText(source) === 'title')?.initializer?.getText(source) ?? '';
        const loading = props.some((prop) => prop.name.getText(source) === 'loading');
        if (/Loading|Cargando|copy\.loading/u.test(title) && !loading) found.push(`${file}:${source.getLineAndCharacterOfPosition(opening.getStart(source)).line + 1} ${title}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return found;
  }

  it.each(desks)('%s has no plain StateMessage titled as a load', (file) => {
    expect(plainLoads(file)).toEqual([]);
  });

  it('draws the lived-in desks’ shared Loading helper with the loading form', () => {
    const source = readFileSync(resolve('src/features/LiveLivedInScreens.tsx'), 'utf8');
    expect(source).toContain("return <StateMessage loading title={title} body={body ?? t('Getting your latest history.')} />;");
  });
});
