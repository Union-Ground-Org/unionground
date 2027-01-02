// Shared calm response steps and retaliation-report field validation for
// "Account shut off" and "Legal threat" cases on the website and both phone
// apps. Pure data and validation, zero DOM or React dependencies so Metro
// bundles only this file without pulling the web catalogue.

import { isTimeZone, zoneWallClockInstant } from "./zoneTime.js";

export const SHUT_OFF_RETALIATION_LIMITS = Object.freeze({
  managementPersonMin: 2,
  managementPersonMax: 200,
  protectedActivityMin: 8,
  protectedActivityMax: 4000,
  adverseActionMin: 8,
  adverseActionMax: 4000,
  requestedSupportMin: 3,
  requestedSupportMax: 2000,
});

export const SHUT_OFF_RESPONSE_STEPS = Object.freeze({
  en: Object.freeze({
    heading: "What to do right now",
    intro: "Take a breath. Choosing this issue type opens a retaliation report. It does not file a charge or start a legal deadline. Reminders in the app count from the date you enter. Each claim has its own legal deadline, and some are short: ask your committee member or the agency soon.",
    messageSteward: "Message your committee member",
    steps: Object.freeze([
      Object.freeze({
        title: "Save the notice",
        detail: "Take screenshots or download the shut-off message, email, or legal letter, including dates, times, and who sent it.",
      }),
      Object.freeze({
        title: "Write down what happened",
        detail: "Record what happened before the notice—such as talking with coworkers about pay or shifts, raising a concern, or asking for help—while the details are fresh.",
      }),
      Object.freeze({
        title: "Tell your committee member before replying",
        detail: "Share what you received with your committee member before replying to the app, employer, or lawyer. Do not sign anything under pressure.",
      }),
    ]),
  }),
  es: Object.freeze({
    heading: "Qué hacer ahora mismo",
    intro: "Respira con calma. Al elegir este tipo de asunto se abre un informe de represalias. No se presenta ningún cargo ni empieza ningún plazo legal. Los recordatorios de la aplicación cuentan desde la fecha que indicas. Cada reclamo tiene su propio plazo legal, y algunos son cortos: pregunta pronto a tu miembro del comité o a la agencia.",
    messageSteward: "Escribir a tu miembro del comité",
    steps: Object.freeze([
      Object.freeze({
        title: "Guarda el aviso",
        detail: "Toma capturas de pantalla o descarga el mensaje de desactivación, correo o carta legal, con fechas, horas y quién lo envió.",
      }),
      Object.freeze({
        title: "Anota qué pasó",
        detail: "Registra qué pasó antes del aviso —como hablar con compañeros sobre el salario o los turnos, plantear una inquietud o pedir ayuda— mientras recuerdas los detalles.",
      }),
      Object.freeze({
        title: "Habla con tu miembro del comité antes de responder",
        detail: "Comparte lo que recibiste con tu miembro del comité antes de responder a la aplicación, al empleador o a un abogado. No firmes nada bajo presión.",
      }),
    ]),
  }),
});

function hasDisallowedControlChars(value) {
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if ((code < 32 && ch !== "\n" && ch !== "\r" && ch !== "\t") || code === 127) return true;
  }
  return false;
}

// Validates the member's retaliation report fields against the exact bounds
// enforced by api/_lib/sensitiveContent.js and casework_retaliation_reports.
// Returns { ok, values, errors } where errors maps field names to error codes:
// "required" | "tooShort" | "tooLong" | "invalidChars".
export function validateShutOffRetaliationFields(raw = {}) {
  const managementPerson = String(raw.managementPerson ?? "").trim();
  const protectedActivity = String(raw.protectedActivity ?? "").trim();
  const adverseAction = String(raw.adverseAction ?? "").trim();
  const requestedSupport = String(raw.requestedSupport ?? "").trim();
  const errors = {};

  const checkRequired = (name, value, min, max) => {
    const length = [...value].length;
    if (length === 0) errors[name] = "required";
    else if (hasDisallowedControlChars(value)) errors[name] = "invalidChars";
    else if (length < min) errors[name] = "tooShort";
    else if (length > max) errors[name] = "tooLong";
  };

  checkRequired("managementPerson", managementPerson, SHUT_OFF_RETALIATION_LIMITS.managementPersonMin, SHUT_OFF_RETALIATION_LIMITS.managementPersonMax);
  checkRequired("protectedActivity", protectedActivity, SHUT_OFF_RETALIATION_LIMITS.protectedActivityMin, SHUT_OFF_RETALIATION_LIMITS.protectedActivityMax);
  checkRequired("adverseAction", adverseAction, SHUT_OFF_RETALIATION_LIMITS.adverseActionMin, SHUT_OFF_RETALIATION_LIMITS.adverseActionMax);

  if (requestedSupport.length > 0) {
    const length = [...requestedSupport].length;
    if (hasDisallowedControlChars(requestedSupport)) errors.requestedSupport = "invalidChars";
    else if (length < SHUT_OFF_RETALIATION_LIMITS.requestedSupportMin) errors.requestedSupport = "tooShort";
    else if (length > SHUT_OFF_RETALIATION_LIMITS.requestedSupportMax) errors.requestedSupport = "tooLong";
  }

  return {
    ok: Object.keys(errors).length === 0,
    values: {
      managementPerson,
      protectedActivity,
      adverseAction,
      requestedSupport: requestedSupport || null,
    },
    errors,
  };
}

// Converts an optional YYYY-MM-DD incident date into the instant of noon on
// that day in the case's group time zone, so the server's
// local_day(case time zone, incident_at) reads back the same calendar day in
// every zone (UTC+12 and later included). Without a known
// zone it keeps noon UTC, which is right from UTC-11 to UTC+11. Falls back to
// `now` when undated.
/**
 * @param {string | null | undefined} incidentDate
 * @param {Date} [now]
 * @param {string | null} [zone]
 * @returns {string}
 */
export function shutOffRetaliationIncidentIso(incidentDate, now = new Date(), zone = null) {
  const trimmed = typeof incidentDate === "string" ? incidentDate.trim() : "";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  const wallNoon = match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12) : Number.NaN;
  // A day that does not exist (2026-02-30) is not rolled into the next month.
  // utc-day: wallNoon holds the typed civil fields read as UTC, so its UTC day is the typed day itself.
  if (match && Number.isFinite(wallNoon) && new Date(wallNoon).toISOString().slice(0, 10) === trimmed) {
    const parsed = isTimeZone(zone) ? zoneWallClockInstant(wallNoon, zone) : new Date(`${trimmed}T12:00:00.000Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() <= now.getTime() + 86_400_000) {
      return parsed.toISOString();
    }
  }
  return now.toISOString();
}
