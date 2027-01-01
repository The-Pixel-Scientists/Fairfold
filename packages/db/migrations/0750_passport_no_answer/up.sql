-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0750, up: a document an organisation gave no answer about reached
-- the funder as one it said it does not have (#1212). The funder's copy now
-- keeps which of the two it was. Replaced as its owner, as in migration 0596.

GRANT SELECT (not_held) ON passport.share_document TO owner_passport_deliver_share;

GRANT CREATE ON SCHEMA passport TO owner_passport_deliver_share;
SET LOCAL ROLE owner_passport_deliver_share;
CREATE OR REPLACE FUNCTION passport.deliver_share(share_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  caller CONSTANT uuid := app.current_tenant_id();
  answer record;
  received CONSTANT uuid := pg_catalog.gen_random_uuid();
BEGIN
  SELECT s.id, s.request_id, s.status, s.sections, s.shared_content, c.funder_tenant_id
    INTO answer
    FROM passport.share s
    JOIN passport.funder_connection c ON c.tenant_id = s.tenant_id AND c.id = s.connection_id
   WHERE s.tenant_id = caller AND s.id = deliver_share.share_id
     AND s.status IN ('approved', 'refused')
     AND (s.status = 'refused' OR c.stopped_at IS NULL);
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  -- Both workspaces: the organisation's own, and the one whose request this answers.
  IF (SELECT pg_catalog.count(*) FROM app.tenant t JOIN app.tenant_module m ON m.tenant_id = t.id
       WHERE t.id IN (caller, answer.funder_tenant_id) AND t.status = 'active'
         AND m.module = 'passport' AND m.enabled) <> 2 THEN
    RETURN false;
  END IF;
  UPDATE passport.profile_request r
     SET status = CASE answer.status WHEN 'approved' THEN 'received' ELSE 'refused' END,
         answered_at = pg_catalog.now()
   WHERE r.id = answer.request_id AND r.tenant_id = answer.funder_tenant_id
     AND r.status = 'open' AND r.opened_at IS NOT NULL
     AND r.closes_on >= current_date;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF answer.status = 'refused' THEN
    RETURN true;
  END IF;
  INSERT INTO passport.received_profile (tenant_id, id, request_id, source_tenant_id, sections,
                                         shared_content)
    VALUES (answer.funder_tenant_id, received, answer.request_id, caller, answer.sections,
            answer.shared_content);
  INSERT INTO passport.received_person (tenant_id, received_id, position, name, role, is_trustee,
                                        is_main_contact, is_signatory, started_on)
    SELECT answer.funder_tenant_id, received, p.position, p.name, p.role, p.is_trustee,
           p.is_main_contact, p.is_signatory, p.started_on
      FROM passport.share_person p
     WHERE p.tenant_id = caller AND p.share_id = answer.id;
  INSERT INTO passport.received_document (tenant_id, received_id, position, title, approved_on,
                                          expires_on, not_held, source_document_id)
    SELECT answer.funder_tenant_id, received, d.position, d.title, v.approved_on, d.expires_on,
           d.not_held, d.id
      FROM passport.share_document d
      LEFT JOIN passport.document_version v ON v.tenant_id = d.tenant_id AND v.id = d.version_id
     WHERE d.tenant_id = caller AND d.share_id = answer.id;
  RETURN true;
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA passport FROM owner_passport_deliver_share;

-- Copies funders already have. The owner reads and writes past row-level
-- security only for this statement, so it reaches every workspace's.
ALTER TABLE passport.share_document NO FORCE ROW LEVEL SECURITY;
ALTER TABLE passport.received_document NO FORCE ROW LEVEL SECURITY;
UPDATE passport.received_document r SET not_held = false
  FROM passport.share_document d
 WHERE d.id = r.source_document_id AND r.not_held AND NOT d.not_held;
ALTER TABLE passport.received_document FORCE ROW LEVEL SECURITY;
ALTER TABLE passport.share_document FORCE ROW LEVEL SECURITY;
