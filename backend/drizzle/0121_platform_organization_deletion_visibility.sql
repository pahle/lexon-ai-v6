DROP FUNCTION auth.lexon_platform_organization(uuid);
--> statement-breakpoint
CREATE FUNCTION auth.lexon_platform_organization(org_id uuid) RETURNS TABLE(id uuid, name text, slug text, state text, member_count int, owner_email text, created_at timestamp, require2fa boolean, invitation_id uuid, invitation_status text, invitation_expires_at timestamp, deletion_job_id uuid, deletion_status text, deletion_error_code text, deletion_created_at timestamptz, deletion_started_at timestamptz, deletion_completed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, auth, app, pg_temp AS $$
WITH p AS (
  SELECT o.id, o.name, o.slug, o.state, o.created_at, o.require2fa FROM auth.organization o
  WHERE o.id = org_id AND o.kind = 'team'
), latest_deletion AS (
  SELECT DISTINCT ON (j.org_id) j.org_id,j.id,j.status,j.error_code,j.created_at,j.started_at,j.completed_at
  FROM app.organization_deletion_jobs j ORDER BY j.org_id,j.created_at DESC,j.id DESC
)
SELECT p.id, p.name, p.slug, p.state, (SELECT count(*)::int FROM auth.member m WHERE m.organization_id = p.id), CASE WHEN p.state = 'active' THEN
    (SELECT u.email FROM auth.member m JOIN auth."user" u ON u.id = m.user_id
      WHERE m.organization_id = p.id AND m.role = 'owner' ORDER BY m.created_at, m.user_id LIMIT 1)
  ELSE
    (SELECT i.email FROM auth.invitation i
      WHERE i.organization_id = p.id AND i.purpose = 'first_owner' AND i.replaced_by_invitation_id IS NULL LIMIT 1)
  END, p.created_at,
  CASE WHEN p.state = 'active' THEN p.require2fa END,
  i.id, i.status, i.expires_at,
  d.id,d.status,d.error_code,d.created_at,d.started_at,d.completed_at
FROM p
LEFT JOIN auth.invitation i ON p.state = 'provisioning' AND i.organization_id = p.id
  AND i.purpose = 'first_owner' AND i.replaced_by_invitation_id IS NULL
LEFT JOIN latest_deletion d ON d.org_id=p.id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.lexon_platform_organization(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.lexon_platform_organization(uuid) TO lexon_auth;
