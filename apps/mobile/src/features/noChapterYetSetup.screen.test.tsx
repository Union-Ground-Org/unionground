// @vitest-environment jsdom
// #11718 follow-up (record #11708): the first-chapter setup
// answer survived a later membership read on the same mounted screen, so an
// administrator could keep reading "This organization has no chapters yet"
// after a chapter was added. The answer now belongs to the membership read it
// was made for.
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '../testing/reactNativeStandIn';
import { firstChapterSetupCopy } from '../lib/chapterAdministrationCopy';
import { noChapterYetCopy } from '../lib/noChapterYetCopy';

const port = vi.hoisted(() => ({
  read: [{ organizationID: 'org-fixture', chapterID: null }] as Array<{ organizationID: string; chapterID: string | null }>,
  answers: [] as Array<unknown>,
  reads: 0,
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({ mode: 'authenticated', organizationID: 'org-fixture', organizationRoles: ['admin'], sessionRestricted: false, confirmedMembershipScope: port.read }),
}));
vi.mock('../services/supabase', () => ({
  loadMobileAdminChapterScope: async () => {
    const answer = port.answers[port.reads] ?? port.answers[port.answers.length - 1];
    port.reads += 1;
    if (answer instanceof Error) throw answer;
    return answer;
  },
}));
import { NoChapterYetMessage } from './NoChapterYet';

const EMPTY = { scope: 'organization', chapterID: null, chapters: [] };
const ONE_CHAPTER = { scope: 'organization', chapterID: null, chapters: [{ id: 'c1', name: 'Fictional North' }] };
let view: Rendered | null = null;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const text = () => view?.container.textContent ?? '';
const screen = () => h(NoChapterYetMessage, { place: 'events', language: 'en' });
async function revalidate() {
  // The provider publishes a new array for each membership read.
  port.read = [{ organizationID: 'org-fixture', chapterID: null }];
  await view!.rerender(screen());
  await settle();
}
afterEach(async () => { await view?.unmount(); view = null; port.answers = []; port.reads = 0; });

describe('the first-chapter setup answer on one mounted screen', () => {
  it('drops the setup directions when the next membership read finds a campaign', async () => {
    port.answers = [EMPTY, ONE_CHAPTER];
    view = await render(screen());
    await settle();
    expect(text()).toContain(firstChapterSetupCopy.en.title);
    await revalidate();
    expect(port.reads).toBe(2);
    expect(text()).not.toContain(firstChapterSetupCopy.en.title);
    expect(text()).toContain(noChapterYetCopy.en.title);
  });

  it('drops the setup directions when the next campaign read fails', async () => {
    port.answers = [EMPTY, new Error('Your Admin scope could not be confirmed.')];
    view = await render(screen());
    await settle();
    expect(text()).toContain(firstChapterSetupCopy.en.title);
    await revalidate();
    expect(text()).not.toContain(firstChapterSetupCopy.en.title);
    expect(text()).toContain(noChapterYetCopy.en.title);
  });

  it('does not read again while the same membership read stands', async () => {
    port.answers = [EMPTY];
    view = await render(screen());
    await settle();
    await view.rerender(screen());
    await settle();
    expect(port.reads).toBe(1);
    expect(text()).toContain(firstChapterSetupCopy.en.title);
  });
});
