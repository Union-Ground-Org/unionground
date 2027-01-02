import { describe, expect, it } from 'vitest';

import {
  APPOINTMENT_CARD_ACCESSIBILITY_HINT,
  appointmentCardLabels,
  appointmentDisplayStatus,
  appointmentHistoryLabels,
} from './appointmentCardAccessibility';
import { appointmentDay } from './appointmentBooking';
import { nativeUiText } from './nativeUiCopy';

const when = 'Sep 28, 2026, 10:00 AM';
const t = nativeUiText('en');
const item = { appointmentType: 'office_hours', status: 'confirmed' };

describe('one-on-one card accessible name', () => {
  it.each([
    ['office_hours', 'general', 'Office hours', 'General', 'Horas de oficina', 'Tema general'],
    ['grievance_followup', 'pay', 'Issue follow-up', 'Pay', 'Seguimiento del asunto', 'Pago'],
    ['onboarding', 'benefits', 'Onboarding', 'Benefits', 'Orientación', 'Beneficios'],
    ['contract_questions', 'scheduling', 'Contract questions', 'Scheduling', 'Preguntas del contrato', 'Horarios'],
    ['office_hours', 'safety', 'Office hours', 'Safety', 'Horas de oficina', 'Seguridad'],
    ['office_hours', 'discipline', 'Office hours', 'Discipline', 'Horas de oficina', 'Disciplina'],
    ['office_hours', 'other', 'Office hours', 'Other', 'Horas de oficina', 'Otro'],
  ])('uses booking labels for %s and %s in both languages', (appointmentType, reasonCategory, typeEn, reasonEn, typeEs, reasonEs) => {
    const booking = { ...item, appointmentType, reasonCategory };
    expect(appointmentCardLabels(booking, false, when, t)).toEqual({
      typeLabel: typeEn,
      statusLabel: 'Confirmed',
      detailLine: reasonEn,
      accessibilityLabel: `${typeEn}, Confirmed, ${when}, ${reasonEn}`,
    });
    expect(appointmentCardLabels(booking, false, when, nativeUiText('es'))).toEqual({
      typeLabel: typeEs,
      statusLabel: 'Confirmada',
      detailLine: reasonEs,
      accessibilityLabel: `${typeEs}, Confirmada, ${when}, ${reasonEs}`,
    });
  });

  it.each(['future_reason', 'constructor', '', undefined])('uses fallbacks for unavailable type or reason (%s)', (reasonCategory) => {
    expect(appointmentCardLabels({ ...item, appointmentType: 'constructor', reasonCategory }, false, when, t)).toEqual({
      typeLabel: 'One-on-one type unavailable',
      statusLabel: 'Confirmed',
      detailLine: 'One-on-one reason unavailable',
      accessibilityLabel: `One-on-one type unavailable, Confirmed, ${when}, One-on-one reason unavailable`,
    });
  });

  it('keeps every lifecycle state distinct as text, never by pill colour alone', () => {
    const labels = ['confirmed', 'cancelled', 'completed', 'no_show'].map((status) =>
      appointmentCardLabels({ ...item, status, reasonCategory: 'general' }, false, when, t).accessibilityLabel);
    expect(labels).toEqual([
      `Office hours, Confirmed, ${when}, General`,
      `Office hours, Cancelled, ${when}, General`,
      `Office hours, Completed, ${when}, General`,
      `Office hours, No-show, ${when}, General`,
    ]);
    expect(new Set(labels).size).toBe(4);
  });

  it('names the worker and committee member for a supervising staff card and falls back to role nouns', () => {
    expect(appointmentCardLabels(
      { ...item, memberName: 'Ana Ruiz', stewardName: 'Sam Lee' },
      true,
      when,
      t,
    ).accessibilityLabel).toBe(`Office hours, Confirmed, ${when}, Ana Ruiz · Sam Lee`);
    expect(appointmentCardLabels(item, true, when, t).detailLine).toBe('Worker · Campaign committee');
  });

  it('never leaks a private reason into a supervising card and never names people on a worker card', () => {
    const shared = { ...item, memberName: 'Ana Ruiz', stewardName: 'Sam Lee', reasonCategory: 'discipline' };
    expect(appointmentCardLabels(shared, true, when, t).accessibilityLabel).not.toMatch(/discipline/i);
    expect(appointmentCardLabels(shared, false, when, t).accessibilityLabel).not.toContain('Ana Ruiz');
  });

  it('keeps the verb in the hint so the facts are spoken before the action', () => {
    expect(APPOINTMENT_CARD_ACCESSIBILITY_HINT).toBe('Opens the one-on-one history');
    expect(nativeUiText('es')(APPOINTMENT_CARD_ACCESSIBILITY_HINT)).toBe('Abre el historial de la reunión individual');
  });

  it('localizes unknown values and the committee member actor without printing stored codes', () => {
    const spanish = nativeUiText('es');
    expect(appointmentCardLabels({ ...item, status: 'constructor' }, false, when, spanish).statusLabel).toBe('Estado desconocido');
    expect(appointmentHistoryLabels('constructor', 'unknown_actor', spanish)).toEqual({ eventLabel: 'Reunión desconocida', actorLabel: 'Autor desconocido' });
    expect(appointmentHistoryLabels('reassigned', 'steward', spanish)).toEqual({ eventLabel: 'Reasignada', actorLabel: 'Comité' });
  });
});

describe('a passed one-on-one never keeps its booked Confirmed (#12808)', () => {
  const now = Date.parse('2026-12-07T20:00:00Z');
  it('shows Outcome not recorded once a confirmed meeting has ended, in both languages', () => {
    const past = { status: 'confirmed', startsAt: '2026-12-04T15:00:00Z', endsAt: '2026-12-04T15:30:00Z' };
    expect(appointmentDisplayStatus(past, now)).toBe('unrecorded');
    expect(appointmentCardLabels({ ...item, status: appointmentDisplayStatus(past, now) }, false, when, t).statusLabel).toBe('Outcome not recorded');
    expect(appointmentCardLabels({ ...item, status: 'unrecorded' }, false, when, nativeUiText('es')).statusLabel).toBe('Resultado sin registrar');
  });
  it('keeps Confirmed for a meeting still to come or under way, and every recorded outcome as stored', () => {
    expect(appointmentDisplayStatus({ status: 'confirmed', startsAt: '2026-12-07T19:45:00Z', endsAt: '2026-12-07T20:15:00Z' }, now)).toBe('confirmed');
    expect(appointmentDisplayStatus({ status: 'confirmed', startsAt: '2026-12-09T15:00:00Z', endsAt: null }, now)).toBe('confirmed');
    expect(appointmentDisplayStatus({ status: 'confirmed', startsAt: '2026-12-01T15:00:00Z', endsAt: null }, now)).toBe('unrecorded');
    expect(appointmentDisplayStatus({ status: 'cancelled', startsAt: '2026-12-01T15:00:00Z', endsAt: '2026-12-01T15:30:00Z' }, now)).toBe('cancelled');
    expect(appointmentDisplayStatus({ status: 'completed', startsAt: '2026-12-01T15:00:00Z', endsAt: '2026-12-01T15:30:00Z' }, now)).toBe('completed');
  });
  it('counts Today in the starting zone the card paints, not the phone clock (UTC midnight is still the previous evening)', () => {
    expect(appointmentDay('2026-12-08T03:30:00Z', 'America/New_York')).toBe('2026-12-07');
    expect(appointmentDay(Date.parse('2026-12-07T20:00:00Z'), 'America/New_York')).toBe('2026-12-07');
    expect(appointmentDay('not a time', 'America/New_York')).toBeNull();
  });
});
