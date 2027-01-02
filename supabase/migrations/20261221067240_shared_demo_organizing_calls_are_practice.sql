-- This edition only. Sixteen calls of the organizing tools take words a visitor
-- types and keep them. For a shared demo person they are practice, as the calls
-- of 20261221067226 and 20261221067252 are: the next visitor would read them.
-- Rollback: supabase/rollback/20261221067240_shared_demo_organizing_calls_are_practice.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

insert into private.shared_demo_practice_calls (path) values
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
  ('/rpc/offer_capacity_commitment');

commit;
