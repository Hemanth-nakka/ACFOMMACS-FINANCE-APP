/*
# Committee member profiles + admin role management

1. Purpose
   Let the committee manage its own accounts: every signed-up user gets a
   profile row, the President can view all members and change their roles
   after signup, and the app reads each user's current role from this table
   (instead of from signup-time metadata, which could go stale).

2. New Tables
   - `profiles`: one row per committee member.
     - `id` (uuid, PK, references auth.users)
     - `email` (text)
     - `full_name` (text)
     - `role` (text: 'Estate Manager' | 'Secretary' | 'President' | 'Treasurer')
     - `created_at` (timestamp)

3. New Functions
   - `handle_new_user()` — SECURITY DEFINER trigger on auth.users inserts that
     automatically creates a matching profile row, seeding name and role from
     the signup metadata.
   - `set_member_role(target_id uuid, new_role text)` — SECURITY DEFINER RPC
     that lets only the current President change a member's role, with the new
     role validated against the allowed list. This is the only server-sanctioned
     path for role changes; direct UPDATE on profiles.role is not granted.

4. Security
   - RLS enabled on `profiles`.
   - SELECT: any authenticated committee member can see the member list.
   - INSERT: a user can create only their own profile row (fallback safety).
   - UPDATE: users may correct only their own full_name (role column NOT in the
     UPDATE grant); role changes go exclusively through `set_member_role`.
   - No DELETE policy: member rows are not removable from the app.
   - `set_member_role` is revoked from PUBLIC/anon and granted to authenticated
     only; it re-checks the caller is President inside the function body.

5. Notes
   - Trigger is idempotent (ON CONFLICT DO NOTHING) and safe to re-run.
   - The first member to sign up chooses their role at signup (e.g. President),
     which the trigger copies into their profile.
*/

CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  full_name text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT 'Estate Manager',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON profiles TO authenticated;
GRANT INSERT (id, email, full_name, role) ON profiles TO authenticated;
GRANT UPDATE (full_name) ON profiles TO authenticated;

DROP POLICY IF EXISTS "profiles_select" ON profiles;
CREATE POLICY "profiles_select" ON profiles
FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "profiles_insert_own" ON profiles;
CREATE POLICY "profiles_insert_own" ON profiles
FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_update_own_name" ON profiles;
CREATE POLICY "profiles_update_own_name" ON profiles
FOR UPDATE TO authenticated
USING (auth.uid() = id)
WITH CHECK (auth.uid() = id);

-- Auto-create a profile whenever a new auth user appears
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    coalesce(NEW.email, ''),
    coalesce(NEW.raw_user_meta_data ->> 'name', ''),
    coalesce(NEW.raw_user_meta_data ->> 'role', 'Estate Manager')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- President-only role management
CREATE OR REPLACE FUNCTION public.set_member_role(target_id uuid, new_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (SELECT role FROM public.profiles WHERE id = auth.uid()) <> 'President' THEN
    RAISE EXCEPTION 'Only the President can change committee roles';
  END IF;
  IF new_role NOT IN ('Estate Manager', 'Secretary', 'President', 'Treasurer') THEN
    RAISE EXCEPTION 'Invalid role';
  END IF;
  UPDATE public.profiles SET role = new_role WHERE id = target_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_member_role(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_member_role(uuid, text) TO authenticated;
