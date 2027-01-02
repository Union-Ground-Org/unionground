// What the database stores for a vote notice now, and the words it stored
// before. A reader sees the present words whichever were stored.
const BALLOT_NOTICES = [
  {
    key: "vote.opened",
    en: ["Voting is open", "A new vote is open. Open Voting to cast your vote."],
    es: ["La votación está abierta", "Hay una nueva votación abierta. Abre Votaciones para emitir tu voto."],
    before: [["Voting is open", "A new ballot is open for your vote. Open Voice to cast it."]],
  },
  {
    key: "vote.closing",
    en: ["Voting closes soon", "A vote you can take part in closes within a day. Open Voting to cast your vote."],
    es: ["La votación cierra pronto", "Una votación en la que puedes participar cierra en menos de un día. Abre Votaciones para emitir tu voto."],
    before: [["Voting closes soon", "A ballot you can vote in closes within a day. Open Voice to cast your vote."]],
  },
  {
    key: "vote.results",
    en: ["Vote results are in", "Results are available for a recent vote. Open Voting to see them."],
    es: ["Resultados de la votación", "Ya están los resultados de una votación reciente. Abre Votaciones para verlos."],
    before: [["Ballot results are in", "Results are available for a recent ballot. Open Voice to see them."]],
  },
];

const voiceBody = (body) => body.replace("Open Voting", "Open Voice").replace("Abre Votaciones", "Abre Voz");
const votingBody = (body) => body.replace("Open Voice", "Open Voting").replace("Abre Voz", "Abre Votaciones");

export function ballotNoticePresentation({ kind, copy_key: key, title, body, openBallotNotice }, lang) {
  if (kind !== "votes" || typeof title !== "string") return null;
  for (const notice of BALLOT_NOTICES) {
    if (key != null && key !== notice.key) continue;
    for (const [stored, own] of [[notice.en, "en"], [notice.es, "es"], ...notice.before.map((words) => [words, "en"])]) {
      const [storedTitle, storedBody] = stored;
      // Older unkeyed rows used Voice. Keyed rows may already name Voting.
      if (body !== voiceBody(storedBody) && (key == null || body !== votingBody(storedBody))) continue;
      // The ballot projection appends a readable ballot name. Keep it verbatim.
      const namedBallot = key === notice.key && openBallotNotice === true && title.startsWith(`${storedTitle} · `);
      if (title !== storedTitle && !namedBallot) continue;
      const [displayTitle, displayBody] = notice[lang === "en" || lang === "es" ? lang : own];
      return { title: displayTitle + title.slice(storedTitle.length), body: displayBody };
    }
  }
  return null;
}
