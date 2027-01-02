import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ Platform: { OS: 'ios', Version: '27.0' } }));

const { barCarriesPageAction, IOS_TAB_ACCESSORY_RESERVE, tabBarActionReserve } = await import('./tabBarAction');

// #13568 and #13762: the bar carries + beside it where it can.
describe('the bottom bar', () => {
  it('carries + on Android and on iOS 26 or later; an older iPhone keeps its controls in the page', () => {
    expect(barCarriesPageAction('android', 36)).toBe(true);
    expect(barCarriesPageAction('ios', '26.0')).toBe(true);
    expect(barCarriesPageAction('ios', '27.1')).toBe(true);
    expect(barCarriesPageAction('ios', '18.6')).toBe(false);
    expect(barCarriesPageAction('web', 0)).toBe(false);
  });

  it('reserves room for the iPhone accessory only while it carries something', () => {
    expect(tabBarActionReserve('ios', true)).toBe(IOS_TAB_ACCESSORY_RESERVE);
    expect(IOS_TAB_ACCESSORY_RESERVE).toBe(56);
    expect(tabBarActionReserve('ios', false)).toBe(0);
    expect(tabBarActionReserve('android', true)).toBe(0);
  });
});
