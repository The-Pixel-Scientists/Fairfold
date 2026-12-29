// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures that came back from the demo funder's own warehouse (ADR 0130): a
// risk band and a deprivation decile on each organisation, and how likely
// each grant is to report late. There is no warehouse behind the demo, so
// its feed and both sources are paused, with the reads they made while they
// ran. Values are spread by a hash of each record's id, as its own fields are
// (fields.ts), and a few records are left without, as real tables leave them.

import { figureSchema, type Figure } from '@pixel-scientists/domain/platform';

import { steadyId } from '../../scenario.ts';
import type { PartWriter } from '../wave1/write.ts';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const riskFigures: readonly Figure[] = [
  {
    key: 'wh_risk_band',
    label: 'Risk band',
    help: 'From our risk model: accounts, turnover of trustees and past reports',
    type: 'select',
    column: 'risk_band',
    options: [
      { key: 'c_low', label: 'Low', tone: 'green' },
      { key: 'c_medium', label: 'Medium', tone: 'amber' },
      { key: 'c_high', label: 'High', tone: 'red' },
    ],
  },
  {
    key: 'wh_deprivation_decile',
    label: 'Deprivation decile',
    help: '1 is the most deprived tenth of areas, 10 the least',
    type: 'number',
    column: 'deprivation_decile',
    options: [],
  },
].map((figure) => figureSchema.parse(figure));

export const forecastFigures: readonly Figure[] = [
  {
    key: 'wh_late_report',
    label: 'Next report',
    help: 'Worked out from when past reports of this size and kind came in',
    type: 'select',
    column: 'late_report',
    options: [
      { key: 'c_on_time', label: 'Likely on time', tone: 'green' },
      { key: 'c_may_be_late', label: 'May be late', tone: 'amber' },
      { key: 'c_likely_late', label: 'Likely late', tone: 'red' },
    ],
  },
].map((figure) => figureSchema.parse(figure));

/** A steady number from the row's id and a salt, never negative. */
const hash = (salt: string) => `(hashtext(id::text || '${salt}') & 2147483647)`;

const nothingWrong = { unknown: 0, person: 0, repeated: 0, dates: 0, values: {} };

export async function writeFigures(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const admin = writer.member('tenant_admin');
  const by = { created_by: admin, updated_by: admin };
  // The last read before the sources were paused, of what the model worked out the night before.
  const readAt = new Date(new Date().setUTCHours(6, 0, 4, 0) - DAY);
  const asOf = new Date(readAt.getTime() - DAY).toISOString().slice(0, 10);

  const feed = await insert('app.warehouse_feed', {
    tenant_id: tenantId,
    name: 'Analysis warehouse',
    kind: 'bigquery',
    target: JSON.stringify({ project: 'example-hollinsea', dataset: 'fairfold' }),
    credential: 'hosting',
    schedule: 'paused',
    ...by,
  });
  const addSource = (name: string, record: string, table: string, figures: readonly Figure[]) =>
    insert('app.warehouse_source', {
      tenant_id: tenantId,
      feed_id: feed,
      name,
      record,
      table_name: table,
      id_column: record === 'organisation' ? 'organisation_id' : 'application_id',
      date_column: 'as_of',
      figures: JSON.stringify(figures),
      schedule: 'paused',
      ...by,
    });
  const risk = await addSource('Risk model', 'organisation', 'organisation_risk', riskFigures);
  const forecast = await addSource(
    'Reporting forecast',
    'grant',
    'report_forecast',
    forecastFigures,
  );

  const { rowCount: organisations } = await client.query(
    `INSERT INTO app.warehouse_figure
       (tenant_id, source_id, organisation_id, figures, as_of, read_at)
     SELECT tenant_id, $2, id, jsonb_build_object(
              'wh_risk_band', (ARRAY['c_low', 'c_low', 'c_low', 'c_medium', 'c_medium', 'c_high'])
                                [1 + ${hash('risk')} % 6],
              'wh_deprivation_decile', 1 + floor((${hash('need')} % 100) ^ 2 / 1000)::int), $3, $4
       FROM party.organisation
      WHERE tenant_id = $1 AND ${hash('unscored')} % 9 <> 0`,
    [tenantId, risk, asOf, readAt],
  );
  const { rowCount: grants } = await client.query(
    `INSERT INTO app.warehouse_figure
       (tenant_id, source_id, application_id, figures, as_of, read_at)
     SELECT a.tenant_id, $2, a.id, jsonb_build_object('wh_late_report',
              (ARRAY['c_on_time', 'c_on_time', 'c_on_time', 'c_may_be_late', 'c_likely_late'])
                [1 + (hashtext(a.id::text || 'late') & 2147483647) % 5]), $3, $4
       FROM grants.application a
      WHERE a.tenant_id = $1 AND a.organisation_id IS NOT NULL
        AND EXISTS (SELECT FROM grants.decision d
                     WHERE d.application_id = a.id AND d.outcome = 'accepted')`,
    [tenantId, forecast, asOf, readAt],
  );

  /** Three nights' reads. On the first of them the table was still being rebuilt. */
  const addReads = async (source: string, records: number, unknown: number) => {
    const at = (nights: number, seconds: number) =>
      new Date(readAt.getTime() - nights * DAY + (seconds - 4) * 1000);
    await insert('app.warehouse_read', {
      tenant_id: tenantId,
      source_id: source,
      reason: 'schedule',
      requested_at: at(2, 0),
      status: 'failed',
      finished_at: at(2, 3),
      problem: 'empty',
    });
    for (const [nights, changed] of [
      [1, records],
      [0, Math.round(records / 12)],
    ] as const) {
      await insert('app.warehouse_read', {
        tenant_id: tenantId,
        source_id: source,
        reason: 'schedule',
        requested_at: at(nights, 0),
        status: 'succeeded',
        finished_at: at(nights, 4),
        row_count: records + unknown,
        record_count: records,
        changed_count: changed,
        left_out: JSON.stringify({ ...nothingWrong, unknown }),
      });
    }
  };
  await addReads(risk, organisations ?? 0, 2);
  await addReads(forecast, grants ?? 0, 0);

  // A segment by a figure, so the CRM's segments show one in use.
  await insert('crm.segment', {
    id: steadyId('segment', 'High risk in our model'),
    tenant_id: tenantId,
    name: 'High risk in our model',
    description: 'Organisations our own risk model puts in the high band.',
    definition: {
      '5c1f0a7e-8d3b-4a62-9e4f-7b6a5d4c3e2f': {
        field: 'own_field',
        operator: 'eq',
        value: 'wh_risk_band=c_high',
      },
    },
    created_by: admin,
    updated_by: admin,
  });
}
