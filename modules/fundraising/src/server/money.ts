// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What every record with money on it is held to: a currency the
// organisation uses, a campaign that is open and counts the same currency,
// and a fund that is open. What a record already had, it keeps.

import { fundraisingMessages } from '../contracts/index.ts';
import {
  fieldProblem,
  fundraisingDb,
  readTenant,
  type FundraisingDependencies,
  type Tx,
} from './context.ts';

/** Refuses a currency, a campaign or a fund that the organisation does not use. */
export async function checkMoney(
  deps: FundraisingDependencies,
  tx: Tx,
  body: {
    readonly currency: string;
    readonly campaignId: string | null;
    readonly fundId: string | null;
  },
  had: {
    readonly currency: string;
    readonly campaign_id: string | null;
    readonly fund_id: string | null;
  } | null,
): Promise<void> {
  const field = fieldProblem(deps);
  if (
    body.currency !== had?.currency &&
    !(await readTenant(tx)).currencies.includes(body.currency)
  ) {
    throw field('currency', fundraisingMessages.currency);
  }
  if (body.campaignId !== null) {
    const campaign = await fundraisingDb(tx)
      .selectFrom('fundraising.campaign')
      .select(['currency', 'closed_at'])
      .where('id', '=', body.campaignId)
      .executeTakeFirst();
    if (
      campaign === undefined ||
      (campaign.closed_at !== null && had?.campaign_id !== body.campaignId)
    ) {
      throw field('campaignId', fundraisingMessages.campaign);
    }
    if (campaign.currency !== body.currency) {
      throw field('campaignId', fundraisingMessages.campaignCurrency);
    }
  }
  if (body.fundId !== null && body.fundId !== had?.fund_id) {
    if (!(await deps.funds(tx)).some(({ id, open }) => open && id === body.fundId)) {
      throw field('fundId', fundraisingMessages.fund);
    }
  }
}
