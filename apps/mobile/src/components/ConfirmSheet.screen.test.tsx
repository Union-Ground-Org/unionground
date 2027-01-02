// @vitest-environment jsdom
import { createElement as h, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { AppCoverContext, type WindowsUnderCover } from '../lib/appCover';

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('./BottomSheet', () => import('../testing/bottomSheetStandIn'));
import { ConfirmSheet, type ConfirmQuestion } from './ConfirmSheet';

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); vi.restoreAllMocks(); });
const dialog = () => screen!.container.querySelector('[role="dialog"]');

describe.each<'ios' | 'android'>(['ios', 'android'])('a question with a name in it on %s', (os) => {
  const hear = () => {
    const said: string[] = [];
    const listen = (...words: unknown[]) => { said.push(String(words[0])); };
    vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(listen);
    vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(listen);
    return said;
  };
  const Page = ({ question, cover = 'none' }: { question: ConfirmQuestion; cover?: WindowsUnderCover }) => {
    const [asked, setAsked] = useState<ConfirmQuestion | null>(question);
    return h(AppCoverContext.Provider, { value: cover }, h(ConfirmSheet, { question: asked, onClose: () => setAsked(null) }));
  };
  const ask = (more: Partial<ConfirmQuestion> = {}): ConfirmQuestion => ({
    title: 'Remove role', lines: ['Remove committee member from Bea Soto?'], spoken: 'Remove committee member from this person?', confirm: 'Remove', cancel: 'Cancel', run: vi.fn(), ...more,
  });

  it('draws the name and says the sentence without it, once', async () => {
    setPlatform(os);
    const said = hear();
    screen = await render(h(Page, { question: ask() }));
    await vi.waitFor(() => expect(said).toEqual(['Remove committee member from this person?']));
    expect(dialog()?.getAttribute('aria-label')).toBe('Remove role');
    expect(dialog()?.textContent).toContain('Remove committee member from Bea Soto?');
  });

  it('says nothing behind the lock', async () => {
    setPlatform(os);
    const said = hear();
    screen = await render(h(Page, { question: ask(), cover: 'covered' }));
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(said).toEqual([]);
  });

  it('runs once for two presses, and not at all on Cancel', async () => {
    setPlatform(os);
    const first = ask();
    screen = await render(h(Page, { question: first }));
    const button = getExposed(dialog()!, 'Remove');
    await press(button);
    await press(button);
    expect(first.run).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    await screen.unmount();
    const second = ask();
    screen = await render(h(Page, { question: second }));
    await press(getExposed(dialog()!, 'Cancel'));
    expect(second.run).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it('shows no name for a moment longer when the question is taken back, as for another person', async () => {
    setPlatform(os);
    const question = ask();
    screen = await render(h(ConfirmSheet, { question, onClose: () => undefined }));
    expect(dialog()?.textContent).toContain('Bea Soto');
    await screen.rerender(h(ConfirmSheet, { question: null, onClose: () => undefined }));
    expect(screen.container.textContent).toBe('');
  });
});
