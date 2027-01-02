import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { parseDatabaseTimestamp } from './evidenceTimestamp';
import type { OrganizationRegionalFormats } from './organizationRegionalFormats';

/** When a member sent an urgent alert: one date and time for it on Home, in Member requests and in Member support. */
export function stewardAlertSent(alertedAt: string | null, timeZone: string, language: 'en' | 'es', formats?: OrganizationRegionalFormats | null): string | null {
  return formatZoneInstant(parseDatabaseTimestamp(alertedAt), language, timeZone, formats);
}
