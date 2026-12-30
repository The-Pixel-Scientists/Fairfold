// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every migration's down.sql undoes exactly what its up.sql does. As
// migrator, inside one transaction that is rolled back at the end, this
// takes a snapshot of the schema, runs every down from the newest, then
// every up from the oldest, and checks the schema after each up matches the
// snapshot taken before the matching down.

import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER, SqlFolderMigrationProvider } from '../scripts/migrations.ts';
import { connectionSettings } from './connect.ts';

/**
 * One line for each object in every schema but PostgreSQL's own: schemas,
 * relations, columns, constraints, indexes, policies, triggers, functions,
 * types and default privileges, with owners and grants.
 */
async function snapshot(trx: Kysely<unknown>): Promise<string[]> {
  const { rows } = await sql<{ line: string }>`
    WITH s AS (
      SELECT oid, nspname FROM pg_catalog.pg_namespace
       WHERE NOT pg_catalog.starts_with(nspname, 'pg_') AND nspname <> 'information_schema'
    )
    SELECT line FROM (
      SELECT 'schema ' || nspname || ' ' || nspowner::regrole || ' ' || COALESCE(nspacl::text, '')
        FROM pg_catalog.pg_namespace WHERE oid IN (SELECT oid FROM s)
      UNION ALL
      SELECT 'relation ' || s.nspname || '.' || c.relname || ' ' || c.relkind::text || ' '
             || c.relowner::regrole || ' ' || COALESCE(c.relacl::text, '') || ' rls '
             || c.relrowsecurity || ' ' || c.relforcerowsecurity || ' '
             || COALESCE(c.reloptions::text, '')
        FROM pg_catalog.pg_class c JOIN s ON s.oid = c.relnamespace
      UNION ALL
      SELECT 'column ' || a.attrelid::regclass || '.' || a.attname || ' '
             || pg_catalog.format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull || ' '
             || COALESCE(pg_catalog.pg_get_expr(d.adbin, d.adrelid), '') || ' '
             || COALESCE(a.attacl::text, '')
        FROM pg_catalog.pg_attribute a
        JOIN pg_catalog.pg_class c ON c.oid = a.attrelid JOIN s ON s.oid = c.relnamespace
        LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attnum > 0 AND NOT a.attisdropped
      UNION ALL
      SELECT 'constraint ' || s.nspname || '.' || o.conname || ' on ' || o.conrelid::regclass
             || ' ' || pg_catalog.pg_get_constraintdef(o.oid)
        FROM pg_catalog.pg_constraint o JOIN s ON s.oid = o.connamespace
      UNION ALL
      SELECT 'index ' || pg_catalog.pg_get_indexdef(i.indexrelid)
        FROM pg_catalog.pg_index i
        JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid JOIN s ON s.oid = c.relnamespace
      UNION ALL
      SELECT 'policy ' || p.polrelid::regclass || ' ' || p.polname || ' ' || p.polcmd::text || ' '
             || p.polpermissive || ' ' || p.polroles::regrole[]::text || ' '
             || COALESCE(pg_catalog.pg_get_expr(p.polqual, p.polrelid), '') || ' '
             || COALESCE(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid), '')
        FROM pg_catalog.pg_policy p
        JOIN pg_catalog.pg_class c ON c.oid = p.polrelid JOIN s ON s.oid = c.relnamespace
      UNION ALL
      SELECT 'trigger ' || pg_catalog.pg_get_triggerdef(t.oid)
        FROM pg_catalog.pg_trigger t
        JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid JOIN s ON s.oid = c.relnamespace
       WHERE NOT t.tgisinternal
      UNION ALL
      SELECT 'function ' || p.oid::regprocedure || ' ' || p.proowner::regrole || ' '
             || COALESCE(p.proacl::text, '') || ' '
             || CASE WHEN p.prokind IN ('f', 'p') THEN pg_catalog.pg_get_functiondef(p.oid)
                     ELSE p.prokind::text END
        FROM pg_catalog.pg_proc p JOIN s ON s.oid = p.pronamespace
      UNION ALL
      SELECT 'type ' || t.oid::regtype || ' ' || t.typtype::text || ' ' || t.typowner::regrole || ' '
             || COALESCE(t.typacl::text, '') || ' '
             || COALESCE((SELECT pg_catalog.string_agg(e.enumlabel::text, ',' ORDER BY e.enumsortorder)
                            FROM pg_catalog.pg_enum e WHERE e.enumtypid = t.oid), '')
        FROM pg_catalog.pg_type t JOIN s ON s.oid = t.typnamespace
      UNION ALL
      SELECT 'default privileges ' || d.defaclrole::regrole || ' '
             || COALESCE(d.defaclnamespace::regnamespace::text, '') || ' '
             || d.defaclobjtype::text || ' ' || d.defaclacl::text
        FROM pg_catalog.pg_default_acl d
    ) objects (line)
    ORDER BY line COLLATE "C"
  `.execute(trx);
  return rows.map((row) => row.line);
}

/**
 * A day's partition of pgboss.queue_stats, or one of its indexes. 0024's up
 * makes them for today and tomorrow by pgboss.job_now() and pg-boss makes
 * more as days pass, so they differ from a snapshot taken on an older
 * database. Its down drops them with the schema pgboss, which the empty
 * schema check below proves.
 */
const STATS_DAY = /(?<![\w$])pgboss\.queue_stats_\d{8}(?:_pkey|_[a-z_]+_idx)?(?![\w$])/;

/** The snapshot without lines about a day's partition of queue statistics. */
async function stableSnapshot(trx: Kysely<unknown>): Promise<string[]> {
  return (await snapshot(trx)).filter((line) => !STATS_DAY.test(line));
}

describe('migrations', { timeout: 300_000 }, () => {
  it('each down.sql restores exactly the schema from before its up.sql', async () => {
    const provider = new SqlFolderMigrationProvider(MIGRATIONS_FOLDER);
    const found = await provider.getMigrations();
    const migrations = Object.keys(found)
      .sort()
      .map((name) => ({ name, ...found[name] }));
    expect(migrations.length).toBeGreaterThan(0);

    const db = new Kysely<unknown>({
      dialect: new PostgresDialect({
        pool: new pg.Pool({ ...connectionSettings('migrator'), max: 1 }),
      }),
    });
    const trx = await db.startTransaction().execute();
    try {
      // Auth events are append-only, and 0023's down refuses while any it
      // cannot express exist (rollback-0023.test.ts), which the API's tests
      // leave behind. The round trip starts with none, as a fresh database
      // does; TRUNCATE, which only the owner may run, is rolled back below.
      await sql`TRUNCATE auth.audit_copy_pending, auth.audit_event`.execute(trx);
      // Likewise 0026's down refuses while a module switch or a configuration
      // version has the operator as its author, and 0021's while a switch
      // names a wave 1 tool, which tenant creation, the operator's backfill
      // and their tests leave behind. Row-level security hides those rows
      // from migrator, so TRUNCATE them too. And 0079's down refuses while
      // any forms table holds a row, which the forms tests leave behind; form
      // versions refer to configuration versions, so they go in the same
      // TRUNCATE, with the events (0285) that name a form for sign-ups and
      // every volunteers, people and membership table: a role (0410), a
      // vacancy (0425) and a grade (0448) name a form, and the downs of the
      // three tools refuse while any table of theirs holds a row.
      await sql`TRUNCATE app.tenant_module, app.config_version, forms.form, forms.form_version,
                         forms.response, forms.respondent_token, forms.response_note,
                         forms.form_watcher, engage.event, engage.event_attendee,
                         volunteers.setting, volunteers.stage, volunteers.requirement,
                         volunteers.list_item, volunteers.role, volunteers.role_requirement,
                         volunteers.volunteer, volunteers.involvement, volunteers.stage_move,
                         volunteers.evidence, volunteers.thanks, volunteers.shift,
                         volunteers.booking, volunteers.hours, volunteers.expense_claim,
                         volunteers.expense_item, volunteers.receipt, volunteers.reminder,
                         volunteers.notice,
                         people.setting, people.stage, people.list_item, people.vacancy,
                         people.panel_member, people.criterion, people.wanted_document,
                         people.question, people.candidate, people.stage_move, people.sheet,
                         people.score, people.slot, people.offer, people.offer_check,
                         people.document, people.monitoring_response, people.notice,
                         people.reference, people.reference_answer, people.named_referee,
                         membership.setting, membership.grade,
                         membership.list_item, membership.member,
                         membership.contact, membership.application,
                         membership.term, membership.charge,
                         membership.payment, membership.notice,
                         membership.event, membership.event_price,
                         membership.booking, membership.plan,
                         membership.goal, membership.activity,
                         membership.evidence, membership.review,
                         membership.review_member,
                         membership.directory_entry`.execute(trx);
      // And theirs refuse while a job of theirs waits, with no worker to run it.
      await sql`DELETE FROM pgboss.job WHERE name LIKE '%volunteers%' OR name LIKE '%people%' OR name LIKE '%membership%'`.execute(
        trx,
      );
      // And 0021's while a membership holds a wave 1 role, which the wave 1
      // seed's tests leave behind. Empty the memberships and every table
      // that refers to them.
      await sql`TRUNCATE app.membership CASCADE`.execute(trx);
      // And 0033's down refuses while a party is erased, which the erasure
      // tests leave behind. Erased parties cannot be changed back, so empty
      // the party tables and every table that refers to them.
      await sql`TRUNCATE party.party CASCADE`.execute(trx);
      // And 0041's down refuses while a file is withheld or erased. Empty
      // app.file and every table that refers to it.
      await sql`TRUNCATE app.file CASCADE`.execute(trx);
      // And 0045's down refuses while a release email job waits, which the
      // decision tests leave behind with no worker to run them.
      await sql`DELETE FROM pgboss.job WHERE name LIKE 'grants.release_email%'`.execute(trx);
      // And 0098's down refuses while an outbox relay job waits, which the
      // outbox and publish tests leave behind.
      await sql`DELETE FROM pgboss.job
                 WHERE name IN ('platform.outbox_relay', 'platform.outbox_relay.dead',
                                'platform.outbox_tenant', 'platform.outbox_tenant.dead',
                                'outbox.probe', 'outbox.probe.dead')`.execute(trx);
      // And 0294's down refuses while a warehouse feed job waits, which the
      // feed tests leave behind with no worker to run them.
      await sql`DELETE FROM pgboss.job WHERE name LIKE 'platform.warehouse_%'`.execute(trx);
      // And 0430's down refuses while an upload scan job waits, which the
      // upload tests leave behind with no worker to run them.
      await sql`DELETE FROM pgboss.job WHERE name LIKE 'platform.upload_scan%'`.execute(trx);
      // And 0064's down refuses while a tenant has set an import period,
      // which the crm retention tests leave behind; row-level security hides
      // the settings from migrator.
      await sql`TRUNCATE app.retention_policy`.execute(trx);
      // And 0063's and 0109's downs refuse while a crm table holds a row,
      // which the crm tests leave behind.
      await sql`TRUNCATE crm.list, crm.list_member, crm.segment, crm.interaction,
                         crm.merge_record_row, crm.merge_record, crm.import_job, crm.import_row,
                         crm.external_reference, crm.duplicate_dismissal`.execute(trx);
      // And 0067's down refuses while any impact table holds a row, which
      // the impact tests leave behind.
      await sql`TRUNCATE impact.framework, impact.outcome, impact.indicator, impact.target,
                         impact.result, impact.result_evidence,
                         impact.reported_figure, impact.reported_figure_evidence,
                         impact.learning_note`.execute(trx);
      // And 0423's and 0424's downs refuse while a job of theirs waits, which
      // the money owed and accounts link tests leave behind. Their rows went
      // with party and membership.
      await sql`DELETE FROM pgboss.job
                 WHERE name LIKE 'finance.%' OR name LIKE 'platform.finance_%'`.execute(trx);
      // And 0409's and 0563's downs refuse while any funds table holds a
      // row, which the funds tests leave behind.
      await sql`TRUNCATE funds.settings, funds.period, funds.fund, funds.fund_programme,
                         funds.budget, funds.allocation, funds.budget_move,
                         funds.fund_task, funds.accounts_figure, funds.charge_rule,
                         funds.fund_charge, funds.entry, funds.figure_left_out,
                         funds.donor_view`.execute(trx);
      // And 0444's down refuses while any dca table holds a row, which the
      // dca tests leave behind.
      await sql`TRUNCATE dca.settings, dca.project, dca.milestone, dca.team_member, dca.partner,
                         dca.budget_line, dca.cost, dca.purchase, dca.quote,
                         dca.purchase_approval, dca.contract, dca.contract_payment, dca.document,
                         dca.support, dca.shared_cost, dca.project_task`.execute(trx);
      // And 0446's down refuses while any fundraising table holds a row, which
      // the fundraising tests leave behind, or while a thank-you waits to go.
      await sql`TRUNCATE fundraising.settings, fundraising.campaign, fundraising.ask,
                         fundraising.promise, fundraising.promise_date, fundraising.legacy,
                         fundraising.gift_import, fundraising.gift, fundraising.declaration,
                         fundraising.claim, fundraising.claim_line,
                         fundraising.small_line, fundraising.letter,
                         fundraising.letter_gift, fundraising.ask_task,
                         fundraising.payment_source, fundraising.payment,
                         fundraising.deposit`.execute(trx);
      await sql`DELETE FROM pgboss.job
                 WHERE name LIKE 'fundraising.%' OR name LIKE 'platform.fundraising_%'`.execute(
        trx,
      );
      // And 0163's and 0164's downs refuse while any governance table holds
      // a row, which the governance tests leave behind; programme cases
      // (0286) and award decisions (0387) name board decisions, and what
      // names an award decision goes with it.
      await sql`TRUNCATE governance.board, governance.meeting, governance.agenda_item,
                         governance.decision_record, governance.delegation_rule,
                         governance.board_member, governance.declared_interest,
                         governance.vote, governance.decision_subject,
                         grants.reference_setting, grants.named_referee, grants.reference,
                         grants.reference_answer, grants.programme_area, grants.programme_case, grants.programme_terms,
                         governance.meeting_task, governance.meeting_attendance
                CASCADE`.execute(trx);
      // And 0173's down refuses while an engage table holds a row, which
      // the engage tests leave behind.
      await sql`TRUNCATE engage.mailing, engage.delivery, engage.story, engage.story_consent,
                         engage.public_page, engage.service_link CASCADE`.execute(trx);
      // And 0420's and 0421's downs refuse while a passport table holds a
      // row or a job waits, which the passport tests leave behind.
      await sql`TRUNCATE passport.profile, passport.extra_detail, passport.profile_person,
                         passport.document_kind, passport.document, passport.document_version,
                         passport.document_reminder, passport.profile_year,
                         passport.bank_evidence, passport.request_template,
                         passport.profile_request, passport.received_profile,
                         passport.received_person, passport.received_document,
                         passport.funder_connection, passport.share, passport.share_person,
                         passport.share_document`.execute(trx);
      await sql`DELETE FROM pgboss.job
                 WHERE name LIKE 'passport.%' OR name LIKE 'platform.passport_fan_out%'`.execute(
        trx,
      );
      // And 0440's and 0560's downs refuse while a workspace keeps anything on
      // the Funding Map, which the atlas tests leave behind, and 0439's while a
      // load is queued.
      await sql`TRUNCATE atlas.setting, atlas.theme, atlas.place_choice, atlas.gap_stage,
                         atlas.gap, atlas.gap_note, atlas.saved_view,
                         atlas.recipient_match`.execute(trx);
      await sql`DELETE FROM pgboss.job WHERE name LIKE 'atlas.%'`.execute(trx);
      // And 0442's and 0443's downs refuse while Bid Manager keeps anything,
      // which the finder tests leave behind.
      await sql`TRUNCATE finder.setting, finder.stage, finder.choice, finder.fit_question,
                         finder.funder, finder.funder_contact, finder.fund, finder.fit_check,
                         finder.answer, finder.answer_version, finder.bid, finder.bid_question,
                         finder.budget_line, finder.bid_note, finder.bid_task, finder.bid_file,
                         finder.bid_report, finder.reminder, finder.bid_approval`.execute(trx);
      // And 0461's down refuses while a reminder job waits.
      await sql`DELETE FROM pgboss.job
                 WHERE name LIKE 'finder.%' OR name LIKE 'platform.finder_fan_out%'`.execute(trx);
      // And 0183's and 0184's downs refuse while any connect table holds a
      // row, which the connect tests leave behind.
      await sql`TRUNCATE connect.api_client, connect.api_client_secret, connect.api_token,
                         connect.webhook, connect.webhook_delivery,
                         connect.webhook_attempt`.execute(trx);
      // And 0080's and 0111's downs refuse while an insight table holds a
      // row, which the insight tests leave behind.
      await sql`TRUNCATE insight.report_email, insight.report_schedule, insight.dashboard_tile, insight.dashboard, insight.report_definition, insight.disclosure_rule,
                         insight.publication_run, insight.report_run`.execute(trx);
      // And 0089 to 0091's downs refuse while any privacy table holds a row,
      // which the privacy tests leave behind. Requests went with party.
      await sql`TRUNCATE privacy.breach, privacy.breach_assessment, privacy.processing_activity,
                         privacy.processor, privacy.processing_activity_processor, privacy.dpia,
                         privacy.dpia_processing_activity,
                         privacy.deadline_reminder`.execute(trx);
      // And 0068's down cannot validate the outcome check while a reminder
      // template exists, which the reminder tests leave behind. Empty the
      // template versions and every table that refers to them.
      await sql`TRUNCATE grants.email_template_version CASCADE`.execute(trx);
      // And 0053's down refuses while an assure job waits, which the assure
      // tests leave behind with no worker to run them.
      await sql`DELETE FROM pgboss.job WHERE name LIKE 'assure.%'`.execute(trx);
      // And 0063's down refuses while an import waits for its parse job.
      await sql`DELETE FROM pgboss.job WHERE name LIKE 'crm.import_parse%'`.execute(trx);
      // And 0174's down refuses while a mailing waits for its send job.
      await sql`DELETE FROM pgboss.job WHERE name LIKE 'engage.mailing_send%'`.execute(trx);
      // And 0565's while the mailing service link has work waiting.
      await sql`DELETE FROM pgboss.job WHERE name LIKE 'engage.service_%'`.execute(trx);
      // And 0052's down refuses while a message notification waits, which
      // offering a grant agreement queues and no worker runs in the tests.
      await sql`DELETE FROM pgboss.job WHERE name LIKE 'grants.message_notification%'`.execute(trx);
      // And 0464's down refuses while an email about a place waits, which
      // giving someone a place on a form queues.
      await sql`DELETE FROM pgboss.job WHERE name LIKE 'forms.place_send%'`.execute(trx);
      // And 0471's down refuses while an email about a proposal waits.
      await sql`DELETE FROM pgboss.job WHERE name LIKE 'governance.%'`.execute(trx);
      // And 0390's down refuses while a rights request email waits, which
      // sending a request from the portal queues.
      await sql`DELETE FROM pgboss.job WHERE name LIKE 'privacy.%'`.execute(trx);
      // And 0021's down refuses while a membership or an invitation holds a
      // wave 1 role, which the impact, search and assure tests leave behind.
      // Empty both and every table that refers to them.
      await sql`TRUNCATE app.membership, app.invitation CASCADE`.execute(trx);
      // And 0437's and 0438's downs refuse while an audit event names a
      // restrictable record, a case table holds a row, the erasure ledger
      // names a client, or one of their jobs waits, all of which the case
      // tests leave behind.
      await sql`TRUNCATE app.audit_event, app.erasure_ledger, cases.taken_response CASCADE`.execute(
        trx,
      );
      await sql`DELETE FROM pgboss.job
                 WHERE name LIKE 'platform.access_alert%' OR name LIKE 'cases.%'`.execute(trx);
      // After the loop, before[i] is the schema with the first i migrations applied.
      const before = [await stableSnapshot(trx)];
      for (const { name, down } of [...migrations].reverse()) {
        if (!down) throw new Error(`Migration ${name} has no down.`);
        await down(trx);
        before.unshift(await stableSnapshot(trx));
      }

      // With every migration rolled back, no schema is left but PostgreSQL's
      // own, its public schema, the migration history and pg_trgm's schema
      // ext, which the database privileges script makes before any migration
      // (ADR 0025).
      const { rows } = await sql<{ name: string }>`
        SELECT nspname AS name FROM pg_catalog.pg_namespace
         WHERE NOT pg_catalog.starts_with(nspname, 'pg_') AND nspname <> 'information_schema'
         ORDER BY 1`.execute(trx);
      expect(rows.map((row) => row.name)).toEqual(['ext', 'migrations', 'public']);

      for (const [index, { name, up }] of migrations.entries()) {
        if (!up) throw new Error(`Migration ${name} has no up.`);
        await up(trx);
        expect(await stableSnapshot(trx), `schema after ${name}`).toEqual(before[index + 1]);
      }

      // The partitions left out above are still made: today's and tomorrow's.
      const { rows: days } = await sql<{ day: string }>`
        SELECT to_char((pgboss.job_now() AT TIME ZONE 'UTC')::date + i, 'YYYYMMDD') AS day
          FROM generate_series(0, 1) AS i`.execute(trx);
      const relations = (await snapshot(trx)).filter((line) => line.startsWith('relation '));
      for (const { day } of days) {
        expect(relations, `queue_stats_${day}`).toContainEqual(
          expect.stringMatching(new RegExp(`^relation pgboss\\.queue_stats_${day} r `)),
        );
      }
    } finally {
      await trx.rollback().execute();
      await db.destroy();
    }
  });
});
