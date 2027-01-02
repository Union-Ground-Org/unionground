// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { MemberLocalProfileCard } from './MemberLocalProfileCard';
import nativeUiSpanish from '../lib/nativeUiSpanish.json';

const spanish = nativeUiSpanish as Record<string, string>;

const port = vi.hoisted(() => ({
  language: 'en',
  organizationID: 'org-a',
  sessionRestricted: false,
  rpc: vi.fn(),
}));

vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('./ui', async () => ({
  ...await import('../testing/uiStandIn'),
  Notice: ({ children }: { children: string }) => children,
}));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({ mode: 'authenticated', organizationID: port.organizationID, session: { user: { id: 'member' } }, sessionRestricted: port.sessionRestricted }),
}));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({ rpc: port.rpc }) }));
vi.mock('../lib/useNativeUi', () => ({
  useNativeUi: () => ({
    locale: port.language === 'es' ? 'es-US' : 'en-US',
    t: (text: string) => (port.language === 'es' ? spanish[text] ?? text : text),
  }),
}));

let screen: Rendered | undefined;
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
  port.language = 'en';
  port.organizationID = 'org-a';
  port.sessionRestricted = false;
  port.rpc.mockReset();
});

describe('native worker local profile', () => {
  it.each([
    ['en', 'Union office and contract', 'Office hours', 'Contract expires'],
    ['es', 'Oficina sindical y contrato', 'Horas de oficina', 'Vencimiento del contrato'],
  ])('shows the configured office and contract in %s', async (language, title, hours, expires) => {
    port.language = language;
    port.rpc.mockReturnValue({
      abortSignal: () => Promise.resolve({
        data: { organizationId: 'org-a', officePhone: '+1 617 555 0123', officeHours: '09:00–15:00', contractEndsOn: '2027-06-30' },
        error: null,
      }),
    });
    screen = await render(<MemberLocalProfileCard />);
    expect(screen.container.textContent).toContain(title);
    expect(screen.container.textContent).toContain(hours);
    expect(screen.container.textContent).toContain(expires);
    expect(screen.container.textContent).toContain('+1 617 555 0123');
    expect(port.rpc).toHaveBeenCalledExactlyOnceWith('get_member_organization_local_profile', {});
  });

  it('discards results for a different organization', async () => {
    port.rpc.mockReturnValue({
      abortSignal: () => Promise.resolve({ data: { organizationId: 'org-b', officeAddress: 'Other office' }, error: null }),
    });
    screen = await render(<MemberLocalProfileCard />);
    expect(screen.container.textContent).toBe('');
    expect(port.rpc).toHaveBeenCalledOnce();
  });

  it('offers a retry after a failed read and shows the office once it loads', async () => {
    port.rpc
      .mockReturnValueOnce({ abortSignal: () => Promise.resolve({ data: null, error: { code: 'XX000' } }) })
      .mockReturnValueOnce({
        abortSignal: () => Promise.resolve({ data: { organizationId: 'org-a', officeAddress: '12 Pine Street' }, error: null }),
      });
    screen = await render(<MemberLocalProfileCard />);
    expect(screen.container.textContent).toContain('We couldn’t load your campaign’s office and contract details.');
    await press(getExposed(screen.container, 'Try again'));
    expect(screen.container.textContent).toContain('12 Pine Street');
    expect(screen.container.textContent).not.toContain('We couldn’t load');
    expect(port.rpc).toHaveBeenCalledTimes(2);
  });

  it('shows nothing when the worker may not read the office details', async () => {
    port.rpc.mockReturnValue({ abortSignal: () => Promise.resolve({ data: null, error: { code: '42501' } }) });
    screen = await render(<MemberLocalProfileCard />);
    expect(screen.container.textContent).toBe('');
  });

  it('skips the office read in a restricted session', async () => {
    port.sessionRestricted = true;
    screen = await render(<MemberLocalProfileCard />);
    expect(screen.container.textContent).toBe('');
    expect(port.rpc).not.toHaveBeenCalled();
  });
});
