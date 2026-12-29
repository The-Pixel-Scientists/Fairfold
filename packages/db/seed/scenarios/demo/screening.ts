// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Something for the demo's Due Diligence to screen against (ADR 0031, ADR
// 0100). Real screening reads the UK Sanctions List, which the worker
// downloads each morning. The demo is wiped every night and its worker sleeps
// when nobody is there, so it would seldom have the list, and every screen
// about screening said so.
//
// The demo gets a made-up list instead: scenarios/wave1/sanctions.ts, invented
// names under a regime called "not a real regime". It goes in as the
// list's own loader role, in the place of the real one, because that is where
// screening looks. Only the demo scenario writes it, to a database marked as a
// demo. If the operator does give the demo the real list's address, the
// worker's first download replaces it.
//
// The runs here compare names as the screening job does, with the same
// similarity, so the matches they raise are the ones the job would raise.

import type pg from 'pg';

import { addDays, todayIn } from '@pixel-scientists/domain/platform';
import { createHash } from 'node:crypto';

import type { PartWriter } from '../wave1/write.ts';
import { syntheticEntries } from '../wave1/sanctions.ts';
import { backdated, staffMember } from './desk.ts';

/** The screening job's own default (modules/assure/src/server/screening/run.ts). */
const THRESHOLD = 0.5;
const LEGAL_FORMS = /( (limited|ltd|plc|llp|cic|cio))+$/;

/** A name as the assure module normalises it, for the plain names the seed writes; demo.test.ts compares the two. */
export const normalised = (name: string, person: boolean): string => {
  const folded = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replaceAll('&', ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return person ? folded : folded.replace(/^the (?=.)/, '').replace(LEGAL_FORMS, '');
};

/** Every run of three letters in a name, its words padded, as pg_trgm splits it. */
const trigrams = (plain: string): ReadonlySet<string> =>
  new Set(
    plain
      .split(' ')
      .map((word) => `  ${word} `)
      .flatMap((word) =>
        Array.from({ length: word.length - 2 }, (_, at) => word.slice(at, at + 3)),
      ),
  );

/** How alike two normalised names are: pg_trgm's similarity(), which the screening job uses. */
export function alike(a: string, b: string): number {
  const [left, right] = [trigrams(a), trigrams(b)];
  const shared = [...left].filter((part) => right.has(part)).length;
  return shared / (left.size + right.size - shared);
}

/** What Hannah has said about some of the matches, by the name on the list. */
const DECIDED: Readonly<Record<string, readonly [outcome: string, reason: string, ago: number]>> = {
  'Adam Hollinbridge': ['not_a_match', 'different_date_of_birth', 6],
  'Willowmere Community Holdings Limited': ['not_a_match', 'different_name', 5],
  'Kasia Wrenfield': ['needs_information', 'details_missing', 2],
};

/** Load the made-up list as the current one, downloaded a month ago and checked this morning. */
async function loadList(client: pg.ClientBase, today: string): Promise<string> {
  const rows = JSON.stringify(
    syntheticEntries.map((entry) => ({
      designation_id: entry.designationId,
      entry_kind: entry.entryKind,
      name_type: entry.nameType,
      name: entry.name,
      normalised_name: normalised(entry.name, entry.entryKind === 'individual'),
      regime: entry.regime,
      dates_of_birth: entry.datesOfBirth,
    })),
  );
  // The loader stamps a download with the column's default, and no role may change it after.
  const downloaded = (value: string) =>
    client.query(
      `ALTER TABLE assure.reference_list ALTER COLUMN downloaded_at SET DEFAULT ${value}`,
    );
  await downloaded("now() - interval '30 days'");
  // Only the loader's own role may write the list, through its function.
  await client.query('SET LOCAL ROLE owner_assure_load_reference_list');
  await client.query("SELECT assure.load_reference_list('uk_sanctions_list', $1, $2, $3)", [
    addDays(today, -31),
    createHash('sha256').update(rows).digest(),
    rows,
  ]);
  const { rows: lists } = await client.query<{ id: string }>(
    `SELECT id FROM assure.reference_list
      WHERE source = 'uk_sanctions_list' AND superseded_at IS NULL`,
  );
  await client.query('RESET ROLE');
  await downloaded('now()');
  const id = lists[0]?.id;
  if (id === undefined) throw new Error('The made-up sanctions list was not written.');
  return id;
}

export async function writeScreening(writer: PartWriter): Promise<void> {
  const { client, tenantId } = writer;
  const today = todayIn('Europe/London');
  const hannah = staffMember(writer, ['Hannah', 'Bell']);
  const listId = await loadList(client, today);

  await backdated(
    client,
    [
      ['assure.screening_run', 'stamp_now'],
      ['assure.screening_run', 'check_screening_run'],
      ['assure.screening_run', 'set_updated_at'],
      ['assure.screening_match', 'stamp_now'],
      ['assure.match_decision', 'stamp_now'],
    ],
    async () => {
      // The runs Hannah asked for herself, over the last fortnight.
      await client.query(
        `UPDATE assure.screening_run r
            SET created_at = now() - (n.place + 5) * interval '26 hours'
           FROM (SELECT s.id, row_number() OVER (ORDER BY o.name, p.family_name) AS place
                   FROM assure.screening_run s
                   LEFT JOIN party.organisation o ON o.tenant_id = $1 AND o.id = s.party_id
                   LEFT JOIN party.person p ON p.tenant_id = $1 AND p.id = s.party_id
                  WHERE s.tenant_id = $1) n
          WHERE r.id = n.id`,
        [tenantId],
      );
      // One for each organisation that has applied in the last five months, as it applied.
      await client.query(
        `INSERT INTO assure.screening_run (tenant_id, party_id, trigger, status, created_at)
         SELECT tenant_id, organisation_id, 'submission', 'queued', submitted_at
           FROM grants.application
          WHERE tenant_id = $1 AND organisation_id IS NOT NULL
            AND submitted_at > now() - interval '150 days'`,
        [tenantId],
      );
      const { rows: names } = await client.query<{
        run_id: string;
        subject_id: string;
        name: string;
        person: boolean;
      }>(
        `WITH subject AS (
           SELECT r.id AS run_id, r.party_id AS subject_id
             FROM assure.screening_run r WHERE r.tenant_id = $1
           UNION
           SELECT r.id, c.subject_id
             FROM assure.screening_run r
             JOIN party.relationship c ON c.tenant_id = r.tenant_id AND c.object_id = r.party_id
            WHERE r.tenant_id = $1 AND c.type = 'contact_for' AND c.subject_kind = 'person'
              AND (c.ends_on IS NULL OR c.ends_on >= current_date))
         SELECT s.run_id, s.subject_id, p.id IS NOT NULL AS person,
                coalesce(o.name, concat_ws(' ', p.given_name, p.family_name)) AS name
           FROM subject s
           LEFT JOIN party.organisation o ON o.tenant_id = $1 AND o.id = s.subject_id
           LEFT JOIN party.person p ON p.tenant_id = $1 AND p.id = s.subject_id`,
        [tenantId],
      );
      const matches = names.flatMap(({ run_id, subject_id, name, person }) => {
        const plain = normalised(name, person);
        const best = new Map<string, { entry: (typeof syntheticEntries)[number]; much: number }>();
        for (const entry of syntheticEntries) {
          if (entry.entryKind !== (person ? 'individual' : 'entity')) continue;
          const much = alike(plain, normalised(entry.name, person));
          if (much >= THRESHOLD && much > (best.get(entry.designationId)?.much ?? 0)) {
            best.set(entry.designationId, { entry, much });
          }
        }
        return [...best.values()].map((found) => ({ run_id, subject_id, name, ...found }));
      });
      const raised: { id: string; entry: string }[] = [];
      for (const { run_id, subject_id, name, entry, much } of matches) {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO assure.screening_match
             (tenant_id, run_id, party_id, name_source, subject_party_id, screened_name, list_id,
              designation_id, entry_kind, entry_name, regime, dates_of_birth, similarity, created_at)
           SELECT r.tenant_id, r.id, r.party_id, 'party', $3, $4, $5, $6, $7, $8, $9, $10,
                  round($11::numeric, 3), r.created_at + interval '40 seconds'
             FROM assure.screening_run r WHERE r.tenant_id = $1 AND r.id = $2
           RETURNING id`,
          [
            tenantId,
            run_id,
            subject_id,
            name,
            listId,
            entry.designationId,
            entry.entryKind,
            entry.name,
            entry.regime,
            entry.datesOfBirth,
            much,
          ],
        );
        for (const { id } of rows) raised.push({ id, entry: entry.name });
      }
      await client.query(
        `UPDATE assure.screening_run r
            SET status = 'completed', list_id = $2, threshold = $4, error_code = NULL,
                list_last_checked_at = date_trunc('day', r.created_at) + interval '6 hours 15 minutes',
                names_screened = n.screened,
                matches_raised = (SELECT count(*) FROM assure.screening_match m
                                   WHERE m.tenant_id = $1 AND m.run_id = r.id),
                completed_at = r.created_at + interval '40 seconds',
                updated_at = r.created_at + interval '40 seconds'
           FROM (SELECT run_id, count(*) AS screened
                   FROM jsonb_to_recordset($3::jsonb) AS s (run_id uuid) GROUP BY run_id) n
          WHERE r.tenant_id = $1 AND r.id = n.run_id`,
        [tenantId, listId, JSON.stringify(names), THRESHOLD],
      );
      for (const { id, entry } of raised) {
        const decision = DECIDED[entry];
        if (decision === undefined) continue;
        const [outcome, reason, ago] = decision;
        await client.query(
          `INSERT INTO assure.match_decision
             (tenant_id, match_id, outcome, reason_code, decided_by, decided_at)
           VALUES ($1, $2, $3, $4, $5, now() - $6 * interval '1 day')`,
          [tenantId, id, outcome, reason, hannah, ago],
        );
      }
    },
  );
}
