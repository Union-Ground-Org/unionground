// Structural declarations for apps/mobile, which imports the one money list,
// parser and formatter (REQ-UNIONGROUND-MONEY-IS-US-DOLLARS-ONLY-20261122, #9495).
export declare const DEFAULT_CURRENCY: 'USD';

export declare const SUPPORTED_CURRENCIES: Readonly<Record<string, 0 | 2>>;

export declare function supportedCurrency(code: unknown): string | null;

export declare function currencyMinorDigits(code: unknown): 0 | 2;

export declare function organizationCurrency(configuration: unknown): string | null;

export declare function previewCurrencyMatches(preview: { currency?: unknown } | null | undefined, currency: unknown): boolean;

export declare function currencyRpcArgs(currency: unknown): { p_currency?: string };

export declare function minorFromInput(value: unknown, currency?: string): number | null;

export declare function formatMoneyAmount(value: number, currency?: string, locale?: string, options?: { wholeUnits?: boolean; grouping?: boolean }): string;

export declare function formatMoney(
  minor: number,
  currency?: string,
  locale?: string,
  options?: { wholeUnits?: boolean; grouping?: boolean },
): string;

export declare const COUNTRY_CURRENCIES: Readonly<Record<string, string>>;

export declare function countryDefaultCurrency(country: unknown): string;
