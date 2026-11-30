set lock_timeout = '5s';

-- Sponsored access for the assistant. The assistant holds members.sponsorship.read and .write (src/lib/permissions.ts:
-- the admin's list less ASSISTANT_WITHHELD), but 20271201200001 let only is_admin() read and write the table, so an
-- assistant's own client saw nothing and a save failed. Row-level security now follows the permission the way
-- permissions-for-resources.md says: a role helper beside is_admin(), never a widened is_admin().
--
--   * is_assistant(): true for a signed-in user who holds the assistant role (user_roles), like is_community_manager().
--     New, and used here only; other admin tables stay admin-only until each is opened on purpose (docs/TODO.md,
--     "Back the assistant role in the database").
--   * sponsored_access: four new permissive policies for the assistant beside the admin ones (write covers record,
--     change, end and delete, so all four operations). The audit trigger already logs the assistant as staff.
--
-- Expand only: a new function and new permissive policies; nothing is removed or narrowed for any role.

CREATE FUNCTION public.is_assistant()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $function$
  SELECT public.user_has_any_role(auth.uid(), ARRAY['assistant']);
$function$;

REVOKE ALL ON FUNCTION public.is_assistant() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_assistant() TO authenticated, service_role;

COMMENT ON FUNCTION public.is_assistant() IS
  'True for a signed-in user who holds the assistant role. Use in policies beside is_admin(), only on the tables the assistant''s permissions cover; never widen is_admin() instead.';

CREATE POLICY "Assistants can view sponsored_access" ON public.sponsored_access
  FOR SELECT TO authenticated USING ((SELECT public.is_assistant()));
CREATE POLICY "Assistants can insert sponsored_access" ON public.sponsored_access
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_assistant()));
CREATE POLICY "Assistants can update sponsored_access" ON public.sponsored_access
  FOR UPDATE TO authenticated USING ((SELECT public.is_assistant())) WITH CHECK ((SELECT public.is_assistant()));
CREATE POLICY "Assistants can delete sponsored_access" ON public.sponsored_access
  FOR DELETE TO authenticated USING ((SELECT public.is_assistant()));
