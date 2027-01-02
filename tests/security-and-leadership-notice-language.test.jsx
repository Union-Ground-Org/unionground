import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";

// #12331: the sign-in PIN, chapter leadership claim and mentor pairing notices
// are stored in the language they were sent in (private.notification_copy).
// The chapter and member names below hold words of the template on purpose:
// they are kept exactly as stored.
const chapter = "Night Shift $& {value} for Admin";
const member = "Rosa with Admin";
const pinNotYou = {
  en: "If you did not do this, remove the PIN in Settings and change your password.",
  es: "Si no fuiste tú, elimina el PIN en Ajustes y cambia tu contraseña.",
};

const fixtures = [
  {
    key: "security.member_pin_set",
    en: ["A sign-in PIN was added to your account", pinNotYou.en],
    es: ["Se agregó un PIN de inicio de sesión a tu cuenta", pinNotYou.es],
  },
  {
    key: "security.member_pin_changed",
    en: ["Your sign-in PIN was changed", pinNotYou.en],
    es: ["Se cambió tu PIN de inicio de sesión", pinNotYou.es],
  },
  {
    key: "security.member_pin_removed",
    en: ["Your sign-in PIN was removed", "You can no longer sign in with a PIN. You can set a new one in Settings."],
    es: ["Se eliminó tu PIN de inicio de sesión", "Ya no puedes iniciar sesión con un PIN. Puedes crear uno nuevo en Ajustes."],
  },
  {
    key: "security.member_pin_disabled",
    en: ["PIN sign-in was turned off for your account", "Accounts with a staff role sign in with a password or passkey. Your PIN was deleted."],
    es: ["Se desactivó el inicio de sesión con PIN para tu cuenta", "Las cuentas con un rol de personal inician sesión con contraseña o llave de acceso. Se eliminó tu PIN."],
  },
  {
    key: "governance.leadership_claim.submitted",
    en: ["Campaign leadership claim to review", `A worker claimed campaign admin for ${chapter} because its leaders have been inactive. It takes effect in 72 hours unless an organization admin rejects it under Admin, Governance.`],
    es: ["Solicitud de liderazgo de campaña por revisar", `Un trabajador solicitó ser administrador de la campaña ${chapter} porque sus líderes estuvieron inactivos. Entra en vigor en 72 horas salvo que un administrador de la organización la rechace en Administración, Gobernanza.`],
  },
  {
    key: "governance.leadership_claim.rejected",
    en: ["Campaign leadership claim not approved", `An organization admin rejected your claim to lead ${chapter}.`],
    es: ["Solicitud de liderazgo no aprobada", `Un administrador de la organización rechazó tu solicitud para dirigir ${chapter}.`],
  },
  {
    key: "governance.leadership_claim.granted",
    en: ["You are now a campaign admin", `Your claim to lead ${chapter} took effect. You now hold the campaign admin role.`],
    es: ["Ahora eres administrador de la campaña", `Tu solicitud para dirigir ${chapter} entró en vigor. Ahora tienes el rol de administrador de la campaña.`],
  },
  {
    key: "governance.leadership_claim.granted_admins",
    en: ["Campaign leadership claim took effect", `A worker became campaign admin of ${chapter} after the cooling-off window ended.`],
    es: ["Una solicitud de liderazgo entró en vigor", `Un trabajador pasó a ser administrador de la campaña ${chapter} al terminar el periodo de espera.`],
  },
  {
    key: "governance.leadership_claim.lapsed",
    en: ["Campaign leadership claim closed", `Your claim to lead ${chapter} did not take effect because the campaign no longer qualifies.`],
    es: ["Solicitud de liderazgo cerrada", `Tu solicitud para dirigir ${chapter} no entró en vigor porque la campaña ya no cumple las condiciones.`],
  },
  {
    key: "member.mentor_pairing",
    en: [`Pair ${member} with a mentor`, `${member} joined ${chapter}. Open Worker support, then Mentorship, to pair them with a mentor.`],
    es: [`Asigna un mentor a ${member}`, `${member} se unió a ${chapter}. Abre Apoyo para trabajadores y luego Mentoría para asignarle un mentor.`],
  },
];

function storedNotice(key, [title, body], kind = "general") {
  return { id: `${key}-${title}`, copy_key: key, kind, title, body, read_at: null };
}

function dialog(lang, row) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[row]} onOpenDestination={vi.fn()} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("website sign-in PIN, leadership claim and mentor pairing notices", () => {
  it.each(fixtures)("shows $key in the reader's language", ({ key, en, es }) => {
    const { rerender } = render(dialog("es", storedNotice(key, en)));
    expect(within(screen.getByText(es[0]).closest("article")).getByText(es[1])).toBeVisible();
    rerender(dialog("en", storedNotice(key, es)));
    expect(within(screen.getByText(en[0]).closest("article")).getByText(en[1])).toBeVisible();
  });

  it.each(fixtures)("keeps $key as stored when its kind, key or wording differs", ({ key, en }) => {
    const row = storedNotice(key, en);
    for (const other of [
      { ...row, kind: "tasks" },
      { ...row, copy_key: "cosign.approved" },
      { ...row, copy_key: null },
      { ...row, title: `${row.title} today` },
      { ...row, body: row.body.replace(/\.$/, "!") },
    ]) {
      expect(notificationPresentation(other, { lang: "es" })).toEqual({ title: other.title, body: other.body });
    }
  });

  it("keeps a chapter or member name that is blank or splits two ways", () => {
    const mentor = fixtures.at(-1);
    const rows = [
      storedNotice("governance.leadership_claim.rejected", ["Campaign leadership claim not approved", "An organization admin rejected your claim to lead   ."]),
      storedNotice("member.mentor_pairing", [mentor.en[0], `${member} joined  . Open Worker support, then Mentorship, to pair them with a mentor.`]),
      storedNotice("member.mentor_pairing", ["Pair Ana with a mentor", "Ana joined Night joined Shift. Open Worker support, then Mentorship, to pair them with a mentor."]),
    ];
    for (const row of rows) {
      expect(notificationPresentation(row, { lang: "es" })).toEqual({ title: row.title, body: row.body });
    }
  });

  // private.notification_copy still stores "Configuración" (#15684); the page
  // is called Ajustes, and a reader of English must still get English.
  it.each(fixtures.slice(0, 3))("reads a PIN notice stored with the page's old name: $key", ({ key, en, es }) => {
    const stored = storedNotice(key, [es[0], es[1].replace("Ajustes", "Configuración")]);
    expect(stored.body).toContain("Configuración");
    expect(notificationPresentation(stored, { lang: "en" })).toEqual({ title: en[0], body: en[1] });
    expect(notificationPresentation(stored, { lang: "es" })).toEqual({ title: es[0], body: es[1] });
  });
});
