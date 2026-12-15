-- Tests for 20261215150000_member_invitations_invite_only.sql.
-- Run with scripts/test-db.sh (after lockdown.test.sql). Every check raises on failure.

\set ON_ERROR_STOP 1

CREATE FUNCTION pg_temp.act_as(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), false);
  IF p_uid IS NULL THEN SET ROLE anon; ELSE SET ROLE authenticated; END IF;
END $$;

CREATE FUNCTION pg_temp.expect_error(p_sql text, p_like text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM ILIKE p_like THEN RETURN; END IF;
    RAISE EXCEPTION 'Expected error like "%" from [%], got: %', p_like, p_sql, SQLERRM;
  END;
  RAISE EXCEPTION 'Expected error like "%" but [%] succeeded', p_like, p_sql;
END $$;

CREATE FUNCTION pg_temp.expect(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %', p_what; END IF;
END $$;

-- Fixtures: a President and a Secretary created by the database owner --------

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'inv-pres@example.test', '{"name":"Inviting President"}'),
  ('b0000000-0000-4000-8000-000000000002', 'inv-sec@example.test',  '{"name":"Some Secretary"}');
SELECT pg_temp.expect(
  (SELECT count(*) = 2 AND bool_and(role = 'Pending') FROM profiles WHERE id::text LIKE 'b0000000%'),
  'owner inserts without an invitation still land as Pending');
UPDATE profiles SET role = 'President' WHERE id = 'b0000000-0000-4000-8000-000000000001';
UPDATE profiles SET role = 'Secretary' WHERE id = 'b0000000-0000-4000-8000-000000000002';

-- Public sign-up is rejected without an invitation ---------------------------

SET SESSION AUTHORIZATION supabase_auth_admin;
SELECT pg_temp.expect_error(
  $$INSERT INTO auth.users (email, raw_user_meta_data) VALUES ('stranger@example.test', '{"name":"Stranger","role":"President"}')$$,
  '%invitation only%');
RESET SESSION AUTHORIZATION;
SELECT pg_temp.expect(NOT EXISTS (SELECT 1 FROM auth.users WHERE email = 'stranger@example.test'),
  'rejected sign-up leaves no auth user');

-- Only the President can invite or see invitations ---------------------------

SELECT pg_temp.act_as(NULL);
SELECT pg_temp.expect_error($$SELECT create_member_invitation('a@example.test', 'A', 'Treasurer')$$, '%permission denied%');
SELECT pg_temp.expect_error($$SELECT list_members()$$, '%permission denied%');
SELECT pg_temp.expect_error($$SELECT * FROM member_invitations$$, '%permission denied%');

SELECT pg_temp.act_as('b0000000-0000-4000-8000-000000000002');
SELECT pg_temp.expect_error($$SELECT create_member_invitation('a@example.test', 'A', 'Treasurer')$$, '%requires the President role%');
SELECT pg_temp.expect_error($$SELECT cancel_member_invitation('a@example.test')$$, '%requires the President role%');
SELECT pg_temp.expect_error($$SELECT * FROM list_members()$$, '%requires the President role%');
SELECT pg_temp.expect_error($$INSERT INTO member_invitations (email, role) VALUES ('x@example.test', 'President')$$, '%permission denied%');
SELECT pg_temp.expect((SELECT count(*) FROM member_invitations) = 0, 'non-President sees no invitations');
RESET ROLE;

-- President invites ------------------------------------------------------------

SELECT pg_temp.act_as('b0000000-0000-4000-8000-000000000001');
SELECT pg_temp.expect_error($$SELECT create_member_invitation('not-an-email', 'X', 'Treasurer')$$, '%valid email%');
SELECT pg_temp.expect_error($$SELECT create_member_invitation('x@example.test', 'X', 'Pending')$$, '%committee role%');
SELECT pg_temp.expect_error($$SELECT create_member_invitation('x@example.test', 'X', 'Admin')$$, '%committee role%');
SELECT pg_temp.expect_error($$SELECT create_member_invitation('INV-SEC@example.test', 'X', 'Treasurer')$$, '%already has an account%');

SELECT create_member_invitation('  New.Treasurer@Example.TEST ', 'Nita Treasurer', 'Treasurer');
SELECT create_member_invitation('cancel-me@example.test', 'Cancel Me', 'Secretary');
-- Re-inviting refreshes the role instead of failing.
SELECT create_member_invitation('cancel-me@example.test', 'Cancel Me', 'Estate Manager');
SELECT pg_temp.expect(
  (SELECT role = 'Treasurer' AND full_name = 'Nita Treasurer' AND invited_by = auth.uid() AND user_id IS NULL
   FROM member_invitations WHERE email = 'new.treasurer@example.test'),
  'invitation stored lower-case with role and inviter');
SELECT pg_temp.expect(
  (SELECT role FROM member_invitations WHERE email = 'cancel-me@example.test') = 'Estate Manager',
  're-invite updates the role');
SELECT cancel_member_invitation('Cancel-Me@example.test');
SELECT pg_temp.expect(NOT EXISTS (SELECT 1 FROM member_invitations WHERE email = 'cancel-me@example.test'),
  'unused invitation can be cancelled');
RESET ROLE;

-- Invited user is created through Supabase Auth and gets the invited role -----

SET SESSION AUTHORIZATION supabase_auth_admin;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('b0000000-0000-4000-8000-000000000003', 'new.treasurer@example.test', '{"role":"President"}');
-- The cancelled invitation no longer lets that email in.
SELECT pg_temp.expect_error(
  $$INSERT INTO auth.users (email) VALUES ('cancel-me@example.test')$$, '%invitation only%');
RESET SESSION AUTHORIZATION;

SELECT pg_temp.expect(
  (SELECT role = 'Treasurer' AND full_name = 'Nita Treasurer' FROM profiles WHERE id = 'b0000000-0000-4000-8000-000000000003'),
  'invited user gets invited role (not metadata role) and invited name');
SELECT pg_temp.expect(
  (SELECT user_id = 'b0000000-0000-4000-8000-000000000003' AND accepted_at IS NOT NULL
   FROM member_invitations WHERE email = 'new.treasurer@example.test'),
  'invitation is marked used');

-- A used invitation cannot be reused, cancelled, or re-issued ------------------

SELECT pg_temp.act_as('b0000000-0000-4000-8000-000000000001');
SELECT cancel_member_invitation('new.treasurer@example.test');
SELECT pg_temp.expect(EXISTS (SELECT 1 FROM member_invitations WHERE email = 'new.treasurer@example.test'),
  'used invitation is kept as a record');
SELECT pg_temp.expect_error($$SELECT create_member_invitation('new.treasurer@example.test', 'N', 'President')$$, '%already has an account%');

-- list_members shows invitation and sign-in state -----------------------------

SELECT pg_temp.expect(
  (SELECT invited_at IS NOT NULL AND last_sign_in_at IS NULL AND role = 'Treasurer'
   FROM list_members() WHERE id = 'b0000000-0000-4000-8000-000000000003'),
  'list_members shows invited, not yet signed in');
SELECT pg_temp.expect(
  (SELECT invited_at IS NULL FROM list_members() WHERE id = 'b0000000-0000-4000-8000-000000000002'),
  'self-registered member has no invitation');
RESET ROLE;

SELECT pg_temp.expect(
  (SELECT count(*) FROM audit_log WHERE action IN ('Member Invited', 'Invitation Cancelled')
     AND actor_id = 'b0000000-0000-4000-8000-000000000001') = 4,
  'invites and cancellations are audited');

\echo 'member_invitations.test.sql: all checks passed'
