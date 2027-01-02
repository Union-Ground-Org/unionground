// @vitest-environment node
import { expect, it } from "vitest";
import { templateFor } from "../api/notifications-dispatch.js";
import { loadMigrationSql } from "./helpers/migration.js";
import { offlinePostgres, postgresBin } from "./tamarack-postgres-helper.mjs";

it.skipIf(!postgresBin)("describes the scheduled reminder in both languages without changing receipts", async () => {
  const original = loadMigrationSql("20260812203100");
  const tuples = original.match(/^ {2}\('workload\.(?:receipt|reminder)',.*\)(?=,?$)/gm).map((line) => line.replace(/,$/, ""));
  const db = await offlinePostgres();
  try {
    await db.client.query(`
      create schema private;
      create table private.notification_copy (
        key text not null, lang text not null, title text not null, body text not null,
        primary key (key, lang)
      );
      insert into private.notification_copy values ${tuples.join(",\n")};
    `);
    const read = async () => (await db.client.query("select key, lang, title, body from private.notification_copy order by key, lang")).rows;
    const before = await read();
    const migration = loadMigrationSql("20261128234846");
    await db.client.query(migration);
    const after = await read();

    expect(after.map(({ key, lang, title }) => ({ key, lang, title })))
      .toEqual(before.map(({ key, lang, title }) => ({ key, lang, title })));
    expect(after.filter(({ key }) => key === "workload.receipt")).toEqual(before.filter(({ key }) => key === "workload.receipt"));
    const reminders = after.filter(({ key }) => key === "workload.reminder");
    expect(reminders.map(({ body }) => body)).toEqual([
      "You scheduled this reminder to log your workload. Open Workload log to add an entry.",
      "Programaste este recordatorio para registrar tu carga de trabajo. Abre Registro de carga para añadir una entrada.",
    ]);
    // The email says it in this edition's words.
    expect(reminders.map(({ lang }) => templateFor("workload", lang, { event: "reminder", receiptCode: null }))).toEqual([
      { subject: "Workplace log reminder", body: "You scheduled this reminder to update your workplace log. Open the workplace log to add an entry." },
      { subject: "Recordatorio del registro del lugar de trabajo", body: "Programaste este recordatorio para actualizar tu registro del centro de trabajo. Ábrelo para añadir una entrada." },
    ]);
    await db.client.query(migration);
    expect(await read()).toEqual(after);
  } finally {
    await db.close();
  }
}, 120_000);
