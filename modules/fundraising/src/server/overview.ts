// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the Fundraising landing page shows: what came in this year beside
// last year, and what someone should look at. Each count is the length of a
// list the member can open, worked out by the same function as that list.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import {
  daysAfter,
  financialYearOf,
  monthsAfter,
  monthsBetween,
  yearsBefore,
  type Coming,
  type FundraisingOverview,
} from '../contracts/index.ts';
import { readAsks, stageTotals } from './asks.ts';
import { readCampaigns } from './campaigns.ts';
import { readyToClaim } from './claims.ts';
import {
  fundraisingDb,
  readTenant,
  supporterOf,
  type Args,
  type FundraisingDependencies,
} from './context.ts';
import { raisedByDay } from './income.ts';
import { readLegacies, toCome } from './legacies.ts';
import { countToThank, notSent } from './letters.ts';
import { isLive, readPromises, yearly } from './promises.ts';
import { readSettings, wordOf } from './settings.ts';
import { readGiving } from './supporters.ts';

const COMING_SHOWN = 12;
const CAMPAIGNS_SHOWN = 5;

export function overviewHandlers(deps: FundraisingDependencies) {
  async function getFundraisingOverview({ tx }: Args<unknown>): Promise<FundraisingOverview> {
    const db = fundraisingDb(tx);
    const settings = await readSettings(tx);
    const { base, startMonth } = await readTenant(tx);
    const today = await deps.today(tx);
    const year = financialYearOf(today, startMonth);
    const before = yearsBefore(year);
    const soon = daysAfter(today, settings.warnDays);

    const raised = await raisedByDay(tx, base);
    const total = (rows: typeof raised) =>
      rows.reduce((sum, { amountMinor }) => sum + amountMinor, 0);
    const inMonth = (month: string) => total(raised.filter(({ day }) => day.startsWith(month)));
    // The gifts of this year that still stand, for how many there are and how they were paid.
    const thisYear = await db
      .selectFrom('fundraising.gift')
      .select((eb) => [
        'method_key',
        eb.fn.sum<string>('amount_minor').as('amount'),
        eb.fn.countAll<string>().as('gifts'),
      ])
      .where('status', '=', 'recorded')
      .where('currency', '=', base)
      .where('received_on', '>=', year.startsOn)
      .where('received_on', '<=', year.endsOn)
      .groupBy('method_key')
      .execute();
    const methods = new Map<string, { amountMinor: number; gifts: number }>();
    for (const { method_key: key, amount, gifts } of thisYear) {
      const had = methods.get(key) ?? { amountMinor: 0, gifts: 0 };
      methods.set(key, {
        amountMinor: had.amountMinor + Number(amount),
        gifts: had.gifts + Number(gifts),
      });
    }
    const giving = [...(await readGiving(tx, base, year.startsOn)).values()];

    const promises = await readPromises(tx, today, settings.lateDays);
    const regular = promises.filter((work) => work.facts.kind === 'regular' && isLive(work));
    const asks = await readAsks(deps, tx, settings);
    const stages = stageTotals(settings, asks, base);
    const legacies = await readLegacies(deps, tx, settings);
    const openLegacies = legacies.filter(({ stage }) => stage.outcome === 'open');
    const { ready, held } = await readyToClaim(deps, tx);
    const campaigns = (await readCampaigns(deps, tx, promises))
      .map(({ row }) => row)
      .filter(({ closedAt }) => closedAt === null);

    const waiting = await countToThank(deps, tx, daysAfter(today, -settings.thankDays));
    const { paymentsToCheck } = await db
      .selectFrom('fundraising.payment')
      .select((eb) => eb.fn.countAll<string>().as('paymentsToCheck'))
      .where('status', '=', 'waiting')
      .executeTakeFirstOrThrow();
    const { sourcesStopped } = await db
      .selectFrom('fundraising.payment_source')
      .select((eb) => eb.fn.countAll<string>().as('sourcesStopped'))
      .where('status', '=', 'stopped')
      .executeTakeFirstOrThrow();
    const { unnamed } = await db
      .selectFrom('fundraising.gift')
      .select((eb) => eb.fn.countAll<string>().as('unnamed'))
      .where('status', '=', 'recorded')
      .where('donor_party_id', 'is', null)
      .where('import_id', 'is not', null)
      .executeTakeFirstOrThrow();
    const heldBy = (standing: string) =>
      held.find((group) => group.standing === standing)?.gifts ?? 0;

    const donors = await deps.supporters(
      tx,
      promises.map(({ donorId }) => donorId),
    );
    const coming: Coming[] = [
      ...asks.flatMap(({ row, closedOn }) => {
        if (closedOn !== null) return [];
        const about = {
          recordId: row.id,
          about: row.party.name,
          amountMinor: row.amountMinor,
          currency: row.currency,
        };
        return [
          { ...about, kind: 'next_step' as const, title: row.nextStep || row.name, on: row.nextOn },
          { ...about, kind: 'decision' as const, title: row.name, on: row.decisionOn },
        ];
      }),
      ...promises.map(({ id, donorId, currency, facts, standing }) => ({
        kind: 'pledge' as const,
        recordId: id,
        title: supporterOf(donors, donorId).name,
        about: '',
        amountMinor: standing.next?.amountMinor ?? null,
        currency,
        on: facts.kind === 'pledge' ? (standing.next?.dueOn ?? null) : null,
      })),
      ...openLegacies.map((legacy) => ({
        kind: 'legacy' as const,
        recordId: legacy.id,
        title: legacy.estateName,
        about: legacy.contact?.name ?? '',
        amountMinor: legacy.estimateMinor === null ? null : toCome(legacy),
        currency: legacy.currency,
        on: legacy.expectedOn,
      })),
      ...campaigns.map((campaign) => ({
        kind: 'campaign_end' as const,
        recordId: campaign.id,
        title: campaign.name,
        about: campaign.lead?.name ?? '',
        amountMinor: null,
        currency: null,
        on: campaign.endsOn,
      })),
    ]
      .flatMap(({ on, currency, ...entry }) =>
        on === null || on > soon
          ? []
          : [{ ...entry, on, late: on < today, currency: currency as Coming['currency'] }],
      )
      .toSorted((a, b) => a.on.localeCompare(b.on) || a.title.localeCompare(b.title, LANGUAGE))
      .slice(0, COMING_SHOWN);

    return {
      currency: base,
      today,
      year,
      raisedMinor: total(raised.filter(({ day }) => day >= year.startsOn && day <= year.endsOn)),
      lastYearToDateMinor: total(
        raised.filter(({ day }) => day >= before.startsOn && day <= monthsAfter(today, -12)),
      ),
      gifts: thisYear.reduce((sum, { gifts }) => sum + Number(gifts), 0),
      donors: giving.filter(({ thisYearMinor }) => thisYearMinor > 0).length,
      newDonors: giving.filter(({ firstOn }) => (firstOn ?? '') >= year.startsOn).length,
      months: monthsBetween(year.startsOn, year.endsOn).map((month) => ({
        month,
        amountMinor: inMonth(month),
        yearBeforeMinor: inMonth(monthsAfter(`${month}-01`, -12).slice(0, 7)),
      })),
      methods: [...methods]
        .map(([key, method]) => ({ method: wordOf(settings, 'methods', key), ...method }))
        .toSorted((a, b) => b.amountMinor - a.amountMinor),
      regular: {
        givers: new Set(regular.map(({ donorId }) => donorId)).size,
        yearlyMinor: yearly(regular).find(({ currency }) => currency === base)?.amountMinor ?? 0,
      },
      pipeline: {
        asks: asks.filter(({ closedOn }) => closedOn === null).length,
        amountMinor: stages.reduce((sum, { amountMinor }) => sum + amountMinor, 0),
        likelyMinor: stages.reduce((sum, { likelyMinor }) => sum + likelyMinor, 0),
      },
      legacies: {
        open: openLegacies.length,
        toComeMinor: openLegacies
          .filter(({ currency }) => currency === base)
          .reduce((sum, legacy) => sum + toCome(legacy), 0),
      },
      giftAid: { readyGifts: ready.gifts, readyTaxMinor: ready.taxMinor },
      campaigns: campaigns.filter(({ parent }) => parent === null).slice(0, CAMPAIGNS_SHOWN),
      todo: {
        toThank: waiting.donors,
        thanksLate: waiting.late,
        unnamed: Number(unnamed),
        missed: promises.filter(({ standing }) => standing.state === 'missed').length,
        asksLate: asks.filter(({ row }) => row.late).length,
        legaciesLate: legacies.filter(({ late }) => late).length,
        campaignsOver: campaigns.filter(({ over }) => over).length,
        unconfirmed: heldBy('unconfirmed'),
        undeclared: heldBy('undeclared'),
        lettersFailed: (await notSent(tx).execute()).length,
        paymentsToCheck: Number(paymentsToCheck),
        sourcesStopped: Number(sourcesStopped),
      },
      coming,
      warnDays: settings.warnDays,
    };
  }

  return { getFundraisingOverview };
}
