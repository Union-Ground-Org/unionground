// #14120: the phone staff desks' period figures, read from the same three
// period reads as the website desks (#13252), with the website's words.
import { describe, expect, it, vi } from 'vitest';

import { staffDeskT } from '../../../../src/lib/i18n/staffDeskFigures.js';
import { homeStrings as webHomeEnglish } from '../../../../src/lib/i18n/locales/en/home.js';
import { homeStrings as webHomeSpanish } from '../../../../src/lib/i18n/locales/es/home.js';
import { stewardStrings as webStewardEnglish } from '../../../../src/lib/i18n/locales/en/steward.js';
import { stewardStrings as webStewardSpanish } from '../../../../src/lib/i18n/locales/es/steward.js';
import { nativeUiText, type NativeUiKey } from './nativeUiCopy';
import {
  deskFigureChange, deskFigureKeys, deskFigureLabels, deskPeriodName, deskResolutionBasis, deskRestrictedNote, deskTrendsFromPayload, deskTrendsRead,
  deskTrendsScope, trendRoleOf, type DeskFigure, type TrendRole,
} from './staffDeskTrends';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';

const periods = [{ start: '2026-10-01', end: '2026-10-31' }, { start: '2026-11-01', end: '2026-11-30' }, { start: '2026-12-01', end: '2026-12-11' }];
const count = (history: Array<number | null>, reasons: Array<string | null>, goodWhen: 'up' | 'down' | null = null) => ({ unit: 'count', goodWhen, history, reasons });
const coordinator = {
  unit: 'month', timeZone: 'America/New_York', floor: 25, periods,
  figures: {
    openCases: count([30, 31, 35], [null, null, null], 'down'),
    dueThisWeek: count([null, 26, 26], ['small_group', null, null], 'down'),
    inArbitration: count([null, null, null], ['small_group', 'small_group', 'small_group'], 'down'),
    resolved: count([40, 30, 45], [null, null, null], 'up'),
    resolutionRate: { unit: 'percent', goodWhen: 'up', history: [57, 49, 56], reasons: [null, null, null] },
  },
};

describe('the staff desk period reads (#14120)', () => {
  it('reads each desk from its own period read; the VP Home keeps its desk numbers', () => {
    expect(deskTrendsRead('coordinator')).toBe('get_coordinator_desk_trends');
    expect(deskTrendsRead('advisor')).toBe('get_advisor_desk_trends');
    expect(deskTrendsRead('admin')).toBe('get_admin_desk_trends');
    expect(deskTrendsRead('vp')).toBe('get_vp_desk_trends');
    expect(['coordinator', 'advisor', 'admin', 'steward', 'vp', null].map(trendRoleOf)).toEqual(['coordinator', 'advisor', 'admin', null, null, null]);
  });

  it("shows each desk's figures in the website desk's order", () => {
    expect(deskFigureKeys('coordinator')).toEqual(['openCases', 'dueThisWeek', 'inArbitration', 'resolved', 'resolutionRate']);
    expect(deskFigureKeys('advisor')).toEqual(['membersCovered', 'openGrievances', 'resolvedGrievances', 'resolutionRate', 'stewardCount']);
    expect(deskFigureKeys('admin')).toEqual(['eventsHeld', 'roleGrants', 'adminActions']);
    expect(deskFigureKeys('vp')).toEqual(['openCases', 'resolvedCases', 'votesCast', 'membersJoined', 'membersLeft']);
  });

  it('keeps every value, its previous value and its reason as the server sent them', () => {
    const trends = deskTrendsFromPayload(coordinator, 'coordinator')!;
    expect(trends.unit).toBe('month');
    expect(trends.floor).toBe(25);
    expect(trends.timeZone).toBe('America/New_York');
    const byKey = Object.fromEntries(trends.figures.map((figure) => [figure.key, figure]));
    expect(byKey.openCases).toMatchObject({ value: 35, previous: 31, goodWhen: 'down', unit: 'count' });
    expect(byKey.inArbitration).toMatchObject({ value: null, reason: 'small_group', previous: null, previousReason: 'small_group' });
    expect(byKey.resolutionRate).toMatchObject({ value: 56, unit: 'percent' });
    expect(byKey.dueThisWeek!.history.map((point) => point.value)).toEqual([null, 26, 26]);
  });

  it('marks a period the records cannot prove, never as zero', () => {
    const advisor = deskTrendsFromPayload({
      unit: 'month', timeZone: 'America/New_York', floor: 25, periods,
      figures: { membersCovered: count([null, null, 260], ['history_unavailable', 'history_unavailable', null], 'up') },
    }, 'advisor')!;
    expect(advisor.figures).toHaveLength(1);
    expect(advisor.figures[0]).toMatchObject({ value: 260, previous: null, previousReason: 'history_unavailable' });
    expect(deskFigureChange(advisor.figures[0]!)).toEqual({ kind: 'previousUnavailable' });
  });

  it('carries the Advisor read restricted count and words it only for the Advisor (#14655)', () => {
    const base = { unit: 'month', timeZone: 'America/New_York', floor: 25, periods, figures: {} };
    expect(deskTrendsFromPayload({ ...base, restrictedOpen: 2 }, 'advisor')!.restrictedOpen).toBe(2);
    const odd: unknown[] = [undefined, null, -1, 1.5, '2'];
    for (const value of odd) expect(deskTrendsFromPayload({ ...base, restrictedOpen: value }, 'advisor')!.restrictedOpen).toBeNull();
    expect(deskRestrictedNote('advisor', 1)).toBe('{count} of these open issues is restricted, counted only: its details stay with the committee member and campaign lead assigned to it.');
    expect(deskRestrictedNote('advisor', 4)).toBe('{count} of these open issues are restricted, counted only: their details stay with the committee member and campaign lead assigned to them.');
    const quiet: Array<[TrendRole, number | null]> = [['advisor', 0], ['advisor', null], ['coordinator', 3], ['admin', 3]];
    for (const [role, value] of quiet) expect(deskRestrictedNote(role, value)).toBeNull();
  });

  it('carries the counted campaign, keeps a legacy answer, and rejects a campaign id without a campaign name (#16328)', () => {
    const base = { unit: 'month', timeZone: 'America/New_York', floor: 25, periods, figures: {} };
    expect(deskTrendsFromPayload({ ...base, chapterId: 'ch-1', chapterName: 'Alder', hasOtherChapters: false }, 'advisor'))
      .toMatchObject({ chapterId: 'ch-1', chapterName: 'Alder', hasOtherChapters: false });
    expect(deskTrendsFromPayload(base, 'advisor')).toMatchObject({ chapterId: null, chapterName: null, hasOtherChapters: null });
    expect(deskTrendsFromPayload({ ...base, chapterId: 'ch-1', chapterName: '' }, 'advisor')).toBeNull();
    expect(deskTrendsFromPayload({ ...base, chapterId: 'ch-1' }, 'advisor')).toBeNull();
  });

  it('refuses a malformed read, so the card says it could not load instead of showing numbers', () => {
    for (const payload of [null, {}, { ...coordinator, unit: 'day' }, { ...coordinator, periods: [{ start: 'December' }] },
      { ...coordinator, figures: { openCases: count([1, 2], [null, null]) } }]) {
      expect(deskTrendsFromPayload(payload, 'coordinator'), JSON.stringify(payload)).toBeNull();
    }
    // A floor the server did not send reads as the organization minimum.
    expect(deskTrendsFromPayload({ ...coordinator, floor: 0 }, 'coordinator')!.floor).toBe(25);
  });

  it('words a change by its direction and whether it is good for the desk', () => {
    const figure = (value: number | null, previous: number | null | undefined, goodWhen?: 'up' | 'down'): DeskFigure => ({
      key: 'x', label: 'Resolution rate', unit: 'count', value, previous, ...(goodWhen ? { goodWhen } : {}), history: [],
    });
    expect(deskFigureChange(figure(35, 31, 'down'))).toEqual({ kind: 'up', change: 4, tone: 'bad' });
    expect(deskFigureChange(figure(28, 31, 'down'))).toEqual({ kind: 'down', change: 3, tone: 'good' });
    expect(deskFigureChange(figure(5, 3))).toEqual({ kind: 'up', change: 2, tone: 'neutral' });
    expect(deskFigureChange(figure(3, 3))).toEqual({ kind: 'same', change: 0 });
    expect(deskFigureChange(figure(3, undefined))).toEqual({ kind: 'first' });
    expect(deskFigureChange(figure(3, null))).toEqual({ kind: 'previousHidden' });
    expect(deskFigureChange(figure(null, 3))).toEqual({ kind: 'hidden' });
  });

  it('says how the Resolution rate was worked out only when every count behind it is shown', () => {
    expect(deskResolutionBasis(deskTrendsFromPayload(coordinator, 'coordinator'))).toEqual({ rate: 56, resolved: 45, total: 80 });
    const withheld = { ...coordinator, figures: { ...coordinator.figures, openCases: count([null, null, null], ['small_group', 'small_group', 'small_group']) } };
    expect(deskResolutionBasis(deskTrendsFromPayload(withheld, 'coordinator'))).toBeNull();
    expect(deskResolutionBasis(null)).toBeNull();
  });

  it('names each period from its first day, in the reader language', () => {
    expect(deskPeriodName('2026-12-01', 'month', 'en')).toBe('Dec');
    expect(deskPeriodName('2026-12-07', 'week', 'en')).toBe('Dec 7');
    expect(deskPeriodName('2026-01-01', 'year', 'en')).toBe('2026');
    expect(deskPeriodName('2026-12-01', 'month', 'es')).toMatch(/^dic/);
    // Record 15653: on an iPhone es-US wrote "dic 7".
    writeSpanishDatesAsAnIphone();
    try {
      expect(deskPeriodName('2026-12-07', 'week', 'es')).toBe('7 dic');
      expect(deskPeriodName('2026-12-07', 'week', 'en')).toBe('Dec 7');
    } finally {
      vi.restoreAllMocks();
    }
    expect(deskPeriodName('not a day', 'month', 'en')).toBe('');
  });

  it("uses the website desks' own words, in English and Spanish", () => {
    const web: Record<string, [string, string]> = {
      'Open issues in your queue': [webStewardEnglish['coordinator.kpiQueueOpen'], webStewardSpanish['coordinator.kpiQueueOpen']],
      'Resolution rate': [webStewardEnglish['coordinator.kpiResolved'], webStewardSpanish['coordinator.kpiResolved']],
      'People counted for coverage': [webHomeEnglish['advisor.kpiCoveragePeople'], webHomeSpanish['advisor.kpiCoveragePeople']],
      'Resolved issues': [webHomeEnglish['advisor.kpiResolved'], webHomeSpanish['advisor.kpiResolved']],
      'Active committee members': [webHomeEnglish['advisor.kpiStewards'], webHomeSpanish['advisor.kpiStewards']],
      'Workers and issues you can see in this campaign.': [webHomeEnglish['advisor.kpiScope'], webHomeSpanish['advisor.kpiScope']],
      'Workers and issues you can see in {chapter}.': [webHomeEnglish['advisor.kpiScopeNamedChapter'], webHomeSpanish['advisor.kpiScopeNamedChapter']],
      'Workers and issues you can see in {chapter}. The other campaigns of your organization are not counted.': [webHomeEnglish['advisor.kpiScopeOneChapter'], webHomeSpanish['advisor.kpiScopeOneChapter']],
      '{count} of these open issues are restricted, counted only: their details stay with the committee member and campaign lead assigned to them.':
        [webHomeEnglish['advisor.restrictedCounted'], webHomeSpanish['advisor.restrictedCounted']],
      '{count} of these open issues is restricted, counted only: its details stay with the committee member and campaign lead assigned to it.':
        [webHomeEnglish['advisor.restrictedCounted.one'], webHomeSpanish['advisor.restrictedCounted.one']],
    };
    const keep = { change: '{change}', period: '{period}', zone: '{zone}', series: '{series}', count: '{count}', first: '{first}', last: '{last}', resolved: '{resolved}', total: '{total}' };
    for (const key of ['label_eventsHeld', 'label_roleGrants', 'label_adminActions', 'hiddenReason', 'unavailable', 'unavailableReason', 'up', 'down', 'same',
      'firstPeriod', 'previousHidden', 'previousUnavailable', 'onePoint', 'last_week', 'last_month', 'last_year', 'unitLabel', 'unit_week', 'unit_month',
      'unit_year', 'view', 'viewChart', 'trendsTitle', 'zone', 'chartSummary', 'hiddenPoints', 'unavailablePoints', 'chartAllUnavailable',
      'resolutionContext', 'resolutionBasis_week', 'resolutionBasis_month', 'resolutionBasis_year']) {
      web[staffDeskT('en', `deskFigures.${key}`, keep)] = [staffDeskT('en', `deskFigures.${key}`, keep), staffDeskT('es', `deskFigures.${key}`, keep)];
    }
    // "Nothing to show yet." keeps the phone's own Spanish, as everywhere else in the apps.
    expect(nativeUiText('es')('Nothing to show yet.')).toBe('Todavía no hay nada que mostrar.');
    for (const [phone, [english, spanish]] of Object.entries(web)) {
      expect(phone, phone).toBe(english.replace('campaigns of your campaign', 'campaigns of your organization'));
      expect(nativeUiText('en')(phone as NativeUiKey), phone).toBe(phone);
      expect(nativeUiText('es')(phone as NativeUiKey).toLowerCase(), phone).toBe(spanish.toLowerCase());
    }
    const roles: TrendRole[] = ['coordinator', 'advisor', 'admin'];
    for (const role of roles) {
      for (const label of deskFigureLabels(role)) expect(nativeUiText('es')(label), label).not.toBe(label);
    }
    expect(deskTrendsScope('admin')).toBeUndefined();
  });
});
