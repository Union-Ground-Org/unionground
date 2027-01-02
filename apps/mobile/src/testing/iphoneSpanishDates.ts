import { vi } from 'vitest';

// Record 15626: an iPhone's own date data writes es-US with the month first
// ("ago 3, 2026"); Node and Android write "3 ago 2026". This makes es-US read
// as it does on an iPhone, through Intl and through Date's own formatters.
// The caller restores the mocks.
export function writeSpanishDatesAsAnIphone(): void {
  const Real = Intl.DateTimeFormat;
  // A short or numeric month moves: "lun, ago 3, 2026" with a weekday and
  // "8/3" in numbers, while a full month stays "3 de agosto de 2026" (Apple's
  // formatter, December 23, 2026).
  const monthFirst = (formatter: Intl.DateTimeFormat, date?: Date | number) => {
    const parts = formatter.formatToParts(date);
    const text = (from: number, to?: number) => parts.slice(from, to).map((part) => part.value).join('');
    const at = (type: Intl.DateTimeFormatPartTypes) => parts.findIndex((part) => part.type === type);
    const [day, month, year] = [at('day'), at('month'), at('year')];
    const resolved = formatter.resolvedOptions();
    if (resolved.locale !== 'es-US' || day < 0 || month < day || resolved.month === 'long') return text(0);
    if (!/\p{L}/u.test(parts[month]!.value)) {
      return `${text(0, day)}${parts[month]!.value}${text(day + 1, month)}${parts[day]!.value}${text(month + 1)}`;
    }
    return `${text(0, day)}${parts[month]!.value} ${parts[day]!.value}${year < 0 ? '' : `, ${parts[year]!.value}`}${text(Math.max(month, year) + 1)}`;
  };
  vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
    const formatter = new Real(locale, options);
    const format = (date?: Date | number) => monthFirst(formatter, date);
    return new Proxy(formatter, {
      get: (target, key) => {
        if (key === 'format') return format;
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) as unknown : value;
      },
    });
  });
  vi.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (this: Date, locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return monthFirst(new Real(locale, options), this);
  });
  vi.spyOn(Date.prototype, 'toLocaleString').mockImplementation(function (this: Date, locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return monthFirst(new Real(locale, options), this);
  });
}
