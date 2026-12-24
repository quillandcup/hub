-- The admin read policy on access_events called is_admin() once per row. On a log of hundreds of thousands of
-- rows that took admin_adoption_summary() past the 8s statement timeout, so the Adoption numbers disappeared
-- from /admin/analytics. Wrapped in a sub-select, Postgres evaluates it once per query. Who can read is unchanged.

set lock_timeout = '5s';

ALTER POLICY "Admins can view all access events" ON public.access_events
  USING ((SELECT public.is_admin()));
