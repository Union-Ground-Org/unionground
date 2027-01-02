-- #12755 (REQ-UNIONGROUND-REWARD-THEMES-FERN-AUBERGINE-COBALT-SIGNAL-WEB-AND-APPS-20261207):
-- the project chose on December 7, 2026 (project decision, items 2,
-- 3, 10 and 12, and project decision, answers 1, 2 and 4) that
-- Fern, Aubergine and gold, and Cobalt Signal are catalog rewards, on the
-- website and in the iPhone and Android apps. This adds the three theme items
-- to the free cosmetics catalog. Until points prices exist (#12754) they are
-- earned the way the catalog grants today: an organization administrator's
-- grant with a reason (grant_free_cosmetic already takes any current catalog
-- key). No milestone awards them.
--
-- Insert only: no function, constraint or grant changes, so it commutes with
-- the other free cosmetic migrations. The kind check already allows `theme`,
-- and set_free_cosmetic already accepts it once the person holds an award.
-- Each surface offers a theme only once it can render it; a client that cannot
-- render a key ignores it (src/lib/freeCosmetics.js, apps/mobile
-- src/lib/nativeCosmetics.ts), so listing all three now shows nothing that is
-- not built.
begin;

set local lock_timeout = '5s';

insert into private.free_cosmetic_catalog(key,kind,label_en,label_es)
values ('aubergine-gold','theme','Aubergine and gold','Berenjena y oro'),
       ('cobalt-signal','theme','Cobalt Signal','Cobalt Signal'),
       ('fern','theme','Fern','Fern');

commit;
