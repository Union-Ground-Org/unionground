import { evidencePackLimits } from '../../../../src/features/payProofLog/evidencePack.js';

const { maxEntries, maxMiB } = evidencePackLimits;

export function evidencePackCopy(lang: 'en' | 'es') {
  return lang === 'es' ? {
    title: 'Paquete de pruebas',
    help: `Elige hasta ${maxEntries} entradas. El ZIP (máximo ${maxMiB} MiB) incluye una cronología en PDF, tu nombre, detalles privados, datos de testigos y archivos. Registramos la exportación. Solo tú decides con quién compartir la copia.`,
    choose: 'Elige al menos una entrada.',
    size: 'El paquete supera el límite. Elige menos entradas.',
    access: 'No se pudo verificar tu acceso o la selección cambió. Vuelve a abrir el registro y revisa las entradas.',
    file: 'No se pudo leer un archivo. Comprueba tu conexión y vuelve a intentarlo.',
    timeout: 'La descarga de un archivo tardó demasiado. Conservamos tu selección. Comprueba tu conexión y vuelve a intentarlo.',
    prepare: 'No se pudo preparar el paquete. Revisa tu conexión y vuelve a intentarlo.',
    share: 'No se pudo abrir el menú para compartir. Revisa las opciones de tu dispositivo e inténtalo de nuevo.',
    cleanup: 'No se pudo borrar la copia temporal. Cierra la sesión para volver a intentar borrarla.',
    working: 'Preparando el paquete…',
    send: 'Guardar o compartir ZIP',
    selected: 'Entradas elegidas',
    files: 'Archivos',
  } : {
    title: 'Evidence pack',
    help: `Choose up to ${maxEntries} entries. The ZIP (${maxMiB} MiB maximum) includes a PDF timeline, your name, private details, witness contacts and files. We record the export. You decide who gets a copy.`,
    choose: 'Choose at least one entry.',
    size: 'The pack exceeds the limit. Choose fewer entries.',
    access: 'We couldn’t verify access or your selection changed. Reopen the log and check your entries.',
    file: 'A file couldn’t be read. Check your connection and try again.',
    timeout: 'A file took too long to download. Your entries are still selected. Check your connection and try again.',
    prepare: 'The pack couldn’t be prepared. Check your connection and try again.',
    share: 'The share menu couldn’t open. Check your device’s sharing options and try again.',
    cleanup: 'The temporary copy couldn’t be removed. Sign out to try clearing it again.',
    working: 'Preparing the pack…',
    send: 'Save or share ZIP',
    selected: 'Selected entries',
    files: 'Files',
  };
}
