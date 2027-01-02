import { lookup } from '../../../../src/lib/i18n/runtime.js';

// The words for a save that met a colleague's change. They are the website's
// (src/lib/i18n/sharedFormEdit.js). Metro includes every key of an imported
// catalogue, so the phone keeps only the lines it shows.
const messages = {
  en: {
    fieldName: "“{field}”",
    clash: "Someone else changed “{field}” while you had this open. It is now “{now}”. Your version is still here and is not saved. If you save it, it replaces theirs.",
    clashBlank: "Someone else changed “{field}” while you had this open. It is now blank. Your version is still here and is not saved. If you save it, it replaces theirs.",
    clashLong: "Someone else changed “{field}” while you had this open. Your version is still here and is not saved. If you save it, it replaces theirs.",
    keptOne: "Someone else changed {fields} while you had this open. That change was kept.",
    kept: "Someone else changed {fields} while you had this open. Those changes were kept.",
    changed: "Nothing was saved, because someone else changed this first. Check it and save again.",
    unchecked: "We couldn't check what is saved now, so nothing was saved. Try again.",
  },
  es: {
    fieldName: "«{field}»",
    clash: "Otra persona cambió «{field}» mientras tenías esto abierto. Ahora es «{now}». Tu versión sigue aquí y no está guardada. Si la guardas, reemplaza la suya.",
    clashBlank: "Otra persona cambió «{field}» mientras tenías esto abierto. Ahora está en blanco. Tu versión sigue aquí y no está guardada. Si la guardas, reemplaza la suya.",
    clashLong: "Otra persona cambió «{field}» mientras tenías esto abierto. Tu versión sigue aquí y no está guardada. Si la guardas, reemplaza la suya.",
    keptOne: "Otra persona cambió {fields} mientras tenías esto abierto. Ese cambio se conservó.",
    kept: "Otra persona cambió {fields} mientras tenías esto abierto. Esos cambios se conservaron.",
    changed: "No se guardó nada, porque otra persona cambió esto antes. Revísalo y guarda de nuevo.",
    unchecked: "No pudimos comprobar lo que está guardado ahora, así que no se guardó nada. Inténtalo de nuevo.",
  },
};
export const storedEditText = (language: 'en' | 'es', key: keyof typeof messages.en, vars?: Record<string, string>): string =>
  lookup(messages, language, key, vars);
