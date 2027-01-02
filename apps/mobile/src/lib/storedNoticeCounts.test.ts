import { expect, it } from 'vitest';
import { storedNoticeText } from './storedNoticeWords';

it.each([
  ['A case deadline is 3 days away. Open Cases for the details.', 'An issue deadline is 3 days away. Open Issues for the details.'],
  ['Un plazo de un caso asignado a ti vence en 12 días. Abre Casos para ver los detalles.', 'Un plazo de un asunto asignado a ti vence en 12 días. Abre Seguimiento de asuntos para ver los detalles.'],
  ['A member became chapter admin of North after the cooling-off window ended.', 'A worker became campaign admin of North after the cooling-off window ended.'],
  ['Ana joined North. Open Member support, then Mentorship, to pair them with a mentor.', 'Ana joined North. Open Worker support, then Mentorship, to pair them with a mentor.'],
  ['Ana wrote: my case, my steward', 'Ana wrote: my case, my steward'],
])('puts a stored notice with a name or a count in this edition’s words: %s', (stored, shown) => {
  expect(storedNoticeText(stored)).toBe(shown);
});
