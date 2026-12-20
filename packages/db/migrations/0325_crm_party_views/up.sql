-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- CRM opens on the records a member opened last (#243), read from their own
-- `crm.party.viewed` audit events. This index finds a member's latest views
-- without reading the rest of the tenant's audit log.
CREATE INDEX audit_event_party_views
  ON app.audit_event (tenant_id, actor_id, occurred_at DESC)
  WHERE action = 'crm.party.viewed';
