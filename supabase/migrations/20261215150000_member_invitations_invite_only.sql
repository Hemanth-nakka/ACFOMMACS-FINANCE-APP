/*
# Admin invitations and invite-only sign-up

1. Purpose
   Let the President onboard committee members from Admin Settings, with their
   role chosen up front, and stop strangers creating accounts.

2. New table
   - `member_invitations`: one row per invited email (lower-case). Records the
     intended role, who invited them and when, and the auth user it was
     consumed by. Readable by the President only; written by functions only.

3. Changed trigger
   - `handle_new_user()` now:
     - gives an invited email its invited role and marks the invitation used;
     - REJECTS a new auth user that has no invitation when the insert comes from
       Supabase Auth (session user `supabase_auth_admin`: public sign-up, the
       dashboard's "Add user", admin API). This is the database-level backstop
       for "Allow new users to sign up = off" in the dashboard.
     - still accepts direct SQL inserts by the database owner, as `Pending`.

4. New functions (President only, via `_require_role`)
   - `create_member_invitation(email, full_name, role)`: records or refreshes an
     invitation. Fails if that email already has an account.
   - `cancel_member_invitation(email)`: removes an unused invitation. Used by the
     server when sending the invite fails, so no stale invitation is left.
   - `list_members()`: profiles plus `invited_at` / `last_sign_in_at`, so the
     President can see who has not accepted yet.

5. Notes
   - The Vercel function `api/invite-member.ts` calls `create_member_invitation`
     with the President's own token (the role check stays in the database), then
     uses the service role key server-side to create the auth user.
*/

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.member_invitations (
  email text PRIMARY KEY
    CHECK (email = lower(btrim(email)) AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  full_name text NOT NULL DEFAULT '' CHECK (char_length(full_name) <= 120),
  role text NOT NULL CHECK (role IN ('Estate Manager', 'Secretary', 'President', 'Treasurer')),
  invited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  invited_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  accepted_at timestamptz
);

ALTER TABLE public.member_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_invitations FROM anon, authenticated;
GRANT SELECT ON public.member_invitations TO authenticated;

DROP POLICY IF EXISTS "member_invitations_select_president" ON public.member_invitations;
CREATE POLICY "member_invitations_select_president" ON public.member_invitations
FOR SELECT TO authenticated
USING (public.current_app_role() = 'President');

-- ---------------------------------------------------------------------------
-- Sign-up trigger: invited role, or reject
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.member_invitations%ROWTYPE;
  v_meta_name text := left(coalesce(NEW.raw_user_meta_data ->> 'name', ''), 120);
BEGIN
  SELECT * INTO v_inv
  FROM public.member_invitations
  WHERE email = lower(btrim(coalesce(NEW.email, ''))) AND user_id IS NULL
  FOR UPDATE;

  IF FOUND THEN
    INSERT INTO public.profiles (id, email, full_name, role)
    VALUES (NEW.id, coalesce(NEW.email, ''), coalesce(nullif(v_meta_name, ''), v_inv.full_name), v_inv.role)
    ON CONFLICT (id) DO NOTHING;
    UPDATE public.member_invitations
    SET user_id = NEW.id, accepted_at = now()
    WHERE email = v_inv.email;
    RETURN NEW;
  END IF;

  -- session_user is the login role even inside SECURITY DEFINER. Supabase Auth
  -- always connects as supabase_auth_admin, so this covers every sign-up path.
  IF session_user = 'supabase_auth_admin' THEN
    RAISE EXCEPTION 'Sign-up is by invitation only. Ask the President to invite %.', NEW.email
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (NEW.id, coalesce(NEW.email, ''), v_meta_name, 'Pending')
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- President-only functions
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_member_invitation(p_email text, p_full_name text, p_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := btrim(coalesce(p_full_name, ''));
BEGIN
  PERFORM public._require_role(ARRAY['President']);
  IF v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    RAISE EXCEPTION 'Enter a valid email address' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'Name is too long (120 characters max)' USING ERRCODE = '22023';
  END IF;
  IF p_role IS NULL OR p_role NOT IN ('Estate Manager', 'Secretary', 'President', 'Treasurer') THEN
    RAISE EXCEPTION 'Choose a committee role for the invitation' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(email) = v_email) THEN
    RAISE EXCEPTION '% already has an account. Change their role in the member list instead.', v_email
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.member_invitations (email, full_name, role, invited_by, invited_at, user_id, accepted_at)
  VALUES (v_email, v_name, p_role, auth.uid(), now(), NULL, NULL)
  ON CONFLICT (email) DO UPDATE
  SET full_name = EXCLUDED.full_name,
      role = EXCLUDED.role,
      invited_by = EXCLUDED.invited_by,
      invited_at = EXCLUDED.invited_at,
      user_id = NULL,
      accepted_at = NULL;

  PERFORM public._write_audit(NULL, 'Member Invited', format('%s as %s', v_email, p_role));
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_member_invitation(p_email text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public._require_role(ARRAY['President']);
  DELETE FROM public.member_invitations
  WHERE email = lower(btrim(coalesce(p_email, ''))) AND user_id IS NULL;
  IF FOUND THEN
    PERFORM public._write_audit(NULL, 'Invitation Cancelled', lower(btrim(p_email)));
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_members()
RETURNS TABLE (
  id uuid,
  email text,
  full_name text,
  role text,
  created_at timestamptz,
  invited_at timestamptz,
  last_sign_in_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public._require_role(ARRAY['President']);
  RETURN QUERY
  SELECT p.id, p.email, p.full_name, p.role, p.created_at, i.invited_at, u.last_sign_in_at
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  LEFT JOIN public.member_invitations i ON i.user_id = p.id
  ORDER BY p.created_at;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_member_invitation(text, text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.cancel_member_invitation(text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.list_members() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_member_invitation(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_member_invitation(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_members() TO authenticated;
