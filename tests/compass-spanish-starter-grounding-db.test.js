// @vitest-environment node
// Ledger 1837: an English dictionary left common Spanish words in OR
// searches, so even a grievance-only guide could ground an overtime starter.
// Exercise the actual member role, article publication gates and page catalogue.
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { DEFAULT_SUGGESTED_QUESTIONS } from "../src/features/compass/suggestedQuestions.js";
import { compassPageSuggestions } from "../src/features/compass/pageSuggestions.js";
import { compassMemberStartersCatalogueSpanish } from "../src/lib/i18n/locales/es/namespaces/compassMemberStarters.js";

const n = (suffix) => `50901837-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
const ID = { org: n(1), member: n(101), doc: n(5001), article: n(5002) };
const SESSION = `50901837-0000-4000-8000-9${ID.member.slice(-11)}`;
const CHAPTER = "kb-spanish-grounding-proof-harbor";

const EN_STARTERS = DEFAULT_SUGGESTED_QUESTIONS.member;
const ES_STARTERS = [1, 2, 3, 4, 5, 6].map((idx) => compassMemberStartersCatalogueSpanish[`compass.suggested.member.${idx}`]);

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("Compass Spanish starter grounding and stopword handling (ledger 1837)", () => {
  let db;

  async function searchAsMember(query, limit = 4) {
    await db.query("savepoint kb_search");
    try {
      const claims = { sub: ID.member, role: "authenticated", session_id: SESSION, aal: "aal2" };
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      await db.query("set local role authenticated");
      const { rows } = await db.query("select * from public.search_member_kb($1, $2)", [query, limit]);
      await db.query("reset role");
      await db.query("release savepoint kb_search");
      return rows;
    } catch (error) {
      await db.query("rollback to savepoint kb_search");
      await db.query("reset role");
      throw error;
    }
  }

  beforeAll(async () => {
    db = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "compass-spanish-starter-grounding-proof",
    });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    await db.query("insert into auth.users(id, email, email_confirmed_at) values ($1, 'kb-es-proof@example.invalid', now())", [ID.member]);
    await db.query("insert into auth.sessions(id, user_id, created_at, updated_at, aal) values ($1, $2, now(), now(), 'aal2')", [SESSION, ID.member]);
    await db.query("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) values (gen_random_uuid(), $1, 'KB ES proof', 'totp', 'verified', now(), now())", [ID.member]);
    await db.query("insert into public.organizations(id, slug, name, created_by) values ($1, 'kb-es-proof-harbor', 'Fictional Harbor Local', $2)", [ID.org, ID.member]);
    await db.query("insert into public.chapters(id, name, slug, organization_id, is_default, order_index) values ($1, 'Harbor Main', $1, $2, false, 9994)", [CHAPTER, ID.org]);
    await db.query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [ID.org, ID.member]);
    await db.query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [ID.member, CHAPTER]);
    await db.query("update public.member_profiles set chapter_id = $2 where id = $1", [ID.member, CHAPTER]);
    // Bilingual issue and disciplinary-rights chapter document with normal
    // Spanish prose containing 'el', 'la', 'las', 'sobre', 'qué', 'cómo', 'una',
    // 'para', 'de' — and NO contract/overtime terms. Set JWT claims so
    // stamp_product_identity() binds chapter_id and created_by.
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ID.member, role: "authenticated", session_id: SESSION, aal: "aal2" })]);
    await db.query(
      `insert into public.chapter_documents(id, chapter_id, title, document_type, summary, body, visibility, status, created_by)
       values ($1, $2, 'Issue & Rights Guide / Guía de asuntos y derechos', 'policy',
         'How to raise an issue and prepare for a disciplinary meeting. Guía sobre cómo plantear un asunto y responder a un aviso disciplinario en una reunión.',
         'Use this guide when raising an issue or preparing for a disciplinary notice. La guía dice cómo plantear un asunto. Esta guía explica el proceso para plantear un asunto sobre un aviso disciplinario en las reuniones de la campaña, qué pasos seguir y cómo documentar los hechos.',
         'chapter', 'published', $3)`,
      [ID.doc, CHAPTER, ID.member],
    );
    await db.query("select set_config('request.jwt.claims', '{}', true)");
  }, 60_000);

  beforeEach(async () => { await db.query("savepoint proof_case"); });
  afterEach(async () => { await db.query("rollback to savepoint proof_case"); });
  afterAll(async () => {
    if (db) {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });

  async function seedArticle(body) {
    await db.query(`
      insert into public.member_kb_articles
        (id, slug, kind, title, article_ref, body, keywords, order_index, chapter_id, status,
         is_sample, version, created_by, updated_by, verified_by, verified_at, content_origin)
      values ($1, 'kb-lexical-proof', 'contract', 'Article 9', 'Article 9', $2, '{}', 1, $3,
              'published', false, 1, $4, $4, $4, now(), 'authored')
    `, [n(5003), body, CHAPTER, ID.member]);
  }

  it("only browses eligible articles on blank input, not a question stripped of its terms", async () => {
    await seedArticle("Parking permits are available at the garage.");
    for (const prompt of [null, "", "   "]) {
      expect((await searchAsMember(prompt)).map((r) => r.source_id)).toContain("kb:kb-lexical-proof");
    }
    for (const prompt of ["¿Cómo?", "¿Qué es?", "¿Qué?", "¿Qué dice?", "the", "???"]) {
      expect(await searchAsMember(prompt), prompt).toEqual([]);
    }
  });

  it.each([
    ["Pay?", "The pay chart lists hourly rates by job grade.", true],
    ["Dues?", "The dues calculator shows the amount deducted each month.", true],
    ["Where can I see sample ballots?", "A sample ballot appears on the last page of the election booklet.", true],
    ["How do I appeal?", "Appeals begin with a written request to the review panel.", true],
    ["How do I claim overtime?", "This grievance guide explains how to file a complaint and track its progress.", false],
    ["Where can I get a parking permit?", "You can get a replacement meal voucher at the cafeteria counter.", false],
    ["When is the safety drill?", "The annual budget is published in June.", false],
    ["Bus?", "The library catalog lists books by subject.", false],
    ["¿Dónde puedo consultar mis recibos?", "Cada recibo está disponible en la carpeta de nómina.", true],
    ["¿Quién revisa las solicitudes?", "El comité de becas evalúa cada solicitud.", true],
    ["¿Cómo puedo reservar una sala?", "Para reservar una sala, elige una fecha en el calendario y confirma el horario.", true],
    ["¿Cuándo se publican los turnos?", "La cartelera muestra el turno de cada equipo los viernes.", true],
    ["¿Cómo puedo cobrar las horas extra?", "La guía de quejas explica cómo presentar una reclamación y seguir su trámite.", false],
    ["¿Dónde puedo recoger el uniforme?", "El folleto explica dónde puedo estacionar la bicicleta.", false],
    ["¿Qué tengo que hacer para cambiar mis vacaciones?", "La ficha explica qué tengo que hacer para activar la tarjeta del comedor.", false],
    ["¿Hay transporte para los fines de semana?", "Hay casilleros para los libros de la biblioteca.", false],
  ])("matches the article by topic, not question scaffolding: %s", async (prompt, body, expected) => {
    await seedArticle(body);
    const rows = await searchAsMember(prompt);
    expect(rows.some((r) => r.source_id === "kb:kb-lexical-proof")).toBe(expected);
  });

  // The built-in guides can answer too, so this looks at the campaign's own
  // document: it comes first whenever it shares a topic with the question, and a
  // question it shares only small words with ("cómo", "sobre", "para") misses it.
  it("finds the campaign's document for the Rights starters it covers, in English and Spanish, and for no other", async () => {
    const answered = async (questions) => {
      const found = [];
      for (const question of questions) if ((await searchAsMember(question))[0]?.source_id === `doc:${ID.doc}`) found.push(question);
      return found;
    };
    const enRights = compassPageSuggestions(EN_STARTERS, "rights");
    const esRights = compassPageSuggestions(ES_STARTERS, "rights");
    expect(enRights).toHaveLength(5);
    expect(esRights).toHaveLength(5);

    expect(await answered(enRights)).toEqual([
      "What are my organizing rights if I'm called into a meeting with a manager?",
      "How do I raise an issue?",
      "What should I do if I get a disciplinary notice?",
    ]);
    expect(await answered(esRights)).toEqual([
      "¿Cuáles son mis derechos de organización si me llaman a una reunión con un gerente?",
      "¿Cómo planteo un asunto?",
      "¿Qué debo hacer si recibo un aviso disciplinario?",
    ]);
  });


  it("does not ground Spanish steward starter on 'cómo' alone when no steward document exists", async () => {
    const rows = await searchAsMember("¿Cómo encuentro a mi delegado?", 4);
    expect(rows).toEqual([]);
  });

  it("grounds Spanish overtime and unaccented Spanish queries when a Spanish overtime document exists", async () => {
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ID.member, role: "authenticated", session_id: SESSION, aal: "aal2" })]);
    await db.query(
      `insert into public.chapter_documents(id, chapter_id, title, document_type, summary, body, visibility, status, created_by)
       values ($1, $2, 'Artículo 7 — Horas extra', 'policy',
         'Reglas del contrato sobre horas extra obligatorias y rotación por antigüedad.',
         'El contrato establece el pago de horas extra al tiempo y medio después de ocho horas diarias.',
         'chapter', 'published', $3)`,
      [ID.article, CHAPTER, ID.member],
    );
    await db.query("select set_config('request.jwt.claims', '{}', true)");
    const accented = await searchAsMember("¿Qué dice el contrato sobre las horas extra?", 4);
    expect(accented.map((r) => r.source_id)).toContain(`doc:${ID.article}`);
    const unaccented = await searchAsMember("que dice el contrato sobre las horas extra", 4);
    expect(unaccented.map((r) => r.source_id)).toContain(`doc:${ID.article}`);
  });
});
