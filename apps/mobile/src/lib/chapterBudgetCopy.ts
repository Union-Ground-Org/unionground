import type { NativeLanguage } from './nativeUiCopy';
import type { BudgetFailure, BudgetProblem } from '../services/chapterBudgets';
import { PRACTICE_ONLY } from './demoPracticeAnswer';

// #14851: the phone's chapter budget words, in English and Spanish. Held here,
// not imported: every phone route is held to one catalogue byte budget. Where
// the website has the sentence (src/lib/i18n/chapterBudget.js), this is it, and
// ../features/chapterBudgets.screen.test.tsx holds the two together.
type Words = Record<BudgetFailure, string>;
const en = {
  title: 'Campaign budgets',
  privacy: 'Only authorized officers of this campaign can read these budgets.',
  readOnly: 'The campaign chair reads budgets. An Admin or the Treasurer saves them.',
  loading: 'Loading budgets…',
  unavailable: 'Campaign budgets could not be read. Try again.',
  currency: 'The organization’s currency is not known yet, so no amounts are shown. Try again.',
  show: 'Show budgets', hide: 'Hide budgets', retry: 'Try again', refresh: 'Refresh budgets', empty: 'No campaign budgets filed.',
  create: 'New budget', edit: 'Edit {title}', editShort: 'Edit', editorOpen: 'Save or cancel the budget you are editing first.',
  editor: 'Budget editor', name: 'Budget name', start: 'Period starts', end: 'Period ends', dateFormat: 'Year-month-day, such as 2026-12-31', notes: 'Notes',
  line: 'Line item {number}', lineName: 'Line item name', planned: 'Planned ({currency})', actual: 'Actual ({currency})',
  addLine: 'Add line item', removeLine: 'Remove line item {number}', lastLine: 'A budget needs at least one line item.', lineLimit: 'A budget can have up to 100 line items.',
  save: 'Save budget', saving: 'Saving budget…', cancel: 'Cancel', saved: 'Saved', wait: 'Wait for the current action to finish.',
  discardTitle: 'Discard unsaved changes?', quoted: '“{text}”', discardBody: 'What you typed and did not save is erased. What you saved stays as you saved it.',
  discard: 'Discard changes', keepEditing: 'Keep editing',
  againTitle: 'Save this new budget again?', againBody: 'If the first try did arrive, the budget will be in the list twice. There is no delete.', again: 'Save again', lookFirst: 'Look first',
  savedNow: 'What is saved now:',
  // Said after "nobody knows yet": what the next try needs, with no word on whether the first one was saved.
  also: { currency: 'The organization’s currency changed. Check the amounts.', twoStep: 'Sign in and complete the second verification step.', signIn: 'Sign in again.' },
  previous: 'Previous page', next: 'Next page',
  problem: {
    title: 'Give the budget a name.', dates: 'Choose the day the period starts and the day it ends.', order: 'The period cannot end before it starts.',
    line: 'Give each line item a name.', amount: 'Enter each amount as a number the currency allows, such as 125.50 in US dollars.',
  } satisfies Record<BudgetProblem, string>,
  failure: {
    reader: 'This budget was not saved. The campaign chair reads budgets. An Admin or the Treasurer saves them. What you typed is still here.',
    refused: 'This budget was not saved. Your role does not allow this change. What you typed is still here.',
    twoStep: 'This budget was not saved. Sign in and complete the second verification step. What you typed is still here.',
    signIn: 'This budget was not saved. Sign in again. What you typed is still here.',
    changed: 'This budget changed or is no longer available. What you typed is still here. Cancel and reopen the latest version before saving.',
    currency: 'This budget was not saved. The organization’s currency changed. Check the amounts, then save again.',
    invalid: 'This budget was not saved. Check the names, dates and amounts. What you typed is still here.',
    practice: PRACTICE_ONLY,
    failed: 'This budget was not saved. Try again. What you typed is still here.',
    unconfirmed: 'The connection dropped, so nobody knows yet whether this budget was saved. Press “Refresh budgets”, then look for it before you save again. What you typed is still here.',
  } satisfies Words,
};
export type ChapterBudgetCopy = typeof en;
const es: ChapterBudgetCopy = {
  title: 'Presupuestos de la campaña',
  privacy: 'Solo los cargos autorizados de esta campaña pueden leer estos presupuestos.',
  readOnly: 'La Presidencia lee los presupuestos. Los guarda quien es Administrador/a o Tesorero/a.',
  loading: 'Cargando los presupuestos…',
  unavailable: 'No se pudieron leer los presupuestos de la campaña. Vuelve a intentarlo.',
  currency: 'Todavía no se conoce la moneda de la organización, así que no se muestran importes. Vuelve a intentarlo.',
  show: 'Mostrar presupuestos', hide: 'Ocultar presupuestos', retry: 'Volver a intentarlo', refresh: 'Actualizar presupuestos', empty: 'No hay presupuestos de campaña archivados.',
  create: 'Nuevo presupuesto', edit: 'Editar {title}', editShort: 'Editar', editorOpen: 'Primero guarda o cancela el presupuesto que estás editando.',
  editor: 'Editor del presupuesto', name: 'Nombre del presupuesto', start: 'Inicio del período', end: 'Fin del período', dateFormat: 'Año-mes-día, por ejemplo 2026-12-31', notes: 'Notas',
  line: 'Partida {number}', lineName: 'Nombre de la partida', planned: 'Planificado ({currency})', actual: 'Real ({currency})',
  addLine: 'Agregar partida', removeLine: 'Quitar partida {number}', lastLine: 'Un presupuesto necesita al menos una partida.', lineLimit: 'Un presupuesto puede tener hasta 100 partidas.',
  save: 'Guardar presupuesto', saving: 'Guardando el presupuesto…', cancel: 'Cancelar', saved: 'Guardado', wait: 'Espera a que termine la acción en curso.',
  discardTitle: '¿Descartar los cambios sin guardar?', quoted: '«{text}»', discardBody: 'Se borra lo que escribiste y no guardaste. Lo que guardaste queda como lo guardaste.',
  discard: 'Descartar los cambios', keepEditing: 'Seguir editando',
  againTitle: '¿Guardar otra vez este presupuesto nuevo?', againBody: 'Si el primer intento sí llegó, el presupuesto quedará dos veces en la lista. No se puede eliminar.', again: 'Guardar otra vez', lookFirst: 'Mirar primero',
  savedNow: 'Lo que está guardado ahora:',
  also: { currency: 'Cambió la moneda de la organización. Revisa los importes.', twoStep: 'Inicia sesión y completa el segundo paso de verificación.', signIn: 'Vuelve a iniciar sesión.' },
  previous: 'Página anterior', next: 'Página siguiente',
  problem: {
    title: 'Ponle un nombre al presupuesto.', dates: 'Elige el día en que empieza el período y el día en que termina.', order: 'El período no puede terminar antes de empezar.',
    line: 'Ponle un nombre a cada partida.', amount: 'Escribe cada importe como un número que admita la moneda, por ejemplo 125.50 en dólares.',
  },
  failure: {
    reader: 'Este presupuesto no se guardó. La Presidencia lee los presupuestos. Los guarda quien es Administrador/a o Tesorero/a. Lo que escribiste sigue aquí.',
    refused: 'Este presupuesto no se guardó. Tu rol no permite este cambio. Lo que escribiste sigue aquí.',
    twoStep: 'Este presupuesto no se guardó. Inicia sesión y completa el segundo paso de verificación. Lo que escribiste sigue aquí.',
    signIn: 'Este presupuesto no se guardó. Vuelve a iniciar sesión. Lo que escribiste sigue aquí.',
    changed: 'Este presupuesto cambió o ya no está disponible. Lo que escribiste sigue aquí. Cancela y abre la versión más reciente antes de guardar.',
    currency: 'Este presupuesto no se guardó. Cambió la moneda de la organización. Revisa los importes y vuelve a guardar.',
    invalid: 'Este presupuesto no se guardó. Revisa los nombres, las fechas y los importes. Lo que escribiste sigue aquí.',
    practice: 'Solo para practicar. La demostración no guardó esto.',
    failed: 'Este presupuesto no se guardó. Vuelve a intentarlo. Lo que escribiste sigue aquí.',
    unconfirmed: 'Se cortó la conexión y todavía no se sabe si este presupuesto se guardó. Pulsa «Actualizar presupuestos» y búscalo antes de volver a guardar. Lo que escribiste sigue aquí.',
  },
};
export const chapterBudgetCopy = (language: NativeLanguage): ChapterBudgetCopy => (language === 'es' ? es : en);
export const fillBudget = (text: string, values: Record<string, string | number>): string =>
  text.replace(/\{(\w+)\}/gu, (match, key: string) => (key in values ? String(values[key]) : match));
