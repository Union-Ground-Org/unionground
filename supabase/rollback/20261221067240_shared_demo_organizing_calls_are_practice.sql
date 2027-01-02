-- Undo: takes the sixteen organizing calls off the practice list.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

delete from private.shared_demo_practice_calls as p using (values
  ('/rpc/create_organizing_campaign'),
  ('/rpc/set_organizing_campaign_status'),
  ('/rpc/transition_organizing_campaign'),
  ('/rpc/record_resistance_incident'),
  ('/rpc/open_organizing_bargaining_cycle'),
  ('/rpc/transition_organizing_bargaining_cycle'),
  ('/rpc/schedule_organizing_bargaining_session'),
  ('/rpc/record_organizing_bargaining_session_outcome'),
  ('/rpc/create_organizing_bargaining_proposal'),
  ('/rpc/transition_organizing_bargaining_proposal'),
  ('/rpc/record_organizing_ratification'),
  ('/rpc/correct_organizing_ratification'),
  ('/rpc/record_organizing_first_contract'),
  ('/rpc/resolve_ratification_integrity_hold'),
  ('/rpc/create_learning_session'),
  ('/rpc/offer_capacity_commitment')
) as added(path) where p.path = added.path;

commit;
