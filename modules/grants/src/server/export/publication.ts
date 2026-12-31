// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What grants answers insight's publication preparation job (ADR 0016): the
// 360Giving file and the committed figures for a period, in the job's own
// tenant transaction. Only accepted decisions released within the period
// count (architecture rule 8), and the days are the tenant's own. Each is
// counted at the award as the grants register shows it: the amount a
// variation changed it to, and not at all once its offer was taken back
// (migration 0555 lets the worker read both). The file is
// the export's own build, so only verified identifiers are published and only
// public columns go out; the figures are sums by programme, never a row for
// one grant and never a name. Every recipient is an organisation, so every
// figure is for an institution. A tenant with grants switched off gets a
// fixed answer and no row is read (ADR 0024). Nothing is audited here: the
// job records the run.

import { todayIn } from '@pixel-scientists/domain/platform';
import { organisationSummaries } from '@pixel-scientists/party/server';

import { MAX_EXPORT_GRANTS, type ThreeSixtyGivingExport } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { releasedAwards, variedAwards, withVariations } from './awards.ts';
import { buildExport, ExportInvalid } from './build.ts';
import { readPublisher } from './publisher.ts';

/** Whole days, both included: `YYYY-MM-DD`. */
export interface PublicationPeriod {
  readonly start: string;
  readonly end: string;
}

export type PublicationThreeSixtyGiving =
  | { readonly status: 'grants_off' | 'no_publisher' | 'invalid' }
  | ({ readonly status: 'built' } & ThreeSixtyGivingExport);

/** One row for each programme and currency that has a released award in the period. */
export interface PublicationFigure {
  readonly programmeId: string;
  readonly programmeTitle: string;
  /** An organisation, or a person applying as themselves (#209). */
  readonly recipient: 'institution' | 'individual';
  readonly currency: string;
  readonly count: number;
  /** In the currency's minor unit. */
  readonly amountMinor: number;
}

export type PublicationFigures =
  | { readonly status: 'grants_off' }
  | { readonly status: 'figures'; readonly rows: readonly PublicationFigure[] };

/** A real calendar day as `YYYY-MM-DD`, or an error that names no value. */
function day(text: string): string {
  const parsed = new Date(`${text}T00:00:00Z`);
  const real =
    /^\d{4}-\d{2}-\d{2}$/.test(text) &&
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().startsWith(text);
  if (!real) throw new Error('The period is not two calendar days.');
  return text;
}

const checked = (period: PublicationPeriod): PublicationPeriod => ({
  start: day(period.start),
  end: day(period.end),
});

type Extra = {
  'app.tenant': { id: string; timezone: string };
  'app.tenant_module': { module: string; enabled: boolean };
};

const extra = (tx: Tx) => tx.$extendTables<Extra>();

async function grantsIsOn(tx: Tx): Promise<boolean> {
  const row = await extra(tx)
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'grants')
    .executeTakeFirst();
  return row?.enabled === true;
}

async function tenantTimeZone(tx: Tx): Promise<string> {
  const { timezone } = await extra(tx)
    .selectFrom('app.tenant')
    .select('timezone')
    .executeTakeFirstOrThrow();
  return timezone;
}

/** The released awards of the period that still stand, the days read in the tenant's time zone. */
const awardsIn = (tx: Tx, period: PublicationPeriod, timeZone: string) =>
  releasedAwards(tx, { standingOn: todayIn(timeZone) }).where((eb) => {
    const day = eb.cast<string>(
      eb.fn('timezone', [eb.val(timeZone), eb.ref('d.released_at')]),
      'date',
    );
    return eb.and([
      eb(day, '>=', eb.cast<string>(eb.val(period.start), 'date')),
      eb(day, '<=', eb.cast<string>(eb.val(period.end), 'date')),
    ]);
  });

export async function publicationThreeSixtyGiving(
  tx: Tx,
  period: PublicationPeriod,
): Promise<PublicationThreeSixtyGiving> {
  const days = checked(period);
  if (!(await grantsIsOn(tx))) return { status: 'grants_off' };
  const publisher = await readPublisher(tx);
  if (publisher === null) return { status: 'no_publisher' };

  const timeZone = await tenantTimeZone(tx);
  const released = await awardsIn(tx, days, timeZone)
    .limit(MAX_EXPORT_GRANTS + 1)
    .execute();
  const rows = withVariations(
    released,
    await variedAwards(
      tx,
      released.map((row) => row.application_id),
    ),
  );
  const organisations = new Map(
    (
      await organisationSummaries(tx, [
        ...new Set(
          rows.flatMap((row) => (row.organisation_id === null ? [] : [row.organisation_id])),
        ),
      ])
    ).map((organisation) => [organisation.id, organisation]),
  );
  try {
    return { status: 'built', ...buildExport(rows, publisher, organisations, timeZone) };
  } catch (error) {
    if (error instanceof ExportInvalid) return { status: 'invalid' };
    throw error;
  }
}

export async function publicationFigures(
  tx: Tx,
  period: PublicationPeriod,
): Promise<PublicationFigures> {
  const days = checked(period);
  if (!(await grantsIsOn(tx))) return { status: 'grants_off' };

  const released = await awardsIn(tx, days, await tenantTimeZone(tx))
    .clearSelect()
    .clearOrderBy()
    .select([
      'a.id as application_id',
      'p.id as programme_id',
      'p.title as programme_title',
      'd.currency',
      'a.applicant_kind',
      'd.amount_minor',
    ])
    .where('d.currency', 'is not', null)
    .where('d.amount_minor', 'is not', null)
    .orderBy('p.title')
    .orderBy('p.id')
    .orderBy('d.currency')
    .orderBy('a.applicant_kind')
    .execute();
  const awards = withVariations(
    released,
    await variedAwards(
      tx,
      released.map((row) => row.application_id),
    ),
  );
  // One figure for each programme, currency and kind of recipient, in the order read.
  const figures = new Map<string, PublicationFigure>();
  for (const award of awards) {
    if (award.currency === null || award.amount_minor === null) continue;
    const recipient = award.applicant_kind === 'individual' ? 'individual' : 'institution';
    const key = `${award.programme_id} ${award.currency} ${recipient}`;
    const figure = figures.get(key);
    figures.set(key, {
      programmeId: award.programme_id,
      programmeTitle: award.programme_title,
      recipient,
      currency: award.currency,
      count: (figure?.count ?? 0) + 1,
      amountMinor: (figure?.amountMinor ?? 0) + Number(award.amount_minor),
    });
  }
  return { status: 'figures', rows: [...figures.values()] };
}

/** A grant the funder has announced, as Funding Map sets it beside open data (ADR 0086). */
export interface AnnouncedAward {
  readonly amountMinor: number;
  readonly currency: string;
  /** `YYYY-MM-DD`, in the tenant's time zone. */
  readonly awardedOn: string;
  readonly round: string;
  readonly programme: string;
  readonly summary: string;
  /** Null for a grant to a person. */
  readonly organisationId: string | null;
}

/** The awards the 360Giving file for a period would hold, or null where Grants is off. */
export async function announcedAwards(
  tx: Tx,
  period: PublicationPeriod,
): Promise<readonly AnnouncedAward[] | null> {
  const days = checked(period);
  if (!(await grantsIsOn(tx))) return null;
  const timeZone = await tenantTimeZone(tx);
  const rows = await awardsIn(tx, days, timeZone)
    .select((eb) =>
      eb
        .cast<string>(
          eb.cast(eb.fn('timezone', [eb.val(timeZone), eb.ref('d.released_at')]), 'date'),
          'text',
        )
        .as('awarded_on'),
    )
    .execute();
  const awards = withVariations(
    rows,
    await variedAwards(
      tx,
      rows.map((row) => row.application_id),
    ),
  );
  return awards.flatMap((row) =>
    row.amount_minor === null || row.currency === null
      ? []
      : [
          {
            amountMinor: Number(row.amount_minor),
            currency: row.currency,
            awardedOn: row.awarded_on,
            round: row.round_title,
            programme: row.programme_title,
            summary: row.programme_summary,
            organisationId: row.organisation_id,
          },
        ],
  );
}
