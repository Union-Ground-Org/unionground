// @vitest-environment node
// Deleting an account takes the name off a person's posts in campaign threads;
// it stays on issues, issue history and nominations, and people are told so
// before they delete. This edition publishes no retention schedule or deletion
// instructions yet, so the deletion dialog is the one place that says it.
import { describe, expect, it } from "vitest";
import "../src/lib/i18n/allLanguages.js";
import { catalogue } from "../src/lib/i18n.js";

const SAYS = {
  en: {
    retained: [/name is removed from your posts in campaign threads/u, /stays on issues you handled for other workers and in their history/u, /issue forms you were asked to co-sign, with your email/u, /ballots that name you/u, /removing an officer/u,
      /can also stay in notifications other workers received and in what other people wrote/u, /Direct messages you sent as a committee member, officer or staff member stay/u],
    warning: [/permanently deletes your Union Ground account/u, /private issues, the forms you filed/u, /direct messages you wrote as a worker with the replies/u],
    preserved: /^If a preservation order covers a conversation, it stays without your name\.$/u,
    told: [/by name, that you deleted your account/u, /leaves that notice after 30 days/u],
  },
  es: {
    retained: [/nombre se quita de tus publicaciones en los hilos de la campaña/u, /Queda en los asuntos que atendiste para otros trabajadores y en el historial/u, /se te pidió cofirmar, con tu correo/u, /votaciones que te nombran/u, /votación para destituir/u,
      /puede quedar en notificaciones que recibieron otros trabajadores y en lo que escribieron otras personas/u, /mensajes directos que enviaste como miembro del comité, dirigente o parte del personal quedan/u],
    warning: [/elimina permanentemente tu cuenta de Union Ground/u, /asuntos privados, los formularios que presentaste/u, /mensajes directos que escribiste como trabajador con las respuestas/u],
    preserved: /^Si una orden de conservación abarca una conversación, esta queda sin tu nombre\.$/u,
    told: [/de que eliminaste tu cuenta, con tu nombre/u, /se quita de ese aviso después de 30 días/u],
  },
};

describe.each(Object.entries(SAYS))("what the deletion dialog says before a person deletes (%s)", (lang, says) => {
  const text = (key) => catalogue[lang][`hub.lifecycle.${key}`];

  it("names every place where the name stays and where it is removed", () => {
    for (const words of says.retained) expect(text("deleteRetained")).toMatch(words);
  });

  it("names what goes with the account, the person's own issues, forms and messages included", () => {
    for (const words of says.warning) expect(text("deleteWarning")).toMatch(words);
  });

  it("says what a preservation order keeps, and who may be told and for how long", () => {
    expect(text("deletePreserved")).toMatch(says.preserved);
    for (const words of says.told) expect(text("deleteLeadersTold")).toMatch(words);
  });
});
