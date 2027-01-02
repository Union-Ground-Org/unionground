import type { NativeLanguage } from '../lib/nativeUiCopy';
import { pulseCount, pulseRows, type PulseCard, type PulseRow, type PulseTrend } from '../lib/pulseCatalog';

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** The server decides whether the four months may be shown: all of them or none (#13551, 3c). */
export function meetingTurnoutFigures(payload: Record<string, unknown>, chapterID: string, language: NativeLanguage): Pick<PulseCard, 'rows' | 'trend' | 'comparison'> | null {
  const people = payload.counts === 'people', spanish = language === 'es';
  if (payload.chapterId !== chapterID || (payload.counts !== undefined && !people)) return null;
  const months = pulseRows(payload.rows);
  if (months.length !== 4) return null;
  const locale = language === 'es' ? 'es-US' : 'en-US';
  // These are month names, not moments. Use an unchanging calendar anchor.
  const short = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' });
  const long = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const rows: PulseRow[] = [], marks: PulseTrend['marks'] = [], rsvps: number[] = [];
  let prior: number | null = null;
  for (const row of months) {
    const month = typeof row.month === 'string' ? MONTH.exec(row.month) : null;
    const attended = pulseCount(row.attended), going = pulseCount(row.rsvps);
    if (!month || attended === null || going === null) return null;
    const ordinal = Number(month[1]) * 12 + Number(month[2]);
    if (prior !== null && ordinal !== prior + 1) return null;
    prior = ordinal;
    const anchor = new Date(`${month[0]}-15T12:00:00Z`);
    const name = long.format(anchor);
    marks.push({ axis: short.format(anchor), name, spoken: name });
    rows.push({ label: month[0], value: attended });
    rsvps.push(going);
  }
  return {
    rows,
    trend: { series: people ? (spanish ? 'Personas que asistieron' : 'People who checked in') : spanish ? 'Asistencias' : 'Check-ins', latest: '', marks },
    comparison: { label: people ? (spanish ? 'Personas que respondieron que sí' : 'People who answered yes') : spanish ? 'Confirmaciones' : 'RSVPs', values: rsvps },
  };
}
