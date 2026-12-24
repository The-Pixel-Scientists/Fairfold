// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Activities is told about the rest of the organisation (ADR 0016,
// ADR 0074), each through the owning tool's own server and only while that
// tool is switched on: awards from grants, frameworks from Impact, and
// Payments' own contract, with each payment under a contract as the source
// of a request. Fund Accounting reads projects through the same parts.

import { funderToday } from '@pixel-scientists/db';
import type { AwardFacts, DcaDependencies } from '@pixel-scientists/dca/server';
import { convert, isCurrency } from '@pixel-scientists/domain/platform';
import { baseOf, financePayments } from '@pixel-scientists/finance/server';
import { awardFunding, programmeTitles } from '@pixel-scientists/grants/server';
import { frameworksInUse } from '@pixel-scientists/impact/server';
import { organisationNames } from '@pixel-scientists/party/server';

import { memberNames } from '../platform/members/names.ts';
import { grantsPayments } from './grants-payments.ts';
import { partyLabels } from './party-labels.ts';
import { switchedOn } from './switched-on.ts';
import type { PlatformHelpers } from './types.ts';

const SOURCE = { module: 'dca', kind: 'contract_payment' } as const;

type Caller = Parameters<typeof financePayments.request>[1];

const payments: DcaDependencies['payments'] = {
  on: (tx) => switchedOn(tx, 'finance'),

  // The context is the request's own, whose audit takes any module's
  // actions; each module sees it narrowed to its own.
  async request(tx, context, ask) {
    const answer = await financePayments.request(tx, context as unknown as Caller, {
      payeePartyId: ask.payeePartyId,
      amountMinor: ask.amountMinor,
      currency: ask.currency,
      dueOn: ask.dueOn,
      source: { ...SOURCE, id: ask.paymentId },
    });
    return 'noRate' in answer ? 'noRate' : 'sent';
  },

  cancel: (tx, context, paymentId) =>
    financePayments.cancel(tx, context as unknown as Caller, { ...SOURCE, id: paymentId }),

  async states(tx, paymentIds) {
    const states = await financePayments.states(tx, SOURCE, paymentIds);
    return new Map(
      [...states].map(([id, { status, paidOn, cameBackOn }]) => [
        id,
        {
          status: status === 'paid' || status === 'in_run' ? status : 'waiting',
          paidOn,
          cameBackOn,
        },
      ]),
    );
  },
};

const awards: DcaDependencies['awards'] = async (tx, granteeId) => {
  if (!(await switchedOn(tx, 'grants'))) return [];
  const found = await awardFunding(
    tx,
    grantsPayments,
    granteeId === undefined ? {} : { payeeId: granteeId },
  );
  const organisations = await organisationNames(
    tx,
    found.map(({ payeeId }) => payeeId),
  );
  return found.map(({ programme, ...award }): AwardFacts => ({
    id: award.id,
    title: programme.title,
    payeeId: award.payeeId,
    programmeId: programme.id,
    awardedOn: award.awardedOn,
    currency: award.currency,
    amountMinor: award.amountMinor,
    individual: !organisations.has(award.payeeId),
  }));
};

const inBase: DcaDependencies['inBase'] = async (tx, amountMinor, currency) => {
  if (!isCurrency(currency)) return null;
  const { base, rateFor } = await baseOf(tx);
  if (currency === base) return amountMinor;
  const rate = rateFor(currency);
  return rate === null ? null : convert({ amountMinor, currency }, rate, base).amountMinor;
};

export function dcaDependencies(
  platform: Pick<PlatformHelpers, 'notFound' | 'refuse' | 'membersWith'>,
): DcaDependencies {
  return {
    notFound: platform.notFound,
    refuse: platform.refuse,
    partyNames: partyLabels,
    memberNames,
    staff: (tx) => platform.membersWith(tx, 'dca.records.read'),
    programmes: async (tx) => ((await switchedOn(tx, 'grants')) ? programmeTitles(tx) : []),
    frameworks: async (tx) => ((await switchedOn(tx, 'impact')) ? frameworksInUse(tx) : []),
    awards,
    payments,
    fundsOn: (tx) => switchedOn(tx, 'funds'),
    inBase,
    today: funderToday,
  };
}
