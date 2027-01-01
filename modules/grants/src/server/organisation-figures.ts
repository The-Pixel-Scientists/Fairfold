// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funding figures behind a decision about an organisation, for another
// tool's board pack (ADR 0016): how many applications it has made, how many
// were funded, how much was awarded and how much has been paid. Only
// released decisions count (rule 8), so a pack never shows an outcome the
// organisation has not been told. Read in the caller's transaction, so
// row-level security keeps it to the tenant; nothing while grants is off.
// The caller decides whether the member may see them. An instalment counts
// as paid however it was paid: recorded on the grant, paid by the bank
// through Payments (#347), or paid by an earlier system before Fairfold.

import { currencyOf as currencyOfCode, type Currency } from '@pixel-scientists/domain/platform';

import { withdrawnOffers } from './award/status.ts';
import { baseConverter } from './currency.ts';
import { variedAwards } from './export/awards.ts';
import type { GrantsPayments, SentPaymentState } from './programme/context.ts';
import type { Tx } from './programme/tables.ts';

export interface OrganisationFigures {
  readonly organisationId: string;
  /** Applications sent in, not drafts. */
  readonly applications: number;
  /** Of those, how many had a released decision to fund them. */
  readonly funded: number;
  /** The funder's base currency: grants in another are turned into it at today's rate (#144). */
  readonly currency: Currency;
  readonly awardedMinor: number;
  readonly paidMinor: number;
}

type Tables = {
  'app.tenant_module': { module: string; enabled: boolean };
  'grants.application': { id: string; organisation_id: string | null; status: string };
  'grants.decision': {
    application_id: string;
    outcome: string;
    amount_minor: string | null;
    currency: string | null;
    released_at: Date | null;
  };
  'grants.payment': {
    id: string;
    application_id: string;
    amount_minor: string;
    paid_on: Date | null;
    requested_at: Date | null;
  };
  'grants.history_payment': { application_id: string; amount_minor: string; currency: string };
};

export async function organisationFigures(
  tx: Tx,
  organisationIds: readonly string[],
  /** Where each instalment sent to Payments stands; left out where the server has no Payments. */
  states?: GrantsPayments['states'],
): Promise<readonly OrganisationFigures[]> {
  if (organisationIds.length === 0) return [];
  const db = tx.$extendTables<Tables>();
  const on = await db
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'grants')
    .executeTakeFirst();
  if (on?.enabled !== true) return [];
  const ids = [...new Set(organisationIds)];
  const applications = await db
    .selectFrom('grants.application')
    .select(['id', 'organisation_id'])
    .where('organisation_id', 'in', ids)
    .where('status', '<>', 'draft')
    .execute();
  const applicationIds = applications.map(({ id }) => id);
  const decisions =
    applicationIds.length === 0
      ? []
      : await db
          .selectFrom('grants.decision')
          .select(['application_id', 'amount_minor', 'currency'])
          .where('application_id', 'in', applicationIds)
          .where('outcome', '=', 'accepted')
          .where('released_at', 'is not', null)
          .execute();
  // Each award as it stands now, as the grants register gives it (#1080).
  const varied = await variedAwards(
    tx,
    decisions.map((row) => row.application_id),
  );
  const funded = new Set(decisions.map(({ application_id }) => application_id));
  // What was paid before an offer was withdrawn was still paid, but it is no grant now (#1207).
  const takenBack = await withdrawnOffers(tx, [...funded]);
  const instalments =
    funded.size === 0
      ? []
      : await db
          .selectFrom('grants.payment')
          .select(['id', 'application_id', 'amount_minor', 'paid_on', 'requested_at'])
          .where('application_id', 'in', [...funded])
          .execute();
  const sent = instalments.filter((row) => row.requested_at !== null).map((row) => row.id);
  const paidThrough: ReadonlyMap<string, SentPaymentState> =
    sent.length === 0 || states === undefined ? new Map() : await states(tx, sent);
  const payments = instalments.filter(
    (row) => row.paid_on !== null || paidThrough.get(row.id)?.status === 'paid',
  );
  const earlier =
    funded.size === 0
      ? []
      : await db
          .selectFrom('grants.history_payment')
          .select(['application_id', 'amount_minor', 'currency'])
          .where('application_id', 'in', [...funded])
          .execute();
  const ownerOf = new Map(applications.map(({ id, organisation_id }) => [id, organisation_id]));
  const converter = await baseConverter(tx);
  const currencyOf = new Map(
    decisions.map(({ application_id, currency }) => [application_id, currency ?? 'GBP']),
  );
  const inBase = (applicationId: string, amountMinor: number): number =>
    converter.toBase({
      amountMinor,
      currency: (currencyOf.get(applicationId) ?? 'GBP') as Currency,
    })?.amountMinor ?? 0;
  return ids.map((organisationId) => {
    const own = (applicationId: string) => ownerOf.get(applicationId) === organisationId;
    return {
      organisationId,
      applications: applications.filter((row) => row.organisation_id === organisationId).length,
      funded: [...funded].filter((id) => own(id) && !takenBack.has(id)).length,
      currency: converter.base,
      awardedMinor: decisions
        .filter((row) => own(row.application_id) && !takenBack.has(row.application_id))
        .reduce(
          (sum, row) =>
            sum +
            inBase(
              row.application_id,
              Number(varied.get(row.application_id)?.amountMinor ?? row.amount_minor ?? 0),
            ),
          0,
        ),
      paidMinor:
        payments
          .filter((row) => own(row.application_id))
          .reduce((sum, row) => sum + inBase(row.application_id, Number(row.amount_minor)), 0) +
        earlier
          .filter((row) => own(row.application_id))
          .reduce(
            (sum, row) =>
              sum +
              (converter.toBase({
                amountMinor: Number(row.amount_minor),
                currency: currencyOfCode(row.currency),
              })?.amountMinor ?? 0),
            0,
          ),
    };
  });
}
