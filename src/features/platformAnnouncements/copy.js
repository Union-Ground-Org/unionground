const en = {
  title: "Union Ground updates", notice: "Receive Union Ground product updates in your organization's workspace. Workers can hide these updates. Union Ground sees your organization's follow status, not worker lists or reading activity. Your Admin can stop following at any time.",
  empty: "No product updates to show.", hidden: "Product updates are hidden for you.", refresh: "Refresh updates", older: "Older updates", newest: "Newest updates",
  backgrounded: "Updates are hidden while this window is in the background.",
  hide: "Hide these updates", undo: "Show these updates", loading: "Loading updates…", unavailable: "Updates are unavailable. Refresh to try again.", expired: "Refresh to check for current updates.",
  settings: "Organization product updates", following: "Your organization is following product updates.", stopped: "Your organization is not following product updates.",
  follow: "Follow product updates", revoke: "Stop following", confirm: "Stop following for everyone in your organization? Previous updates will no longer be available and new deliveries will stop.",
  yes: "Stop following for everyone", cancel: "Cancel", saved: "Preference saved.", publisher: "Publish product updates", draft: "New update", titleEn: "English title", titleEs: "Spanish title", bodyEn: "English body", bodyEs: "Spanish body", save: "Save draft", review: "Review", publish: "Publish", withdraw: "Withdraw", edit: "Edit draft", correct: "Create correction",
  expires: "Expires (Eastern time)", // fixed-zone: label for the platform publisher's operator clock
  expiryInvalid: "Enter a valid Eastern date and time. If clocks skip that time, choose another.", // fixed-zone: advice for the platform publisher's operator clock
  reviewNotice: "I reviewed both languages. This contains product information only, with no worker, issue or private-message information.",
  reviewBlocked: "Check the review statement above to enable Review.",
  draftSaved: "Draft saved.",
  draftSavedRefreshFailed: "Draft saved, but the workspace did not refresh. Select Newest updates before making another change.",
  writeRefreshFailed: "The change went through, but the workspace did not refresh. Select Newest updates before making another change.",
  publisherRefused: { save: "The draft was not saved.", review: "The update was not marked as reviewed.", publish: "The update was not published.", withdraw: "The update was not withdrawn." },
  publisherUnconfirmed: { save: "We could not confirm that the draft was saved.", review: "We could not confirm that the update was marked as reviewed.", publish: "We could not confirm that the update was published.", withdraw: "We could not confirm that the update was withdrawn." },
  publisherReasons: {
    expiry: "Choose an expiration date and time in the future.",
    invalid: "Check that both titles and messages are filled in and within the field limits.",
    changed: "It may have changed or expired. Select Newest updates before trying again.",
    denied: "This update is unavailable to change, or your account does not have permission.",
    unconfirmed: "Select Newest updates to check before trying again.",
  },
  posts: "Editorial workspace", audit: "Publishing audit", moreAudit: "Older audit events", followers: "Organization follow status", moreFollowers: "More organizations", morePosts: "More posts", noPosts: "No posts yet.",
  draftState: "Draft", reviewedState: "Reviewed", publishedState: "Published", withdrawnState: "Withdrawn", active: "Following", revoked: "Not following", hideLocal: "Hide for this organization",
};
const es = {
  title: "Novedades de Union Ground", notice: "Recibe novedades del producto Union Ground en el espacio de trabajo de tu organización. Cada persona puede ocultarlas. Union Ground ve si tu organización sigue las novedades, no las listas de trabajadores ni su actividad de lectura. Quien sea Administrador/a de tu organización puede dejar de seguirlas en cualquier momento.",
  empty: "No hay novedades del producto.", hidden: "Has ocultado las novedades del producto.", refresh: "Actualizar novedades", older: "Novedades anteriores", newest: "Novedades recientes",
  backgrounded: "Las novedades se ocultan mientras esta ventana está en segundo plano.",
  hide: "Ocultar estas novedades", undo: "Mostrar estas novedades", loading: "Cargando novedades…", unavailable: "Las novedades no están disponibles. Actualiza para volver a intentar.", expired: "Actualiza para consultar las novedades actuales.",
  settings: "Novedades para la organización", following: "Tu organización sigue las novedades del producto.", stopped: "Tu organización no sigue las novedades del producto.",
  follow: "Seguir las novedades del producto", revoke: "Dejar de seguir", confirm: "¿Dejar de seguir para toda la organización? Las novedades anteriores ya no estarán disponibles y no se recibirán nuevas entregas.",
  yes: "Dejar de seguir para todos", cancel: "Cancelar", saved: "Preferencia guardada.", publisher: "Publicar novedades del producto", draft: "Nueva novedad", titleEn: "Título en inglés", titleEs: "Título en español", bodyEn: "Texto en inglés", bodyEs: "Texto en español", save: "Guardar borrador", review: "Revisar", publish: "Publicar", withdraw: "Retirar", edit: "Editar borrador", correct: "Crear corrección",
  expires: "Vence (hora del Este)",
  expiryInvalid: "Ingresa una fecha y hora válidas en la hora del Este. Si el cambio de horario omite esa hora, elige otra.",
  reviewNotice: "He revisado ambos idiomas. Solo contiene información del producto, sin información sobre trabajadores, asuntos ni mensajes privados.",
  reviewBlocked: "Marca la declaración de revisión de arriba para habilitar Revisar.",
  draftSaved: "Borrador guardado.",
  draftSavedRefreshFailed: "Se guardó el borrador, pero no se actualizó el espacio de trabajo. Selecciona Novedades recientes antes de hacer otro cambio.",
  writeRefreshFailed: "Se aplicó el cambio, pero no se actualizó el espacio de trabajo. Selecciona Novedades recientes antes de hacer otro cambio.",
  publisherRefused: { save: "No se guardó el borrador.", review: "No se marcó la novedad como revisada.", publish: "No se publicó la novedad.", withdraw: "No se retiró la novedad." },
  publisherUnconfirmed: { save: "No pudimos confirmar que se guardó el borrador.", review: "No pudimos confirmar que se marcó la novedad como revisada.", publish: "No pudimos confirmar que se publicó la novedad.", withdraw: "No pudimos confirmar que se retiró la novedad." },
  publisherReasons: {
    expiry: "Elige una fecha y hora de vencimiento futuras.",
    invalid: "Comprueba que los dos títulos y textos estén completos y dentro de los límites.",
    changed: "Es posible que haya cambiado o vencido. Selecciona Novedades recientes antes de volver a intentarlo.",
    denied: "No se puede modificar esta novedad o tu cuenta no tiene permiso.",
    unconfirmed: "Selecciona Novedades recientes para comprobarlo antes de volver a intentarlo.",
  },
  posts: "Espacio editorial", audit: "Historial de publicación", moreAudit: "Registros de auditoría anteriores", followers: "Estado de seguimiento de organizaciones", moreFollowers: "Más organizaciones", morePosts: "Más publicaciones", noPosts: "Aún no hay publicaciones.",
  draftState: "Borrador", reviewedState: "Revisado", publishedState: "Publicado", withdrawnState: "Retirado", active: "Sigue novedades", revoked: "No sigue novedades", hideLocal: "Ocultar para esta organización",
};
export const announcementCopy = locale => locale === "es" ? es : en;
// Record #9465 (W7-26): a hide that did not save is not "updates are unavailable".
en.saveFailed = "Your choice was not saved. Try again.";
es.saveFailed = "No se guardó tu elección. Vuelve a intentarlo.";
// #9469: a Follow whose answer and re-read were both lost.
en.followUnconfirmed = "We could not confirm whether your choice was saved. Check the follow status before you try again.";
es.followUnconfirmed = "No pudimos confirmar si se guardó tu elección. Revisa el estado de seguimiento antes de volver a intentarlo.";
en.checkFollow = "Check follow status";
es.checkFollow = "Revisar el estado de seguimiento";
