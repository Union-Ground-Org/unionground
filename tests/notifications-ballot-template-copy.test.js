// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { offlinePostgres, postgresBin } from "./tamarack-postgres-helper.mjs";

const readMigration = (name) => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
const seed = readMigration("20260809020000_notifications_wave.sql");
const migration = readMigration("20261128234144_ballot_notices_name_voting.sql");
const ballotCopy = seed.match(/^ {2}\('vote\.(?:opened|closing|results)',.*\)(?=,$)/gm).join(",\n");

it.skipIf(!postgresBin)("updates both languages of ballot templates without touching other notices", async () => {
  const db = await offlinePostgres();
  try {
    await db.client.query(`
      create schema private;
      create table private.notification_copy (
        key text not null, lang text not null, title text not null, body text not null,
        primary key (key, lang)
      );
      insert into private.notification_copy values ${ballotCopy},
        ('outside', 'en', 'Member post', 'Open Voice to see them.'),
        ('outside', 'es', 'Aviso de miembro', 'Abre Voz para verlos.');
    `);
    const read = async () => (await db.client.query("select * from private.notification_copy order by key, lang")).rows;
    const before = await read();
    await db.client.query(migration);
    const after = await read();
    expect(after.map(({ key, lang, title }) => ({ key, lang, title })))
      .toEqual(before.map(({ key, lang, title }) => ({ key, lang, title })));
    expect(after.map(({ body }) => body)).toEqual([
      "Open Voice to see them.",
      "Abre Voz para verlos.",
      "A ballot you can vote in closes within a day. Open Voting to cast your vote.",
      "Una votación en la que puedes participar cierra en menos de un día. Abre Votaciones para emitir tu voto.",
      "A new ballot is open for your vote. Open Voting to cast it.",
      "Hay una nueva votación abierta. Abre Votaciones para emitir tu voto.",
      "Results are available for a recent ballot. Open Voting to see them.",
      "Ya están los resultados de una votación reciente. Abre Votaciones para verlos.",
    ]);
    await db.client.query(migration);
    expect(await read()).toEqual(after);
  } finally {
    await db.close();
  }
}, 120_000);
