-- BUG-UNIONGROUND-HELD-RIGHTS-AND-PAY-FEATURES-FIXES-BEFORE-RELEASE-20261223
-- (#15633): repairs owed before the held filing-deadline switch opens.
--  1. A row a person reopened keeps out of the automatic retirement only when
--     the writer itself had waived it, so a reopened deadline no longer leaves
--     a member with two states' deadlines (#15420 r8o1).
--  2. Every look at a deadline's history goes through its case, on the index
--     that is already there (#15420 r5o1, r8o2).
--  3. "Keep waived" is recorded and honored (#15420 r3o3).
--  4. A missed row comes back when a corrected incident date reopens its
--     window (#14385 r12o2); rows of a claim the case no longer makes are
--     retired, also when they are extended or missed and when the case has no
--     incident date (r4o3); a member can clear the saved state (r4o4).
--  5. The strength suggestion no longer takes a statutory window for the
--     grievance's own deadline (#14385 r11o1).
--  6. Filing windows follow the texts read on December 23, 2026: Texas cites
--     the statute, nine states' court deadlines are no longer also shown as
--     the agency's own (the court row keeps a date), retaliation rows whose
--     period is for a lawsuit name the court, rows whose law states no period
--     become not verified, and rows whose text was read gain it. Mirrors
--     data/reference/labor-rights/filing-jurisdictions.json.
-- Signatures and grants are unchanged. features.cases.wage_claim_deadlines
-- stays held (release_at = 'infinity'). No index, table or trigger changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '90s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

do $guard$
declare changed text;
begin
  select expected.signature into changed
  from (values
    ('private.casework_upsert_wage_filing_deadlines_for_case(uuid,text,boolean,uuid)', 'b725ed5c45befa35c859042dc0eb1114'),
    ('private.casework_sync_wage_filing_deadlines_sweep(integer)', '5684ab283be6b5ac5a1ef89c5e54fab2'),
    ('public.casework_set_deadline_status(uuid,text)', '7e898011ccd0500044843d923f69608d'),
    ('public.casework_suggest_case_strength(uuid,text)', '1a86fbefc03d623693f57cbddf37364d'),
    ('public.get_case_filing_windows(uuid,text)', '145c98460c700a4a96cb553ed7272126')
  ) expected(signature, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5
  limit 1;
  if changed is not null then
    raise exception 'Unreviewed filing deadline predecessor: %', changed using errcode = '55000';
  end if;
  if (select count(*) from private.reference_filing_windows w
      join (values
      ('TX', 'wage_agency', 'prov-e18b18a78beaae8489e1d157e23ead8b3f305acec32fd4f55385f621ab4db54f'),
      ('TX', 'fair_employment', 'prov-da38961af03169a91fc8e433d53930c60515be64ff0a0f340ba382e469cfa1c7'),
      ('WY', 'wage_agency', 'prov-38e3cf5b42d5da274533893342c344c1886e00b0caea81e0782745d491ccee4c'),
      ('CO', 'wage_agency', 'prov-8bcf916ced549664aa40b6e3d12db481d32ab9747f1fd01aafad25f9d826052f'),
      ('DE', 'wage_agency', 'prov-60323d72a1e0d637202f908b203145cd9ed21a11f84ee31234f104458e77e82e'),
      ('MA', 'wage_agency', 'prov-6af28087e166b2932db08ca561c65eb8ef800ab8c2cc564899eea4191753bb72'),
      ('MN', 'wage_agency', 'prov-83c2532af1deadea7c6fb7e37a150a89df88e2d00afe1404e0e68a37f1e37442'),
      ('NC', 'wage_agency', 'prov-f6b2375c14a7a80d6246356e3db706030e5c14c18d61f1078d3c0aadb7d99447'),
      ('OH', 'wage_agency', 'prov-38379b5cdaebe33c017968a2bf6ee3682dd43a1386e2fd535549f8da42022cca'),
      ('OR', 'wage_agency', 'prov-e3d1ac249358643787c2cd6868f03fcab630426400919f791da82fae6fc0ab09'),
      ('RI', 'wage_agency', 'prov-b2a05eca267e35440da35085275b37f3c24594d10f60d0f2b58a352499730c4d'),
      ('SD', 'wage_agency', 'prov-be07d7983fd8c264b2f9a34c309dbc52021cde53f903a6ce38d0f7d738258cf2'),
      ('VA', 'wage_agency', 'prov-4ac76433218c5c6798ced13ebc190658940abffc767c776d2773846f93958975'),
      ('ID', 'labor_retaliation', 'prov-409dc07434a6fe9575753890d7341edbf14756ed49f64ade8862669733c6eff5'),
      ('NH', 'labor_retaliation', 'prov-0ce369a9f5c4546e82e896cc7a5dddb7de2113833ecd5bc99f1ea30954120cf8'),
      ('CO', 'labor_retaliation', 'prov-d037e833483e469caa344ecdc097235ea6586dfcdb82063cc7a2811c0d11d94a'),
      ('AZ', 'labor_retaliation', 'prov-6dc0d577de5f79cc0356a4122f5a20d986dc9900b6ce42a685f1c1e43a73200f'),
      ('MA', 'labor_retaliation', 'prov-a80bed92b0bb27824437659a0e9414123e71ae51d9f7e377fe122e13c5f26528'),
      ('NM', 'wage_agency', 'prov-6b93981a429175e24d75eb51fa96953f50f41f32bbd06e5e6e55348a41a1bf40'),
      ('NM', 'wage_court', 'prov-4f7d6689dffa6e09a036c92084f918fe7f3e8387c10cc1a43fa27f5171b1f6a0'),
      ('NM', 'labor_retaliation', 'prov-09a1f6e804fcd2053d38e05ce94d2e9ec1678ac02088f9603147a88fa7263710'),
      ('NY', 'labor_retaliation', 'prov-9fbfd0d329d94c07abe0fbd5f43321980612c1209f6c0ef983ff44a052f1e9fc'),
      ('MI', 'fair_employment', 'prov-30a2ae2ccc885b70bed0f7601f013e5c07f535beae0b088a8ce580183ecefc00'),
      ('NJ', 'fair_employment', 'prov-a415589aee82edb46e171cbdd976b239d326df79ffb43f77fdfca55942a4d750'),
      ('NM', 'fair_employment', 'prov-9232b02567b9ded10bdd247116923a30dc6f9b22bbe32c604142ef055cc39365'),
      ('TN', 'fair_employment', 'prov-1f126ad8ea1dfa52d76d1bd3dca980c2f1a837b6e0d75c1a7c11a4361a12eeab'),
      ('WI', 'fair_employment', 'prov-f8df712d5a397197f6759fc767b05f43c4687d082e1d21874b3e6a8dfeac7586'),
      ('MS', 'fair_employment', 'prov-7ef89b505d65e178ea441d14ca9165afccdd5a5e8a2c7fa0409e2639f68aeff7'),
      ('NY', 'wage_court', 'prov-e93b519f895c6240dffdcf2f7f404f7beb81608481e8bb04941464ebc15951ec'),
      ('CT', 'labor_retaliation', 'prov-8c10c1c67107e7dee12834f4f20099837ad14062c1c7540f7f0b3a7b14b020b0'),
      ('VA', 'labor_retaliation', 'prov-5a9b9206622985a2581b36050825c001c176070fea6764a66a07279a78a1f0b3'),
      ('MN', 'labor_retaliation', 'prov-adc325db055637210072b645b903b6631b3741826b266f3aa1b42c7aaadc7365'),
      ('NY', 'wage_agency', 'prov-9e9f804f30c7ecf7c91a6b0507b7998188302fe4e553ae4a5b30b6a66f4c88b8'),
      ('AK', 'wage_court', 'prov-d8ce720034acfa5a2d532c3f65764e4d924210bf68c8b83dfa240dd6b1a68d99'),
      ('NJ', 'wage_court', 'prov-27a54e06ad412e801370473d2e4b94fb401cf9285f84f886caa5d687c7a2d604'),
      ('CA', 'wage_court', 'prov-1d813f89ac5ac948ac66f9a4cb5b1b26520527cb7a860523746f978f5c8f7e4a'),
      ('MT', 'wage_court', 'prov-be843585a75c5d145119996bb1369d03994260e5e80e3cc8683876b58b543165')
      ) g(jurisdiction, rule_kind, provenance_id)
        on g.jurisdiction = w.jurisdiction and g.rule_kind = w.rule_kind
       and g.provenance_id = w.provenance ->> 'provenance_id') <> 37 then
    raise exception 'Unreviewed filing window predecessor rows' using errcode = '55000';
  end if;
  if (select release_at from public.platform_setting_definitions
      where key = 'features.cases.wage_claim_deadlines') is distinct from 'infinity'::timestamptz then
    raise exception 'features.cases.wage_claim_deadlines must stay held' using errcode = '55000';
  end if;
end;
$guard$;

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-1111c10dd76e533769a5386eda55213a5c1aeccecf1f483e4cbb674445f82f57","source":{"url":"https://tcss.legis.texas.gov/resources/LA/pdf/LA.61.pdf","publisher":"Texas Legislature","title":"Tex. Lab. Code § 61.051(c) — Filing Wage Claim (180-day deadline)"},"retrieved_at":"2026-12-23T23:56:51Z","content_sha256":"a1a9f778438091ed6a6bce060211a0e4d46f927f597fc7c5b4949920af1841b8","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'TX' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-e18b18a78beaae8489e1d157e23ead8b3f305acec32fd4f55385f621ab4db54f';

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-4a5b8f197e60af3fc7b14a1514d23d2f56eb10aaf778cb049e323c06f232ee82","source":{"url":"https://tcss.legis.texas.gov/resources/LA/pdf/LA.21.pdf","publisher":"Texas Legislature","title":"Tex. Lab. Code § 21.202 — Statute of Limitations"},"retrieved_at":"2026-12-23T23:56:51Z","content_sha256":"3df27063265afd9cbdd06844a91795134f455ac61b0eadd20dcbdc3e6b6587ed","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'TX' and rule_kind = 'fair_employment'
   and provenance ->> 'provenance_id' = 'prov-da38961af03169a91fc8e433d53930c60515be64ff0a0f340ba382e469cfa1c7';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-1cca8e9d0db2730cb6ac9963fa094dfca6df8c8063e9508ff7d4a7bc661871db","source":{"url":"https://wyoleg.gov/statutes/compress/title27.pdf","publisher":"Wyoming Legislature","title":"Wyo. Stat. §§ 27-4-502, 27-4-504 — Claims for unpaid wages"},"retrieved_at":"2026-12-14T22:28:25.632Z","content_sha256":"c131a406d44bf2e556500c4ca8de7ccc3c6334cdc4d02c5e31ceabc25293b47a","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: the cited statutes (W.S. §§ 27-4-502, 27-4-504) state no filing period, and the agency page that gives one could not be read directly. No window is scheduled."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'WY' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-38e3cf5b42d5da274533893342c344c1886e00b0caea81e0782745d491ccee4c';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       statute = 'C.R.S. § 8-4-122',
       provenance = '{"provenance_id":"prov-041b92920f6caca899ba5e52b00e67cd9e02655800f1ca91f110cffe193c0cac","source":{"url":"https://olls.info/crs/crs2026-title-08.pdf","publisher":"Colorado Office of Legislative Legal Services","title":"Colorado Revised Statutes 2026 Title 8 — §§ 8-4-111 & 8-4-122"},"retrieved_at":"2026-12-14T22:28:08.970Z","content_sha256":"d591ab99f89cf27f80344b25a3cd436f471729aa6eb332552116f54e01b136a4","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: § 8-4-122 limits all actions under the article, and the agency''s Wage Protection Rules (7 CCR 1103-7, Rule 3) state no deadline for a complaint. The court row keeps the date."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'CO' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-8bcf916ced549664aa40b6e3d12db481d32ab9747f1fd01aafad25f9d826052f';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-3dad6e6c3376027f76efcc368762a4521d599ce79bcfb6e0f25353a269ad5684","source":{"url":"https://delcode.delaware.gov/title10/c081/index.html#8111","publisher":"Delaware General Assembly — Delaware Code Online","title":"10 Del. C. § 8111 — Work, labor or personal services (2-year limitation)"},"retrieved_at":"2026-12-14T22:02:06.000Z","content_sha256":"fe416bed3788d1b09090d8f5423c90fcbe207652f11d300c7a09b2dfd0fc1f20","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: the period in this text is a court deadline; it states none for an agency complaint. The court row keeps the date."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'DE' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-60323d72a1e0d637202f908b203145cd9ed21a11f84ee31234f104458e77e82e';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-162db213ecc26d9b417efb532fa20b081aba75769510f97eb7623cbd68570a09","source":{"url":"https://malegislature.gov/Laws/GeneralLaws/PartI/TitleXXI/Chapter149/Section150","publisher":"The General Court of the Commonwealth of Massachusetts","title":"M.G.L. c. 149, § 150 — Complaint to Attorney General and private civil action"},"retrieved_at":"2026-12-14T22:28:11.383Z","content_sha256":"4a7e2f1d53d3ce2fa4d1509717de9bda05a0e30e84142adfeec4fff70fa44c60","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: the period in this text is a court deadline; it states none for an agency complaint. The court row keeps the date."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'MA' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-6af28087e166b2932db08ca561c65eb8ef800ab8c2cc564899eea4191753bb72';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-4e1f32b439ec95045ac61e302ee96b755c82031130f3d7ec00b18088b63b26a8","source":{"url":"https://www.revisor.mn.gov/statutes/cite/541.07","publisher":"Minnesota Office of the Revisor of Statutes","title":"Minn. Stat. § 541.07(5) — Two-year (or three-year willful/records-failure) limitation for wages"},"retrieved_at":"2026-12-14T22:28:12.494Z","content_sha256":"90f10e5165544fb3d0b06e68e12c05298169cd9668f91515f86c6c6b5ede4d20","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: the period in this text is a court deadline; it states none for an agency complaint. The court row keeps the date."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'MN' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-83c2532af1deadea7c6fb7e37a150a89df88e2d00afe1404e0e68a37f1e37442';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-dabe487fb54a8dc51d121f46a95d626d3f8de6fe74137ab4c2189e2c0fe12032","source":{"url":"https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_95/GS_95-25.22.html","publisher":"North Carolina General Assembly","title":"N.C. Gen. Stat. § 95-25.22(f) — Two-year statute of limitations for wage claims"},"retrieved_at":"2026-12-14T22:28:16.200Z","content_sha256":"492be936c871f502b33d20f6f37e1a8b9ea9f980af6db4f82eb1f00aa4dc1722","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: the period in this text is a court deadline; it states none for an agency complaint. The court row keeps the date."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'NC' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-f6b2375c14a7a80d6246356e3db706030e5c14c18d61f1078d3c0aadb7d99447';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-75548583111101998b391864985645b29cc498b2b64eb3fa665a1f090fd5f03d","source":{"url":"https://codes.ohio.gov/ohio-constitution/section-2.34a","publisher":"Ohio Laws and Administrative Rules","title":"Ohio Constitution, Article II, Section 34a — Minimum Wage"},"retrieved_at":"2026-12-14T22:28:17.805Z","content_sha256":"23f95bf18866f0b48d64ed071838f300c162108ff32d1af657736e248158b3b7","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: these are court deadlines, 3 years for minimum wage claims (Ohio Const. art. II, § 34a) and 2 years for minimum wage and overtime claims (R.C. 2305.11(A)); no deadline is stated for an agency complaint. The court row uses the shorter one."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'OH' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-38379b5cdaebe33c017968a2bf6ee3682dd43a1386e2fd535549f8da42022cca';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-dc3162c1b7d8a075ff129fb1661df9382ef9f2673d0a9a2947ee69d2f0014397","source":{"url":"https://www.oregonlegislature.gov/bills_laws/ors/ors012.html","publisher":"Oregon Legislative Assembly","title":"ORS Chapter 12 — Limitations of Actions and Suits (ORS 12.080, 12.110)"},"retrieved_at":"2026-12-14T22:28:18.902Z","content_sha256":"b8962dadbebcce63dbb6b1a1bfa9c9244f904dddaad59ecf63b4cb4b180b2410","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: the period in this text is a court deadline; it states none for an agency complaint. The court row keeps the date."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'OR' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-e3d1ac249358643787c2cd6868f03fcab630426400919f791da82fae6fc0ab09';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-91292888a7f465245912f3aacbd93967c3e8398d33927e980548cc8b1d3233dc","source":{"url":"https://webserver.rilegislature.gov/Statutes/TITLE28/28-14/28-14-19.2.htm","publisher":"Rhode Island General Assembly","title":"R.I. Gen. Laws § 28-14-19.2 — Private right of action to collect wages or benefits"},"retrieved_at":"2026-12-14T22:28:20.641Z","content_sha256":"e6ae9e7b7baff881657bbf2a54efdbfcbce35ad60f596f8c859d5c621befb335","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: the period in this text is a court deadline; it states none for an agency complaint. The court row keeps the date."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'RI' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-b2a05eca267e35440da35085275b37f3c24594d10f60d0f2b58a352499730c4d';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-f8680a1d39f504e7f5f99d11acd652edffad437f01d3b0b504ad46c8078e1189","source":{"url":"https://sdlegislature.gov/api/Statutes/15-2-15.html","publisher":"South Dakota Legislative Research Council","title":"SDCL § 15-2-15 — Actions concerning wages (2-year limitation)"},"retrieved_at":"2026-12-14T22:28:21.374Z","content_sha256":"f2c70ef38f85daeb0f3b2676a68858267485d5da6b252e9742be695aac8ed486","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: the period in this text is a court deadline; it states none for an agency complaint. The court row keeps the date."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'SD' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-be07d7983fd8c264b2f9a34c309dbc52021cde53f903a6ce38d0f7d738258cf2';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-cb6b661eecae60be5297f411d733f0a00c095b795f5392b8b4bcbdff5ada85cc","source":{"url":"https://law.lis.virginia.gov/vacode/title40.1/chapter3/section40.1-29/","publisher":"Virginia General Assembly (Legislative Information System)","title":"Va. Code § 40.1-29 — Time and medium of payment; enforcement; limitations"},"retrieved_at":"2026-12-14T22:28:23.616Z","content_sha256":"446c00392172070ddb0d3830f064775a5dbbeabb8ca46be6207b90e69f273d24","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: the period in this text is a court deadline; it states none for an agency complaint. The court row keeps the date."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'VA' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-4ac76433218c5c6798ced13ebc190658940abffc767c776d2773846f93958975';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-a8483e06d0607c524c6c222c1f2cccb7d2c487f4554043e6be96fe150735b523","source":{"url":"https://legislature.idaho.gov/statutesrules/idstat/Title45/T45CH6/SECT45-613/","publisher":"Idaho State Legislature","title":"Idaho Code § 45-613 — Discharging or retaliating against employees asserting rights"},"retrieved_at":"2026-12-14T22:02:52.000Z","content_sha256":"8f8ac50f7a07f00fa2c5f6b112eb81f4f02deac68f7bc1c8acd2104bfd8d3d5b","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: Idaho Code § 45-613 prohibits retaliation and states no period; the two years in § 45-614 are for collecting wages. No window is scheduled."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'ID' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-409dc07434a6fe9575753890d7341edbf14756ed49f64ade8862669733c6eff5';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-02573e7a3a71fc399535772163f5a33654fdf9d7c6dc9c697c833ca7d1c9e5c1","source":{"url":"https://gc.nh.gov/rsa/html/XXIII/275/275-38-a.htm","publisher":"New Hampshire General Court","title":"RSA 275:38-a — Non-Retaliation Provision"},"retrieved_at":"2026-12-14T22:28:14.922Z","content_sha256":"77242f86369f2361577f30ce36fd149db8fd55cfb2711651fba28583b03edbae","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: RSA 275:38-a and 275:41-b prohibit retaliation and state no period; RSA 508:4 is the general limit for civil suits. No window is scheduled."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'NH' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-0ce369a9f5c4546e82e896cc7a5dddb7de2113833ecd5bc99f1ea30954120cf8';

update private.reference_filing_windows
   set agency_name = 'Colorado state court (civil action)',
       provenance = '{"provenance_id":"prov-c1bddaaa3d1dc0b94a7d634b5755e137aeb9b2659b65ce6dd5f4de240ec78f77","source":{"url":"https://olls.info/crs/crs2026-title-08.pdf","publisher":"Colorado Office of Legislative Legal Services","title":"Colorado Revised Statutes 2026 Title 8 — §§ 8-4-120 & 8-4-122"},"retrieved_at":"2026-12-14T22:28:08.970Z","content_sha256":"d591ab99f89cf27f80344b25a3cd436f471729aa6eb332552116f54e01b136a4","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: the period is for a civil action in court."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'CO' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-d037e833483e469caa344ecdc097235ea6586dfcdb82063cc7a2811c0d11d94a';

update private.reference_filing_windows
   set agency_name = 'Arizona state court (civil action)',
       provenance = '{"provenance_id":"prov-74b51aeca49bb73bf7c4647e95b488e52ee2af842ac4e97da4d1611c46c3dc40","source":{"url":"https://www.azleg.gov/ars/23/00364.htm","publisher":"Arizona State Legislature","title":"A.R.S. § 23-364 — Enforcement and retaliation"},"retrieved_at":"2026-12-14T22:01:47.000Z","content_sha256":"45ceb1aee8e8784503b19fe66691c0f65f3d976cf09c350907e8fc0a358962d9","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: the period is for a civil action in court."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'AZ' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-6dc0d577de5f79cc0356a4122f5a20d986dc9900b6ce42a685f1c1e43a73200f';

update private.reference_filing_windows
   set agency_name = 'Massachusetts state court (civil action)',
       provenance = '{"provenance_id":"prov-17eecad7340d222fff7b37e5accedf988d0104be26f03726af958fe0e2ca2806","source":{"url":"https://www.mass.gov/info-details/workers-right-to-sue","publisher":"Massachusetts Office of the Attorney General","title":"Workers'' right to sue (M.G.L. c. 149, §§ 148A, 150)"},"retrieved_at":"2026-10-12T08:01:13.000Z","content_sha256":"9f61075fe10bca31bed9abce14637d3db957b11dcaf414ded6280fd11dd7f21e","capture":{"method":"firecrawl"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-10-12","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: the period is for a civil action in court."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'MA' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-a80bed92b0bb27824437659a0e9414123e71ae51d9f7e377fe122e13c5f26528';

update private.reference_filing_windows
   set period_value = 3,
       period_unit = 'year',
       verification_status = 'verified',
       statute = '11.1.4 NMAC; NMSA 1978, §§ 37-1-5, 50-4-32',
       provenance = '{"provenance_id":"prov-5f95a1c68e0d43b82209eb6910a72872e441fbdfe0f1fc170f7c1a808484dd7a","source":{"url":"https://www.srca.nm.gov/wp-content/uploads/attachments/11.1.4.pdf","publisher":"New Mexico State Records Center and Archives","title":"11.1.4 NMAC — Wage and Hour and Employment of Children (three-year limit on wage claims)"},"retrieved_at":"2026-12-23T23:57:49Z","content_sha256":"253f07cb753a41a3283f36e4caf02e4db8e2c3806ebf4c580d8ca31d49adace9","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'NM' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-6b93981a429175e24d75eb51fa96953f50f41f32bbd06e5e6e55348a41a1bf40';

update private.reference_filing_windows
   set period_value = 3,
       period_unit = 'year',
       verification_status = 'verified',
       statute = 'NMSA 1978, §§ 37-1-5, 50-4-32',
       provenance = '{"provenance_id":"prov-2a36ec4d2a1cf66c516ec64ea326140fa733f0d1c9ddc7952a46bf7b42a0d966","source":{"url":"https://www.dws.nm.gov/Portals/0/DM/LaborRelations/LRD_Investigations_Manual_2025.pdf","publisher":"New Mexico Department of Workforce Solutions","title":"Labor Relations Division Investigations Manual (July 2025), quoting NMSA 1978, § 37-1-5"},"retrieved_at":"2026-12-23T23:57:50Z","content_sha256":"5b06c8a6ac6edec945f6c9244e5cd1f5cc509a080ce75f698928eb47a023e63b","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'NM' and rule_kind = 'wage_court'
   and provenance ->> 'provenance_id' = 'prov-4f7d6689dffa6e09a036c92084f918fe7f3e8387c10cc1a43fa27f5171b1f6a0';

update private.reference_filing_windows
   set period_value = 3,
       period_unit = 'year',
       verification_status = 'verified',
       agency_name = 'New Mexico state court (civil action)',
       statute = 'NMSA 1978, §§ 37-1-5, 50-4-26.1',
       provenance = '{"provenance_id":"prov-2a36ec4d2a1cf66c516ec64ea326140fa733f0d1c9ddc7952a46bf7b42a0d966","source":{"url":"https://www.dws.nm.gov/Portals/0/DM/LaborRelations/LRD_Investigations_Manual_2025.pdf","publisher":"New Mexico Department of Workforce Solutions","title":"Labor Relations Division Investigations Manual (July 2025), quoting NMSA 1978, § 37-1-5"},"retrieved_at":"2026-12-23T23:57:50Z","content_sha256":"5b06c8a6ac6edec945f6c9244e5cd1f5cc509a080ce75f698928eb47a023e63b","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'NM' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-09a1f6e804fcd2053d38e05ce94d2e9ec1678ac02088f9603147a88fa7263710';

update private.reference_filing_windows
   set period_value = 2,
       period_unit = 'year',
       verification_status = 'verified',
       agency_name = 'New York state court (civil action)',
       statute = 'N.Y. Lab. Law § 215(2)(a)',
       provenance = '{"provenance_id":"prov-7c328a50ceaa0a923a15643f1b858046b950cb45a0c22d4cb208ea7a421dc572","source":{"url":"https://legislation.nysenate.gov/pdf/laws/LAB215","publisher":"New York State Senate","title":"N.Y. Labor Law § 215 — Penalties and civil action; prohibited retaliation (2 years)"},"retrieved_at":"2026-12-24T00:20:51Z","content_sha256":"a76374e90d102ff26be712a3fb787ca6b7e7877fc1ed60871a79fab2016971b1","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'NY' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-9fbfd0d329d94c07abe0fbd5f43321980612c1209f6c0ef983ff44a052f1e9fc';

update private.reference_filing_windows
   set period_value = 180,
       period_unit = 'day',
       verification_status = 'verified',
       provenance = '{"provenance_id":"prov-18420607e1f68550e572212d13220d27496dc108b7ee3e694bbb36732e3207bf","source":{"url":"https://www.michigan.gov/-/media/Project/Websites/mdcr/mcrc/rules/pamphlet.pdf?rev=702b83f19ac4416ba405057f554b9324","publisher":"Michigan Civil Rights Commission and Department of Civil Rights","title":"Mich. Admin. Code R 37.4(6) — Complaints (180 days)"},"retrieved_at":"2026-12-24T00:34:54Z","content_sha256":"00e0b058432abef1dc87726235f97de49272886a2670ca18f5b284ec451240d2","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'MI' and rule_kind = 'fair_employment'
   and provenance ->> 'provenance_id' = 'prov-30a2ae2ccc885b70bed0f7601f013e5c07f535beae0b088a8ce580183ecefc00';

update private.reference_filing_windows
   set period_value = 180,
       period_unit = 'day',
       verification_status = 'verified',
       statute = 'N.J.S.A. 10:5-18',
       provenance = '{"provenance_id":"prov-edcfdbf4eae3d37d9484929225c8838cf8d655848d7ab90e00738d25de3ff1d4","source":{"url":"https://www.nj.gov/lps/dcr/downloads/NJ-Law-Against-Discrimination-Most-Updated.pdf","publisher":"New Jersey Division on Civil Rights","title":"N.J.S.A. 10:5-18 — Rules of practice; limitations (180 days)"},"retrieved_at":"2026-12-24T00:35:33Z","content_sha256":"dfbfdc00a40ee6b70e9d772e4af3c28cc63b2532e7470c6f2b45a7d0b1d42677","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'NJ' and rule_kind = 'fair_employment'
   and provenance ->> 'provenance_id' = 'prov-a415589aee82edb46e171cbdd976b239d326df79ffb43f77fdfca55942a4d750';

update private.reference_filing_windows
   set period_value = 300,
       period_unit = 'day',
       verification_status = 'verified',
       statute = '9.1.1 NMAC; NMSA 1978, § 28-1-10(A)',
       provenance = '{"provenance_id":"prov-bbaa771e85bdce8cf78e2322abd1dd9b750ce761d8e53c6d78cabde8d62cb4ec","source":{"url":"https://www.srca.nm.gov/nmac/nmregister/xxxiv/9.1.1amend.html","publisher":"New Mexico State Records Center and Archives","title":"9.1.1 NMAC — Human rights complaints (300 calendar days)"},"retrieved_at":"2026-12-24T00:35:33Z","content_sha256":"d49d37625888f550321e7e302321e9d3cec4be113b84563afbe1e443f40ab771","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'NM' and rule_kind = 'fair_employment'
   and provenance ->> 'provenance_id' = 'prov-9232b02567b9ded10bdd247116923a30dc6f9b22bbe32c604142ef055cc39365';

update private.reference_filing_windows
   set period_value = 180,
       period_unit = 'day',
       verification_status = 'verified',
       provenance = '{"provenance_id":"prov-0a3b1c56a4ab745015f9645d1307618330019fcd48812f5c07eda9dfbbf77cf1","source":{"url":"https://www.tn.gov/attorneygeneral/cred/cred-faq.html","publisher":"Office of the Tennessee Attorney General and Reporter, Civil Rights Enforcement Division","title":"CRED: Frequently Asked Questions (180 days)"},"retrieved_at":"2026-12-24T00:35:35Z","content_sha256":"47623262342e9386d790d5ee04064bc84e3a393d291c5fd92c25aa32d73c3ed9","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'TN' and rule_kind = 'fair_employment'
   and provenance ->> 'provenance_id' = 'prov-1f126ad8ea1dfa52d76d1bd3dca980c2f1a837b6e0d75c1a7c11a4361a12eeab';

update private.reference_filing_windows
   set period_value = 300,
       period_unit = 'day',
       verification_status = 'verified',
       provenance = '{"provenance_id":"prov-46018d02183fc95692a6e3c8fc8a5b40b8944c0a1392611a9410af4179f8d04c","source":{"url":"https://docs.legis.wisconsin.gov/statutes/statutes/111/ii/39","publisher":"Wisconsin State Legislature","title":"Wis. Stat. § 111.39(1) — Powers and duties of department (300 days)"},"retrieved_at":"2026-12-24T00:34:55Z","content_sha256":"608e10c62340e6b90574b59f33b660d228deac512ae76be6b812bd7520e29658","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'WI' and rule_kind = 'fair_employment'
   and provenance ->> 'provenance_id' = 'prov-f8df712d5a397197f6759fc767b05f43c4687d082e1d21874b3e6a8dfeac7586';

update private.reference_filing_windows
   set period_value = 180,
       period_unit = 'day',
       verification_status = 'verified',
       provenance = '{"provenance_id":"prov-0b4897db6e7ceb60cddb551d75e4225f483e1467a0c871be3e19b0c3dadb649b","source":{"url":"https://www.eeoc.gov/time-limits-filing-charge","publisher":"U.S. Equal Employment Opportunity Commission","title":"Time Limits For Filing A Charge"},"retrieved_at":"2026-12-24T00:34:56Z","content_sha256":"8f7b42fbca97ff0623d4d1ec8322671cd6c909d40ee864833b594173d4fd476c","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'MS' and rule_kind = 'fair_employment'
   and provenance ->> 'provenance_id' = 'prov-7ef89b505d65e178ea441d14ca9165afccdd5a5e8a2c7fa0409e2639f68aeff7';

update private.reference_filing_windows
   set period_value = 6,
       period_unit = 'year',
       verification_status = 'verified',
       provenance = '{"provenance_id":"prov-efd4d958603363fd9693ae18602f53c8ab3bfa4dde831a242cbd650116aa47dc","source":{"url":"https://legislation.nysenate.gov/pdf/laws/LAB198","publisher":"New York State Senate","title":"N.Y. Labor Law § 198 — Costs, remedies (six years)"},"retrieved_at":"2026-12-24T00:34:51Z","content_sha256":"1e706072f562898bbc3f5afe82453b0ed1d494dd64af6cc677a289dd42862390","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'NY' and rule_kind = 'wage_court'
   and provenance ->> 'provenance_id' = 'prov-e93b519f895c6240dffdcf2f7f404f7beb81608481e8bb04941464ebc15951ec';

update private.reference_filing_windows
   set agency_name = 'Connecticut Superior Court (civil action)',
       provenance = '{"provenance_id":"prov-1dde3dd50dd212a8af598caacede4292376a5c2680c08233ade90bdfe8e28d49","source":{"url":"https://www.cga.ct.gov/current/pub/chap_557.htm","publisher":"Connecticut General Assembly","title":"C.G.S. § 31-51m — Protection of employee who discloses employer''s illegal activities"},"retrieved_at":"2026-12-24T00:34:51Z","content_sha256":"245d85c566adb58e24a3a39a2fef446f3094e1ddf159727ba2c6c90f2fc8e395","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'CT' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-8c10c1c67107e7dee12834f4f20099837ad14062c1c7540f7f0b3a7b14b020b0';

update private.reference_filing_windows
   set agency_name = 'Virginia state court (civil action)',
       provenance = '{"provenance_id":"prov-0357f9cf54e0cbb45fadc68bf18282e2574ff12c6e1601395f99e84ef33b1f5f","source":{"url":"https://law.lis.virginia.gov/vacode/title40.1/chapter3/section40.1-27.3/","publisher":"Virginia General Assembly (Legislative Information System)","title":"Va. Code § 40.1-27.3 — Retaliatory action against employee prohibited"},"retrieved_at":"2026-12-24T00:34:54Z","content_sha256":"38aaf21c7d09ff66a6b00b6379185c34210f41a9397dc30aecbc918a9ddf0f17","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'VA' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-5a9b9206622985a2581b36050825c001c176070fea6764a66a07279a78a1f0b3';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-b9ff032370677bfee5cbba5e85599f5abc27823846cdcf9f0b540346258ac645","source":{"url":"https://www.revisor.mn.gov/statutes/cite/541.05","publisher":"Minnesota Office of the Revisor of Statutes","title":"Minn. Stat. § 541.05 — Six-year limitation on statutory liabilities"},"retrieved_at":"2026-12-14T22:28:12.648Z","content_sha256":"5aec4ea2b05e04c1a1ffe607a1f0b4ed70c830d3f353cdaa845ef3d06827f4da","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: §§ 181.932 and 181.935 state no period; § 541.05 is the general limit for claims under a statute. No window is scheduled."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'MN' and rule_kind = 'labor_retaliation'
   and provenance ->> 'provenance_id' = 'prov-adc325db055637210072b645b903b6631b3741826b266f3aa1b42c7aaadc7365';

update private.reference_filing_windows
   set period_value = 3,
       period_unit = 'year',
       verification_status = 'verified',
       statute = 'New York State Department of Labor, form LS 223.2',
       provenance = '{"provenance_id":"prov-36bb69b3d17c4c1bf5f8d8ea902fc0535c187e09eba693f8f167f1896d1c0d0e","source":{"url":"https://forms.labor.ny.gov/WP/LS223.2.pdf","publisher":"New York State Department of Labor","title":"LS 223.2 (03/25), Information About Filing a Claim — claims Labor Standards will not accept (three years)"},"retrieved_at":"2026-12-24T03:20:00Z","content_sha256":"0712d33cfd6a610fd55e173ce768c2ecadcc282f787911ad40a9b83785ee760b","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"The form''s words: \"Labor Standards will not accept claims if you ... Are owed wages from more than three years since the date you earned the wages or supplements due to you.\" The labor department''s wage page says the same (https://dol.ny.gov/unpaidwithheld-wages-and-wage-supplements, read December 23, 2026)."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'NY' and rule_kind = 'wage_agency'
   and provenance ->> 'provenance_id' = 'prov-9e9f804f30c7ecf7c91a6b0507b7998188302fe4e553ae4a5b30b6a66f4c88b8';

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-b245d020f42367d4de6caab03d1c16fb59ddf2cadd7af8e898387a7559c56467","source":{"url":"https://www.akleg.gov/basis/statutes.asp?media=print&secStart=23.10.130&secEnd=23.10.130","publisher":"Alaska State Legislature","title":"AS 23.10.130 — Statute of limitations (two years)"},"retrieved_at":"2026-12-24T03:18:28Z","content_sha256":"4007df0fa7e7b7571fe920eab4dc20f227e4c4ba79a0512277f4edf10e523e3c","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'AK' and rule_kind = 'wage_court'
   and provenance ->> 'provenance_id' = 'prov-d8ce720034acfa5a2d532c3f65764e4d924210bf68c8b83dfa240dd6b1a68d99';

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-5dab335d935da758dce876dd74398e0650e0924c43cee03a6c9fa1fc361e26cf","source":{"url":"https://pub.njleg.state.nj.us/bills/2018/PL19/212_.PDF","publisher":"New Jersey Legislature","title":"P.L. 2019, c. 212 (N.J.S.A. 34:11-56a25.1) — six years; a complaint to the labor department counts as the start of the action"},"retrieved_at":"2026-12-24T03:18:28Z","content_sha256":"df4189017d13dbe0b17eba1a5a7ee948d0422defe2d4f390a1185e643c7a34d3","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'NJ' and rule_kind = 'wage_court'
   and provenance ->> 'provenance_id' = 'prov-27a54e06ad412e801370473d2e4b94fb401cf9285f84f886caa5d687c7a2d604';

update private.reference_filing_windows
   set provenance = '{"provenance_id":"prov-a993d0b0b8a6304c077d6c7dc5964f9b087a5e749a7496fbb936b60dce560b67","source":{"url":"https://leginfo.ca.gov/pub/13-14/bill/asm/ab_2051-2100/ab_2074_cfa_20140623_161131_sen_comm.html","publisher":"California Senate Judiciary Committee","title":"Analysis of AB 2074 (2014) — three years for an action for unpaid wages (Code Civ. Proc. § 338)"},"retrieved_at":"2026-12-24T03:19:05Z","content_sha256":"5ea4279fab857c03b6c7394675ae994e06f702f8b4b04b5019a8528b670890ec","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"claude-opus-5-6","quote_binding":"none"},"as_of":"2026-12-23","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Period read in the captured primary text on December 23, 2026."},"reuse":{"basis":"public-record","note":"Summary with link to official source."}}'::pg_catalog.jsonb
 where jurisdiction = 'CA' and rule_kind = 'wage_court'
   and provenance ->> 'provenance_id' = 'prov-1d813f89ac5ac948ac66f9a4cb5b1b26520527cb7a860523746f978f5c8f7e4a';

update private.reference_filing_windows
   set period_value = null,
       period_unit = null,
       verification_status = 'not_verified',
       provenance = '{"provenance_id":"prov-4ba371a051e9892827ae296777c32fc74e084a3703aa03375d66249b52867b5c","source":{"url":"https://mca.legmt.gov/bills/mca/title_0390/chapter_0030/part_0020/section_0070/0390-0030-0020-0070.html","publisher":"Montana Legislature","title":"MCA § 39-3-207 — Period within which employee may recover wages and penalties"},"retrieved_at":"2026-12-14T22:28:13.229Z","content_sha256":"d7aa6cc649abff43ae6719965e02864f1cdd650a30fb928b8c104e8068ea812f","capture":{"method":"http-get"},"extraction":{"method":"manual","extractor":"Gemini 4 Neon","quote_binding":"none"},"as_of":"2026-12-14","derived_from":[],"review":{"status":"unreviewed","reviewed_at":null,"note":"Dec 23, 2026 source review: § 39-3-207(1) speaks of filing a complaint within 180 days and names no court. The agency row keeps the date."},"reuse":{"basis":"public-record","note":"Official government source summarized with a source link."}}'::pg_catalog.jsonb
 where jurisdiction = 'MT' and rule_kind = 'wage_court'
   and provenance ->> 'provenance_id' = 'prov-be843585a75c5d145119996bb1369d03994260e5e80e3cc8683876b58b543165';

-- What the latest decisions on one of the writer's filing rows say:
--   'automatic'  the writer itself waived it and nobody has decided since;
--   'kept'       a person decided after the writer's last waiver;
--   null         the writer has not waived it since it last applied; the
--                writer records filing_window_restored when it applies again.
-- Reads through (case_id, created_at desc, id desc), so the cost follows one
-- case's history, never the whole audit table (#15420 r5o1, r8o2).
create function private.casework_filing_row_decision(p_case_id uuid, p_deadline_id uuid)
returns text
language sql
stable
set search_path = ''
as $function$
  select case
    when automatic.reason is null or automatic.reason = 'filing_window_restored' then null
    when automatic.id = latest.id then 'automatic'
    else 'kept'
  end
  from (
    select a.id from public.casework_audit_events a
    where a.case_id = p_case_id and a.entity_type = 'deadline' and a.entity_id = p_deadline_id
      and a.event_type = 'deadline_decided'
    order by a.created_at desc, a.id desc
    limit 1
  ) latest
  left join lateral (
    select a.id, a.metadata ->> 'reason' as reason from public.casework_audit_events a
    where a.case_id = p_case_id and a.entity_type = 'deadline' and a.entity_id = p_deadline_id
      and a.event_type = 'deadline_decided'
      and a.metadata ->> 'reason' in ('filing_state_changed', 'claim_kind_changed', 'reference_window_withdrawn', 'filing_window_restored')
    order by a.created_at desc, a.id desc
    limit 1
  ) automatic on true;
$function$;
revoke all on function private.casework_filing_row_decision(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function private.casework_upsert_wage_filing_deadlines_for_case(
  p_case_id uuid,
  p_state text default null,
  p_require_incident_date boolean default false,
  p_actor_user_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_case public.member_cases%rowtype;
  v_is_owner boolean;
  v_kinds text[];
  v_state_info jsonb;
  v_saved_state text;
  v_state text;
  v_requested_state text;
  v_incident_on date;
  v_zone text;
  v_now timestamptz;
  v_win record;
  v_retired record;
  v_restored text;
  v_existing public.casework_deadlines%rowtype;
  v_inserted public.casework_deadlines%rowtype;
  v_deadline_date date;
  v_due_at timestamptz;
  v_reminder_at timestamptz;
  v_label text;
  v_changed integer;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[p_case_id]);
  v_now := pg_catalog.now();
  v_changed := 0;

  select * into v_case
  from public.member_cases
  where id = p_case_id
    and status = 'active'
    and learning_undone_at is null
  for share;
  if not found then
    return 0;
  end if;

  if not private.organization_feature_enabled(v_case.organization_id, 'features.cases.wage_claim_deadlines') then
    return 0;
  end if;

  v_kinds := private.casework_filing_window_kinds(v_case.case_type);
  if exists (
    select 1 from public.casework_retaliation_flags f
    where f.case_id = v_case.id and f.status in ('open', 'confirmed')
  ) then
    select coalesce(pg_catalog.array_agg(distinct k), array[]::text[]) into v_kinds
    from pg_catalog.unnest(v_kinds || array['labor_retaliation', 'fair_employment']::text[]) k;
  end if;
  -- No early return without a kind: rows of a claim the case no longer makes
  -- are retired below, and the window loop then finds nothing to add.
  v_kinds := coalesce(v_kinds, array[]::text[]);

  -- Never read civic_member_addresses when persisting casework_deadlines labels.
  v_state_info := private.member_filing_state(v_case.user_id, v_case.organization_id, false);
  if coalesce(v_state_info ->> 'country', '') <> 'US' then
    return 0;
  end if;

  -- Only the case owner may choose or persist a filing state. Every caller
  -- (owner, staff sync and the system sweep) computes rows from the owner's
  -- saved state inside this definer, so a staff sync never adds rows for the
  -- organization's jurisdiction beside the member's chosen state (#14575
  -- review r4o2). Staff callers never write the saved
  -- state, and casework_sync_case_filing_deadlines never returns it to them.
  v_is_owner := (p_actor_user_id is not null and p_actor_user_id = v_case.user_id);

  select cfs.filing_state into v_saved_state
  from private.case_filing_states cfs
  where cfs.case_id = v_case.id
  for update;

  -- The owner's explicit empty choice (Use default) clears the saved state;
  -- null keeps it, as for a private log entry (20261221008000).
  if v_is_owner and p_state is not null and pg_catalog.btrim(p_state) = '' and v_saved_state is not null then
    delete from private.case_filing_states where case_id = v_case.id;
    v_saved_state := null;
  end if;

  v_requested_state := case
    when v_is_owner then pg_catalog.upper(nullif(pg_catalog.btrim(coalesce(p_state, '')), ''))
    else null
  end;
  if v_is_owner
     and v_requested_state is not null
     and v_requested_state <> 'US'
     and exists (select 1 from private.reference_filing_windows w where w.jurisdiction = v_requested_state) then
    if v_saved_state is distinct from v_requested_state then
      insert into private.case_filing_states (case_id, user_id, filing_state, updated_at)
      values (v_case.id, v_case.user_id, v_requested_state, v_now)
      on conflict (case_id) do update
        set filing_state = excluded.filing_state,
            updated_at = excluded.updated_at;
      v_saved_state := v_requested_state;
    end if;
    v_state := v_requested_state;
  elsif v_saved_state is not null
     and v_saved_state <> 'US'
     and exists (select 1 from private.reference_filing_windows w where w.jurisdiction = v_saved_state) then
    v_state := v_saved_state;
  else
    v_state := v_state_info ->> 'state';
  end if;

  -- Retire every open row this function generated that no longer applies,
  -- with an audit trail: another state than the effective one, a claim the
  -- case no longer makes (a closed retaliation flag, a changed case type), or
  -- a reference window that is no longer verified. An extended or missed row
  -- is as open as an active one (private.case_next_deadline counts all three).
  -- A row a person set active again after such a waiver stays as they left it;
  -- any other reopening does not exempt it (#15420 r8o1). Steward-made filing
  -- deadlines (another creator or label) are untouched.
  for v_retired in
    select d.id, d.organization_id, d.chapter_id, d.case_id, d.status as previous_status,
      case
        when d.label not like 'Federal %' and pg_catalog.left(d.label, 2) is distinct from v_state then 'filing_state_changed'
        when exists (
          select 1 from private.reference_filing_windows w
          where w.verification_status = 'verified'
            and w.period_value is not null
            and private.casework_filing_deadline_label(w.jurisdiction, w.rule_kind) = d.label
        ) then 'claim_kind_changed'
        else 'reference_window_withdrawn'
      end as reason
     from public.casework_deadlines d
     where d.case_id = v_case.id
       and d.kind = 'filing'
       and d.status in ('active', 'extended', 'missed')
       and d.created_by is not distinct from v_case.user_id
       and d.label ~ '^(Federal|[A-Z]{2}) filing window: '
       and not exists (
         select 1 from private.reference_filing_windows w
         where w.rule_kind = any(v_kinds)
           and w.verification_status = 'verified'
           and w.period_value is not null
           and w.period_unit is not null
           and (w.jurisdiction = 'US' or w.jurisdiction = v_state)
           and private.casework_filing_deadline_label(w.jurisdiction, w.rule_kind) = d.label
       )
       and private.casework_filing_row_decision(d.case_id, d.id) is distinct from 'kept'
     order by d.id
     for update of d
  loop
    update public.casework_deadlines
      set status = 'waived',
          reminder_at = null,
          reminder_disposition = 'expired',
          reminder_sent_at = null
      where id = v_retired.id;
    insert into public.casework_audit_events (
      organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
    ) values (
      v_retired.organization_id, v_retired.chapter_id, v_retired.case_id, p_actor_user_id,
      'deadline_decided', 'deadline', v_retired.id,
      pg_catalog.jsonb_build_object('decision', 'waived', 'previousStatus', v_retired.previous_status, 'reason', v_retired.reason)
    );
    v_changed := v_changed + 1;
  end loop;

  -- An open row a person kept that applies (again) is an ordinary row from
  -- here on: recorded once, this ends its exemption, so the next change of
  -- state or claim retires it like any other. The row does not change.
  insert into public.casework_audit_events (
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
  )
  select d.organization_id, d.chapter_id, d.case_id, p_actor_user_id, 'deadline_decided', 'deadline', d.id,
    pg_catalog.jsonb_build_object('decision', d.status, 'previousStatus', d.status, 'reason', 'filing_window_restored')
  from public.casework_deadlines d
  where d.case_id = v_case.id
    and d.kind = 'filing'
    and d.status in ('active', 'extended', 'missed')
    and d.created_by is not distinct from v_case.user_id
    and d.label ~ '^(Federal|[A-Z]{2}) filing window: '
    and exists (
      select 1 from private.reference_filing_windows w
      where w.rule_kind = any(v_kinds)
        and w.verification_status = 'verified'
        and w.period_value is not null
        and w.period_unit is not null
        and (w.jurisdiction = 'US' or w.jurisdiction = v_state)
        and private.casework_filing_deadline_label(w.jurisdiction, w.rule_kind) = d.label
    )
    and private.casework_filing_row_decision(d.case_id, d.id) = 'kept';

  v_zone := coalesce(v_case.time_zone, private.record_time_zone(v_case.organization_id, v_case.chapter_id, null));
  v_incident_on := coalesce(v_case.incident_date, private.local_day(v_zone, v_case.created_at));

  for v_win in
    select w.jurisdiction, w.rule_kind, w.period_value, w.period_unit
    from private.reference_filing_windows w
    where w.rule_kind = any(v_kinds)
      and w.verification_status = 'verified'
      and w.period_value is not null
      and w.period_unit is not null
      and (w.jurisdiction = 'US' or (v_state is not null and w.jurisdiction = v_state))
    order by
      case when w.jurisdiction = 'US' then 0 else 1 end,
      w.rule_kind
  loop
    v_deadline_date := private.casework_filing_window_deadline(v_incident_on, v_win.period_value, v_win.period_unit);
    continue when v_deadline_date is null;
    v_due_at := ((v_deadline_date::timestamp + interval '17 hours') at time zone v_zone);
    v_label := private.casework_filing_deadline_label(v_win.jurisdiction, v_win.rule_kind);

    -- Look up any existing row BEFORE the past-due check so a moved incident_date
    -- that places an active deadline into the past still updates and expires it.
    select * into v_existing
    from public.casework_deadlines d
    where d.case_id = v_case.id
      and d.kind = 'filing'
      and d.label = v_label
    order by d.created_at desc, d.id desc
    limit 1
    for update;

    if found then
      if v_existing.status = 'active' and v_existing.due_at is distinct from v_due_at then
        if v_due_at <= v_now then
          v_reminder_at := null;
          update public.casework_deadlines
            set due_at = v_due_at,
                reminder_at = null,
                reminder_disposition = 'expired',
                reminder_sent_at = null
            where id = v_existing.id;
        else
          v_reminder_at := case
            when v_due_at - interval '30 days' > v_now then v_due_at - interval '30 days'
            when v_due_at - interval '7 days' > v_now then v_due_at - interval '7 days'
            when v_due_at - interval '1 day' > v_now then v_due_at - interval '1 day'
            else v_now
          end;
          update public.casework_deadlines
            set due_at = v_due_at,
                reminder_at = v_reminder_at,
                reminder_disposition = null,
                reminder_sent_at = null
            where id = v_existing.id;
        end if;
        if p_actor_user_id is not null then
          insert into public.casework_audit_events (
            organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
          ) values (
            v_case.organization_id, v_case.chapter_id, v_case.id, p_actor_user_id,
            'reminder_changed', 'deadline', v_existing.id,
            pg_catalog.jsonb_build_object(
              'kind', 'filing',
              'dueAt', v_due_at,
              'reminderSet', v_reminder_at is not null
            )
          );
        end if;
        v_changed := v_changed + 1;
      elsif (v_existing.status = 'missed' and v_due_at > v_now)
         or (v_existing.status = 'waived'
           and private.casework_filing_row_decision(v_case.id, v_existing.id) = 'automatic') then
        -- The window applies again: the state or the claim came back, or a
        -- corrected incident date moved a missed deadline into the future (only
        -- the reminder sweep and this branch mark a row missed). Any caller,
        -- the minute sweep included, restores the row with recomputed dates;
        -- an extension staff approved keeps its own date, and a date already
        -- past comes back as missed. A person's own waiver stands.
        v_restored := 'active';
        if v_existing.status = 'waived' and exists (
          select 1 from public.casework_deadline_extensions e
          where e.deadline_id = v_existing.id
            and e.status = 'approved'
            and e.requested_due_at = v_existing.due_at
        ) then
          v_restored := 'extended';
          v_due_at := v_existing.due_at;
        end if;
        if v_due_at <= v_now then
          v_restored := 'missed';
        end if;
        v_reminder_at := case
          when v_due_at <= v_now then null
          when v_due_at - interval '30 days' > v_now then v_due_at - interval '30 days'
          when v_due_at - interval '7 days' > v_now then v_due_at - interval '7 days'
          when v_due_at - interval '1 day' > v_now then v_due_at - interval '1 day'
          else v_now
        end;
        update public.casework_deadlines
          set status = v_restored,
              due_at = v_due_at,
              reminder_at = v_reminder_at,
              reminder_disposition = case when v_restored = 'missed' then 'expired' end,
              reminder_sent_at = null
          where id = v_existing.id;
        insert into public.casework_audit_events (
          organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
        ) values (
          v_case.organization_id, v_case.chapter_id, v_case.id, p_actor_user_id,
          'deadline_decided', 'deadline', v_existing.id,
          pg_catalog.jsonb_build_object(
            'decision', v_restored,
            'previousStatus', v_existing.status,
            'reason', 'filing_window_restored',
            'dueAt', v_due_at
          )
        );
        v_changed := v_changed + 1;
      end if;
      continue;
    end if;

    -- Without an incident date the sweep adds no row; it only keeps the rows
    -- the member or staff scheduled in step with the case.
    continue when v_due_at <= v_now or (p_require_incident_date is true and v_case.incident_date is null);

    v_reminder_at := case
      when v_due_at - interval '30 days' > v_now then v_due_at - interval '30 days'
      when v_due_at - interval '7 days' > v_now then v_due_at - interval '7 days'
      when v_due_at - interval '1 day' > v_now then v_due_at - interval '1 day'
      else v_now
    end;

    insert into public.casework_deadlines
      (case_id, organization_id, chapter_id, kind, label, due_at, reminder_at, created_by)
    values
      (v_case.id, v_case.organization_id, v_case.chapter_id, 'filing', v_label, v_due_at, v_reminder_at, v_case.user_id)
    returning * into v_inserted;

    if p_actor_user_id is not null then
      insert into public.casework_audit_events (
        organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata
      ) values (
        v_inserted.organization_id, v_inserted.chapter_id, v_inserted.case_id, p_actor_user_id,
        'deadline_created', 'deadline', v_inserted.id,
        pg_catalog.jsonb_build_object(
          'kind', v_inserted.kind,
          'dueAt', v_inserted.due_at,
          'reminderSet', v_inserted.reminder_at is not null
        )
      );
    end if;

    v_changed := v_changed + 1;
  end loop;

  if v_changed > 0 and p_actor_user_id is not null then
    perform private.learning_casework_journal('casework_deadline_create', v_case.id);
  end if;

  return v_changed;
end;
$function$;
revoke all on function private.casework_upsert_wage_filing_deadlines_for_case(uuid, text, boolean, uuid) from public, anon, authenticated, service_role;

create or replace function private.casework_sync_wage_filing_deadlines_sweep(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_limit integer;
  v_total integer;
  v_case record;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  -- While the switch is held or off in every organization, return before
  -- scanning any case. The graph gate
  -- stays the first statement, as every case-graph writer's must.
  if not exists (
    select 1 from public.organizations o
    where o.country = 'US'
      and private.organization_feature_enabled(o.id, 'features.cases.wage_claim_deadlines')
  ) then
    return 0;
  end if;
  v_limit := least(greatest(coalesce(p_limit, 200), 1), 1000);
  v_total := 0;

  for v_case in
    select c.id
    from public.member_cases c
    join public.organizations o on o.id = c.organization_id and o.country = 'US'
    left join private.case_filing_states cfs on cfs.case_id = c.id
    cross join lateral (
      select
        private.casework_filing_window_kinds(c.case_type)
          || case when exists (
            select 1 from public.casework_retaliation_flags f
            where f.case_id = c.id and f.status in ('open', 'confirmed')
          ) then array['labor_retaliation', 'fair_employment']::text[] else array[]::text[] end as kinds,
        coalesce(
          cfs.filing_state,
          private.member_filing_state(c.user_id, c.organization_id, false) ->> 'state'
        ) as effective_state,
        coalesce(c.time_zone, private.record_time_zone(c.organization_id, c.chapter_id, null)) as case_zone
    ) ctx
    where c.status = 'active'
      and c.learning_undone_at is null
      and (c.incident_date is not null or exists (
        select 1 from public.casework_deadlines s where s.case_id = c.id and s.kind = 'filing'
      ))
      and private.organization_feature_enabled(c.organization_id, 'features.cases.wage_claim_deadlines')
      -- Both branches name the rows the writer changes, and no others, so a
      -- case leaves the list once it is up to date.
      and (exists (
        select 1 from public.casework_deadlines s
        where s.case_id = c.id
          and s.kind = 'filing'
          and s.status in ('active', 'extended', 'missed')
          and s.created_by is not distinct from c.user_id
          and s.label ~ '^(Federal|[A-Z]{2}) filing window: '
          -- Kept and applying: the exemption ends. Neither: the row retires.
          and (private.casework_filing_row_decision(s.case_id, s.id) is not distinct from 'kept') = exists (
            select 1 from private.reference_filing_windows w
            where w.rule_kind = any(ctx.kinds)
              and w.verification_status = 'verified'
              and w.period_value is not null
              and w.period_unit is not null
              and (w.jurisdiction = 'US' or w.jurisdiction = ctx.effective_state)
              and private.casework_filing_deadline_label(w.jurisdiction, w.rule_kind) = s.label
          )
      ) or exists (
        select 1
        from private.reference_filing_windows w
        cross join lateral (
          select
            (private.casework_filing_window_deadline(coalesce(c.incident_date, private.local_day(ctx.case_zone, c.created_at)), w.period_value, w.period_unit)::timestamp + interval '17 hours')
              at time zone ctx.case_zone as expected_due_at,
            private.casework_filing_deadline_label(w.jurisdiction, w.rule_kind) as expected_label
        ) calc
        left join lateral (
          select d.id, d.status, d.due_at
          from public.casework_deadlines d
          where d.case_id = c.id
            and d.kind = 'filing'
            and d.label = calc.expected_label
          order by d.created_at desc, d.id desc
          limit 1
        ) latest on true
        where w.rule_kind = any(ctx.kinds)
          and w.verification_status = 'verified'
          and w.period_value is not null
          and w.period_unit is not null
          and (w.jurisdiction = 'US' or w.jurisdiction = ctx.effective_state)
          and calc.expected_due_at is not null
          and (
            (latest.status = 'active' and latest.due_at is distinct from calc.expected_due_at)
            or (latest.status = 'waived'
              and private.casework_filing_row_decision(c.id, latest.id) = 'automatic')
            or (calc.expected_due_at > pg_catalog.now() and (
              (latest.id is null and c.incident_date is not null)
              or latest.status = 'missed'
            ))
          )
      ))
    order by c.created_at desc, c.id
    limit v_limit
  loop
    v_total := v_total + private.casework_upsert_wage_filing_deadlines_for_case(v_case.id, null, true, null);
  end loop;

  return v_total;
end;
$function$;
revoke all on function private.casework_sync_wage_filing_deadlines_sweep(integer) from public, anon, authenticated, service_role;

create or replace function public.casework_set_deadline_status(p_deadline_id uuid, p_status text)
returns public.casework_deadlines
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_deadline public.casework_deadlines%rowtype;
  v_previous text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id;
  if not found or not private.casework_staff_can_access(v_deadline.case_id) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  if p_status is null or p_status not in ('met', 'waived', 'active') then
    raise exception 'invalid deadline status' using errcode = '22023';
  end if;
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id for update;
  if not found or not private.casework_staff_can_access(v_deadline.case_id) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  v_previous := v_deadline.status;
  if v_previous = p_status then
    -- Keeping a filing deadline waived that Union Ground waived by itself is a
    -- decision: recorded once, it stops the row from coming back when its
    -- state or claim applies again (#15420 r3o3). The row does not change.
    if p_status = 'waived' and v_deadline.kind = 'filing'
       and private.casework_filing_row_decision(v_deadline.case_id, v_deadline.id) = 'automatic' then
      insert into public.casework_audit_events
        (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
      values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()),
        'deadline_decided', 'deadline', v_deadline.id,
        pg_catalog.jsonb_build_object('decision', p_status, 'previousStatus', v_previous));
    end if;
    return v_deadline;
  end if;
  update public.casework_deadlines set status = p_status, updated_at = pg_catalog.now()
    where id = v_deadline.id returning * into v_deadline;
  if p_status in ('met', 'waived') then
    update public.casework_deadline_extensions
    set status = 'denied', decided_by = (select auth.uid()), decided_at = pg_catalog.now(),
        decision_note = 'Closed because the deadline was settled.'
    where deadline_id = v_deadline.id and status = 'requested';
  end if;
  insert into public.casework_audit_events
    (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()),
    'deadline_decided', 'deadline', v_deadline.id,
    pg_catalog.jsonb_build_object('decision', p_status, 'previousStatus', v_previous));
  perform private.learning_casework_journal('casework_deadline_status', v_deadline.case_id);
  return v_deadline;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_suggest_case_strength(p_case_id uuid, p_evidence_type text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_case public.member_cases%rowtype;
  v_answers jsonb;
  v_words text[];
  v_word_count integer;
  v_matches jsonb;
  v_max integer;
  v_contract integer;
  v_evidence_type text;
  v_inferred boolean;
  v_evidence integer;
  v_incident date;
  v_window integer;
  v_warning_days integer;
  v_days_since integer;
  v_procedural integer;
  v_days_remaining integer;
  v_due date;
  v_step_days integer;
  v_today date;
  v_overall integer;
begin
  perform private.casework_require_mfa();
  if p_case_id is null or not private.casework_staff_can_read(p_case_id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  if p_evidence_type is not null and p_evidence_type not in ('witness_statements', 'documents', 'photos', 'none') then
    raise exception 'invalid evidence type' using errcode = '22023';
  end if;
  select * into strict v_case from public.member_cases where id = p_case_id;
  v_today := private.local_day(v_case.time_zone, pg_catalog.now());
  if not private.organization_feature_enabled(v_case.organization_id, 'features.casework.strength_auto_suggest') then
    raise exception 'strength suggestion is turned off' using errcode = '55000';
  end if;
  select f.answers into v_answers from public.member_forms f
  where f.case_id = v_case.id and f.user_id = v_case.user_id
    and (f.user_id=(select auth.uid()) or f.status in ('submitted','in_review','approved') or private.member_draft_shared_to_caller(f))
  order by f.created_at, f.id limit 1;
  v_answers := coalesce(v_answers, '{}'::jsonb);

  -- Old words(): lower case, drop non-alphanumerics, split, keep >= 3 chars.
  select coalesce(array_agg(w), '{}'::text[]) into v_words
  from pg_catalog.regexp_split_to_table(
    pg_catalog.regexp_replace(pg_catalog.lower(pg_catalog.concat_ws(' ',
      v_case.title, v_case.articles, v_answers ->> 'summary', v_answers ->> 'articles', v_answers ->> 'narrative')),
      '[^a-z0-9[:space:]]', '', 'g'),
    '[[:space:]]+') w
  where pg_catalog.char_length(w) >= 3;
  v_word_count := pg_catalog.cardinality(v_words);

  with scored as (
    select c.id, c.article, c.title, c.sort_order,
      (select pg_catalog.count(*)::integer from pg_catalog.unnest(v_words) w
        where pg_catalog.strpos(
          pg_catalog.lower(pg_catalog.array_to_string(c.keywords, ' ') || ' ' || coalesce(c.summary, '')), w) > 0
      ) as match_count
    from public.contract_clauses c
    where c.organization_id = v_case.organization_id and c.status = 'published'
  ), ranked as (
    select s.*, row_number() over (order by s.match_count desc, s.sort_order, s.article, s.id) as position
    from scored s where s.match_count > 0
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', r.id, 'article', r.article, 'title', r.title, 'matchCount', r.match_count,
      'tag', case when r.position = 1 then 'Primary' else 'Supporting' end) order by r.position)
      filter (where r.position <= 3), '[]'::jsonb),
    coalesce(max(r.match_count), 0)
  into v_matches, v_max
  from ranked r;
  v_contract := case when v_max > 0
    then least(100, round(v_max::numeric / greatest(v_word_count, 1) * 100))::integer else 0 end;

  v_inferred := p_evidence_type is null;
  v_evidence_type := coalesce(p_evidence_type, case
    when nullif(pg_catalog.btrim(coalesce(v_answers ->> 'witnesses', '')), '') is not null then 'witness_statements'
    when exists (select 1 from public.member_case_files mf where mf.case_id = v_case.id and mf.removal_id is null and mf.archived_at is null
      and mf.mime_type not like 'image/%') then 'documents'
    when exists (select 1 from public.member_case_files mf where mf.case_id = v_case.id and mf.removal_id is null and mf.archived_at is null
      and mf.mime_type like 'image/%') then 'photos'
    else 'none' end);
  v_evidence := private.organization_limit(v_case.organization_id, case v_evidence_type
    when 'witness_statements' then 'limits.casework.strength_evidence_witness'
    when 'documents' then 'limits.casework.strength_evidence_documents'
    when 'photos' then 'limits.casework.strength_evidence_photos'
    else 'limits.casework.strength_evidence_none' end);

  v_window := private.organization_limit(v_case.organization_id, 'limits.casework.strength_filing_window_days');
  v_warning_days := private.organization_limit(v_case.organization_id, 'limits.casework.strength_deadline_warning_days');
  if coalesce(v_answers ->> 'incident_date', '') ~ '^\d{4}-\d{2}-\d{2}$' then
    v_incident := (v_answers ->> 'incident_date')::date;
  end if;
  v_procedural := 100;
  if v_incident is not null then
    v_days_since := greatest(0, v_today - v_incident);
    v_procedural := greatest(0, round(100 - v_days_since::numeric / v_window * 100))::integer;
    v_days_remaining := v_window - v_days_since;
  end if;
  -- The earliest open filing or procedure deadline, and its days left on its
  -- own zone. The statutory agency and court windows that
  -- casework_upsert_wage_filing_deadlines_for_case adds to a case are not the
  -- grievance's own deadline and never stand in for it (#14385 r11o1).
  select private.local_day(d.time_zone, d.due_at), private.local_day(d.time_zone, d.due_at) - private.local_day(d.time_zone, pg_catalog.now())
    into v_due, v_step_days
  from public.casework_deadlines d
  where d.case_id = v_case.id and d.kind in ('filing', 'procedure') and d.status in ('active', 'extended')
    and not (d.kind = 'filing' and d.created_by is not distinct from v_case.user_id
      and d.label ~ '^(Federal|[A-Z]{2}) filing window: ')
  order by d.due_at, d.id
  limit 1;
  if v_due is not null then
    v_days_remaining := v_step_days;
  end if;

  v_overall := round(v_contract * 0.4 + v_evidence * 0.35 + v_procedural * 0.25)::integer;
  return pg_catalog.jsonb_build_object(
    'overallScore', v_overall,
    'band', case when v_overall < 45 then 'needs_evidence' when v_overall < 75 then 'developing' else 'strong' end,
    'contractScore', v_contract,
    'evidenceScore', v_evidence,
    'proceduralScore', v_procedural,
    'evidenceType', v_evidence_type,
    'evidenceInferred', v_inferred,
    'matchedClauses', v_matches,
    'daysRemaining', case when v_days_remaining is not null then greatest(0, v_days_remaining) end,
    'deadlineWarning', case
      when v_days_remaining is null then null
      when v_days_remaining < 0 then 'passed'
      when v_days_remaining <= v_warning_days then 'soon' end,
    'warningDays', v_warning_days,
    'suggestedInputs', pg_catalog.jsonb_build_object(
      'contract_support', least(5, round(v_contract / 20.0))::integer,
      'documentation', least(5, round(v_evidence / 20.0))::integer,
      'timeliness', least(5, round(v_procedural / 20.0))::integer,
      'witnesses', case when v_evidence_type = 'witness_statements' then 5 else 0 end));
end;
$function$;

create or replace function public.get_case_filing_windows(p_case_id uuid, p_state text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_caller uuid := (select auth.uid());
  v_case public.member_cases%rowtype;
  v_is_owner boolean;
  v_saved_state text;
  v_kinds text[];
  v_state_info jsonb;
  v_state text;
  v_state_source text;
  v_requested_state text;
  v_use_default boolean;
  v_incident_on date;
  v_has_retaliation boolean;
  v_windows jsonb;
  v_zone text;
begin
  perform private.member_pin_require_full_session();
  if v_caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_case_id is null or not private.casework_can_read(p_case_id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;

  select * into v_case
  from public.member_cases
  where id = p_case_id and learning_undone_at is null;
  if not found then
    raise exception 'case not found' using errcode = 'P0002';
  end if;

  if not private.organization_feature_enabled(v_case.organization_id, 'features.cases.wage_claim_deadlines') then
    return pg_catalog.jsonb_build_object('enabled', false, 'windows', '[]'::jsonb);
  end if;

  v_kinds := private.casework_filing_window_kinds(v_case.case_type);
  select exists (
    select 1 from public.casework_retaliation_flags f
    where f.case_id = v_case.id and f.status in ('open', 'confirmed')
  ) into v_has_retaliation;

  if v_has_retaliation then
    select coalesce(pg_catalog.array_agg(distinct k), array[]::text[]) into v_kinds
    from pg_catalog.unnest(v_kinds || array['labor_retaliation', 'fair_employment']::text[]) k;
  end if;

  if coalesce(pg_catalog.array_length(v_kinds, 1), 0) = 0 then
    return pg_catalog.jsonb_build_object(
      'enabled', true,
      'applicable', false,
      'caseId', v_case.id,
      'windows', '[]'::jsonb
    );
  end if;

  v_is_owner := (v_caller = v_case.user_id);

  -- Only the case owner reads their saved filing_state or civic_member_addresses fallback;
  -- staff readers never receive savedFilingState or member_address state.
  v_state_info := private.member_filing_state(v_case.user_id, v_case.organization_id, v_is_owner);
  if coalesce(v_state_info ->> 'country', '') <> 'US' then
    return pg_catalog.jsonb_build_object(
      'enabled', true,
      'applicable', false,
      'caseId', v_case.id,
      'country', v_state_info ->> 'country',
      'windows', '[]'::jsonb
    );
  end if;

  -- The owner's explicit empty choice (Use default) previews what scheduling
  -- without a saved state would track; null recalls the saved state.
  v_use_default := v_is_owner and p_state is not null and pg_catalog.btrim(p_state) = '';
  if v_use_default then
    v_state_info := private.member_filing_state(v_case.user_id, v_case.organization_id, false);
  end if;

  if v_is_owner then
    select cfs.filing_state into v_saved_state
    from private.case_filing_states cfs
    where cfs.case_id = v_case.id;
  else
    v_saved_state := null;
  end if;

  v_requested_state := pg_catalog.upper(nullif(pg_catalog.btrim(coalesce(p_state, '')), ''));
  if v_requested_state is not null
     and v_requested_state <> 'US'
     and exists (select 1 from private.reference_filing_windows w where w.jurisdiction = v_requested_state) then
    v_state := v_requested_state;
    v_state_source := 'selected';
  elsif v_is_owner
     and not v_use_default
     and v_saved_state is not null
     and v_saved_state <> 'US'
     and exists (select 1 from private.reference_filing_windows w where w.jurisdiction = v_saved_state) then
    v_state := v_saved_state;
    v_state_source := 'case_selected';
  else
    v_state := v_state_info ->> 'state';
    v_state_source := v_state_info ->> 'source';
  end if;

  v_zone := coalesce(v_case.time_zone, private.record_time_zone(v_case.organization_id, v_case.chapter_id, null));
  v_incident_on := coalesce(
    v_case.incident_date,
    private.local_day(v_zone, v_case.created_at)
  );

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'jurisdiction', w.jurisdiction,
      'ruleKind', w.rule_kind,
      'periodValue', case when w.verification_status = 'verified' then w.period_value else null end,
      'periodUnit', case when w.verification_status = 'verified' then w.period_unit else null end,
      'extendedPeriodValue', case when w.verification_status = 'verified' then w.extended_period_value else null end,
      'extendedPeriodUnit', case when w.verification_status = 'verified' then w.extended_period_unit else null end,
      'extendedPeriodKind', case when w.verification_status = 'verified' then w.extended_period_kind else null end,
      'deadline', case when w.verification_status = 'verified' then private.casework_filing_window_deadline(v_incident_on, w.period_value, w.period_unit) else null end,
      'extendedDeadline', case when w.verification_status = 'verified' then private.casework_filing_window_deadline(v_incident_on, w.extended_period_value, w.extended_period_unit) else null end,
      'agencyName', w.agency_name,
      'statute', w.statute,
      'verificationStatus', w.verification_status,
      'provenance', w.provenance
    )
    order by
      case when w.jurisdiction = 'US' then 0 else 1 end,
      pg_catalog.array_position(array['labor_retaliation', 'wage_agency', 'wage_court', 'fair_employment']::text[], w.rule_kind)
  ), '[]'::jsonb)
  into v_windows
  from private.reference_filing_windows w
  where w.rule_kind = any(v_kinds)
    and (w.jurisdiction = 'US' or (v_state is not null and w.jurisdiction = v_state));

  return pg_catalog.jsonb_build_object(
    'enabled', true,
    'applicable', true,
    'caseId', v_case.id,
    'incidentOn', v_incident_on,
    'timeZone', v_zone,
    'country', 'US',
    'state', v_state,
    'stateSource', v_state_source,
    'savedFilingState', case when v_is_owner then v_saved_state else null end,
    'windows', v_windows
  );
end;
$function$;

do $inventory$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;

commit;
