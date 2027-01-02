// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { press, render, setPlatform, type Rendered } from '../../testing/reactNativeStandIn';
import { harnessApp } from '../../testing/retainedDraftHarness';
import { QA_RETALIATION_GUIDE_NATIVE_ROUTE } from '../../lib/mi1QaShared';
const state = vi.hoisted(() => ({ country: 'US' as string | null, language: 'en' as 'en' | 'es', push: vi.fn() }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ ...harnessApp(), regionalFormats: state.country ? { country: state.country } : null, dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: state.language } } }) }));
vi.mock('./MemberQaScreen', () => ({ MemberQaScreen: ({ onOpenRetaliationGuide, language }: { onOpenRetaliationGuide: (() => void) | null; language: 'en' | 'es' }) => h('div', { 'data-language': language }, onOpenRetaliationGuide ? h('button', { onClick: onOpenRetaliationGuide }, 'Open verified guide') : null) }));
import { Mi1QaFeatureScreen } from './Mi1QaFeatureScreen';
let view: Rendered | null = null;
afterEach(async () => { await view?.unmount(); view = null; state.push.mockReset(); });
describe.each(['ios', 'android'] as const)('actual Q&A country gate on %s', (platform) => {
  it.each(['en', 'es'] as const)('opens the exact retaliation source in %s', async (language) => {
    setPlatform(platform); state.language = language; state.country = 'US';
    view = await render(h(Mi1QaFeatureScreen));
    expect(view.container.querySelector('[data-language]')!.getAttribute('data-language')).toBe(language);
    expect(state.push).not.toHaveBeenCalled();
    await press(view.container.querySelector('button')!);
    expect(state.push).toHaveBeenCalledExactlyOnceWith(QA_RETALIATION_GUIDE_NATIVE_ROUTE);
    expect(new URL(QA_RETALIATION_GUIDE_NATIVE_ROUTE, 'https://fixture.invalid').searchParams.get('source')).toBe('rights:retaliation');
  });
  it.each(['CA', null])('offers no route when the organization country is %s', async (country) => {
    setPlatform(platform); state.country = country;
    view = await render(h(Mi1QaFeatureScreen));
    expect(view.container.querySelector('button')).toBeNull();
    expect(state.push).not.toHaveBeenCalled();
  });
});
