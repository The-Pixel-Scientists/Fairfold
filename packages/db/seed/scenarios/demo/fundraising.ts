// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the demo funder raises (ADR 0075), so Fundraising opens on three
// years of giving and not an empty page: people who give every month, two
// winter appeals, two sponsored swims, a campaign for a building, trusts and
// companies asked for money, legacies, and a Gift Aid claim every quarter.
//
// It leaves work to do: gifts to thank for, some of them late, a thank-you
// email that did not go, a file of gifts with three nobody could be found
// for, regular gifts and pledges with a payment missing, asks and a legacy
// past their day, a campaign that has ended and is still open, declarations
// to confirm in writing, and a claim ready to make up. Callum Armstrong
// raises the money and Hannah Bell makes the claims.
//
// The rows are written as the API would leave them, with their own times,
// past the triggers that stamp now(). Run after writeFunds(), whose funds
// the gifts go to. The words and letters are checked by a test in apps/api.

import { randomUUID } from 'node:crypto';

import { formatDay, formatMoney } from '@pixel-scientists/domain/platform';

import { insertRows } from '../../bulk.ts';
import { fictionalPostcode } from '../../synthetic.ts';
import { generator } from '../../volume.ts';
import { addOrganisation, personEmail } from '../wave1/write.ts';
import type { PartWriter } from '../wave1/write.ts';
import { holder } from './bank.ts';
import { backdated } from './desk.ts';
import {
  CHARITY,
  demoAsks,
  demoCampaigns,
  demoFundraisingWords,
  demoGiftAid,
  demoLegacies,
  demoLetters,
  demoPledges,
  demoReceipts,
  demoReminders,
  demoSmallDonations,
  familyNames,
  fundDonors,
  givenNames,
  givers,
  streets,
  SUPPORTER_PURPOSE,
  towns,
} from './fundraising-data.ts';
import type { CampaignKey, DemoCampaign, Donor, Giver } from './fundraising-data.ts';
import { CARD, CONNECTED, DIRECT_DEBIT, writePaymentsIn } from './payments-in.ts';

const DAY = 86_400_000;
const SUPPORTERS = 196;
/** The first this many of them give every month, quarter or year. */
const REGULAR = 60;
/** How many Gift Aid claims there have been, one a quarter. */
const CLAIMS = 12;
const RATE = 20;

type Row = Readonly<Record<string, unknown>>;

const isoDay = (time: Date) => time.toISOString().slice(0, 10);

/** `months` after a day of the month that every month has. */
function monthsAfter(day: string, months: number): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  return isoDay(new Date(Date.UTC(year, month - 1 + months, date)));
}

/** The last day of the financial year a day falls in, from April to March. */
const yearEnd = (day: string) =>
  `${String(Number(day.slice(0, 4)) + (Number(day.slice(5, 7)) >= 4 ? 1 : 0))}-03-31`;

const money = (minor: number) => formatMoney({ amountMinor: minor, currency: 'GBP' });

const longDate = (day: string) => formatDay(day);

interface Supporter {
  readonly id: string;
  readonly title: string;
  readonly names: readonly [given: string, family: string];
  readonly house: string;
  readonly address: string;
  readonly postcode: string;
}

/** A gift as it is made up here, before it is a row. */
interface Gift {
  readonly id: string;
  readonly donor: string | null;
  /** Who a thank-you is written to. */
  readonly to: string;
  readonly day: string;
  readonly minor: number;
  readonly method: string;
  readonly campaign: CampaignKey | null;
  readonly fund: string | null;
  readonly regular: boolean;
  readonly thank: boolean;
  readonly bar: string | null;
  readonly benefit: number;
  readonly person: boolean;
  voided: readonly [days: number, reason: string] | null;
  readonly more: Row;
}

interface Declared {
  readonly id: string;
  readonly from: string | null;
  readonly gift: string | null;
  readonly given: string;
  readonly ended: string | null;
  readonly unconfirmed: boolean;
  readonly overseas: boolean;
  readonly supporter: Supporter;
}

/** Turned off while these rows are written with their own times. */
const TRIGGERS = [
  ...[
    'campaign',
    'ask',
    'promise',
    'promise_date',
    'legacy',
    'gift_import',
    'gift',
    'declaration',
    'claim',
    'claim_line',
    'letter',
    'payment_source',
    'deposit',
    'payment',
  ].map((table) => [`fundraising.${table}`, 'set_created_at'] as const),
  ...[
    'settings',
    'campaign',
    'ask',
    'promise',
    'legacy',
    'gift',
    'declaration',
    'claim',
    'payment_source',
  ].map((table) => [`fundraising.${table}`, 'set_updated_at'] as const),
];

export async function writeFundraising(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const random = generator(20_261_222);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
  const now = Date.now();
  const at = (days: number) => new Date(now + days * DAY);
  const on = (days: number) => isoDay(at(days));
  const today = on(0);
  const minor = (pounds: number) => pounds * 100;

  const fundraiser = await holder(writer, 'fundraiser');
  const claimer = await holder(writer, 'gift_aid_claimer');
  const by = { created_by: fundraiser, updated_by: fundraiser };
  const times = (days: number) => ({ created_at: at(days), updated_at: at(days) });
  const bulk = (table: string, rows: readonly Row[]) =>
    insertRows(
      client,
      table,
      rows.map((row) => ({ tenant_id: tenantId, ...row })),
      {},
    );

  const { rows: funds } = await client.query<{
    id: string;
    name: string;
    donor_party_id: string | null;
  }>('SELECT id, name, donor_party_id FROM funds.fund WHERE tenant_id = $1', [tenantId]);
  const fundNamed = (name: string | undefined) => {
    if (name === undefined) return null;
    const fund = funds.find((some) => some.name === name);
    if (fund === undefined) throw new Error(`The demo funder has no fund called ${name}.`);
    return fund;
  };

  // The organisations that give, and the people.
  const donors = new Map<Donor, string>();
  for (const key of Object.keys(givers) as Giver[]) {
    donors.set(key, await addOrganisation(writer, givers[key]));
  }
  for (const key of Object.keys(fundDonors) as (keyof typeof fundDonors)[]) {
    const id = fundNamed(fundDonors[key])?.donor_party_id;
    if (id === undefined || id === null) throw new Error(`Nobody gave ${fundDonors[key]}.`);
    donors.set(key, id);
  }
  const { rows: donorNames } = await client.query<{ id: string; name: string }>(
    'SELECT id, name FROM party.organisation WHERE tenant_id = $1 AND id = ANY ($2::uuid[])',
    [tenantId, [...donors.values()]],
  );
  const organisationName = (id: string) => donorNames.find((row) => row.id === id)?.name ?? '';

  const supporters = Array.from({ length: SUPPORTERS }, (_, index): Supporter => {
    const [title, given] = givenNames[(index * 11) % givenNames.length] ?? ['Mx', 'Ada'];
    // Each given name comes round once in 30, and with another family name each time.
    const turn = Math.floor(index / givenNames.length);
    const family = familyNames[(index * 5 + turn) % familyNames.length] ?? 'Dunn';
    return {
      id: randomUUID(),
      title,
      names: [given, family],
      house: String(between(1, 140)),
      address: `${pick(streets)}, ${pick(towns)}`,
      postcode: fictionalPostcode(22_000 + index * 13),
    };
  });
  await bulk(
    'party.party',
    supporters.map(({ id }) => ({ id, kind: 'person' })),
  );
  await bulk(
    'party.person',
    supporters.map(({ id, names }) => ({
      id,
      given_name: names[0],
      family_name: names[1],
      email: personEmail(tenant, 'supporters', names),
    })),
  );

  await writeContact(writer, supporters, fundraiser, at);

  await backdated(client, TRIGGERS, async () => {
    await insert('fundraising.settings', {
      tenant_id: tenantId,
      words: JSON.stringify(demoFundraisingWords),
      letters: JSON.stringify(demoLetters),
      gift_aid: JSON.stringify(demoGiftAid),
      contact_purposes: [SUPPORTER_PURPOSE.key],
      thank_days: demoReminders.thankDays,
      warn_days: demoReminders.warnDays,
      late_days: demoReminders.lateDays,
      lapse_months: demoReminders.lapseMonths,
      receipts: JSON.stringify(demoReceipts),
      small_donations: JSON.stringify(demoSmallDonations),
      updated_by: fundraiser,
      updated_at: at(-1_160),
    });

    const campaigns = new Map<CampaignKey, string>();
    const entries = Object.entries(demoCampaigns) as [CampaignKey, DemoCampaign][];
    for (const [key, campaign] of entries) {
      const created = Math.min(campaign.starts - 14, -1);
      campaigns.set(
        key,
        await insert('fundraising.campaign', {
          tenant_id: tenantId,
          parent_id:
            campaign.inside === undefined ? null : campaigns.get(campaign.inside as CampaignKey),
          name: campaign.name,
          kind_key: campaign.kind,
          summary: campaign.summary,
          starts_on: on(campaign.starts),
          ends_on: campaign.ends === undefined ? null : on(campaign.ends),
          target_minor: campaign.target === undefined ? null : minor(campaign.target),
          currency: 'GBP',
          fund_id: fundNamed(campaign.fund)?.id ?? null,
          lead_id: fundraiser,
          close_note: campaign.closed?.[1] ?? '',
          closed_at: campaign.closed === undefined ? null : at(campaign.closed[0]),
          closed_by: campaign.closed === undefined ? null : fundraiser,
          ...by,
          created_at: at(created),
          updated_at: at(campaign.closed?.[0] ?? created),
        }),
      );
    }
    const fundOf = (key: CampaignKey | null) =>
      key === null ? null : (fundNamed((demoCampaigns[key] as DemoCampaign).fund)?.id ?? null);

    const gifts: Gift[] = [];
    const add = (
      gift: Pick<Gift, 'donor' | 'to' | 'day' | 'minor' | 'method'> & Partial<Gift>,
    ): Gift => {
      const added: Gift = {
        id: randomUUID(),
        campaign: null,
        fund: fundOf(gift.campaign ?? null),
        regular: false,
        thank: true,
        bar: null,
        benefit: 0,
        person: false,
        voided: null,
        more: {},
        ...gift,
      };
      gifts.push(added);
      return added;
    };
    const fromPerson = (
      { id, names, title }: Supporter,
      gift: Pick<Gift, 'day' | 'minor' | 'method'> & Partial<Gift>,
    ) => add({ donor: id, to: `${title} ${names[1]}`, person: true, ...gift });
    const supporter = (index: number): Supporter => {
      const found = supporters[index];
      if (found === undefined) throw new Error(`There is no supporter ${String(index)}.`);
      return found;
    };

    // Regular gifts, each paid on its day or the day after.
    for (let index = 0; index < REGULAR; index += 1) {
      const giver = supporter(index);
      const method = index % 4 === 1 ? DIRECT_DEBIT : 'standing_order';
      const frequency = index % 15 === 7 ? 'yearly' : index % 13 === 5 ? 'quarterly' : 'monthly';
      const every = { monthly: 1, quarterly: 3, yearly: 12 }[frequency];
      const pounds =
        frequency === 'yearly' ? pick([120, 250, 500]) : pick([5, 10, 10, 15, 20, 25, 40]);
      // More of them join as the years go on, and the last in the month before the seed runs.
      const joined = Math.round(-28 - 1_100 * (1 - Math.sqrt((index + 1) / REGULAR)));
      const starts = `${on(joined).slice(0, 8)}${String(between(1, 28)).padStart(2, '0')}`;
      const stopped = index % 9 === 4 && joined < -300 ? between(joined + 200, -30) : null;
      const promise = await insert('fundraising.promise', {
        tenant_id: tenantId,
        kind: 'regular',
        donor_party_id: giver.id,
        amount_minor: minor(pounds),
        currency: 'GBP',
        frequency,
        method_key: method,
        starts_on: starts,
        campaign_id: campaigns.get('friends'),
        fund_id: fundOf('friends'),
        stopped_on: stopped === null ? null : on(stopped),
        stop_reason:
          stopped === null
            ? ''
            : pick([
                'Money is tight this year',
                'Retired',
                'Now gives through a will',
                'Did not say',
              ]),
        ...by,
        ...times(joined - 3),
        ...(stopped === null ? {} : { updated_at: at(stopped + 1) }),
      });
      const paid: string[] = [];
      for (let count = 0; ; count += every) {
        const due = monthsAfter(starts, count);
        if (due >= today || (stopped !== null && due >= on(stopped))) break;
        paid.push(due);
      }
      // Three have a payment missing: their bank sent nothing.
      const missing = stopped === null && index % 20 === 11 ? 2 : 0;
      for (const [count, day] of paid.slice(0, paid.length - missing).entries()) {
        fromPerson(giver, {
          day,
          minor: minor(pounds),
          method,
          campaign: 'friends',
          regular: true,
          thank: count === 0,
          more: { promise_id: promise },
        });
      }
    }

    // Gifts to each appeal and event, from people who give now and then.
    const imports = new Map<string, { id: string; day: number; count: number }>();
    const sums = [10, 10, 20, 20, 25, 25, 30, 40, 50, 50, 75, 100, 150, 250] as const;
    let turn = 0;
    const next = () => {
      turn += 1;
      // Most come from the people who give now and then, and some from those who give every month.
      return supporter(
        turn % 6 === 0 ? (turn * 7) % REGULAR : REGULAR + ((turn * 35) % (SUPPORTERS - REGULAR)),
      );
    };
    for (const [key, campaign] of entries) {
      if (campaign.gifts === undefined) continue;
      const [count, from, to] = campaign.gifts;
      for (let index = 0; index < count; index += 1) {
        // Appeals bring in most at the start.
        const day = Math.round(from + (to - from) * random() ** 1.5);
        const method =
          campaign.method !== undefined && random() < 0.85
            ? campaign.method
            : pick(['cheque', 'transfer', 'platform', key === 'boathouse' ? 'cheque' : 'cash']);
        const pounds = pick(sums) * (key === 'boathouse' ? 10 : 1);
        const file = method === 'platform' ? `giving-page-${on(day).slice(0, 7)}.csv` : null;
        const batch =
          file === null ? undefined : (imports.get(file) ?? { id: randomUUID(), day, count: 0 });
        if (file !== null && batch !== undefined) {
          batch.day = Math.max(batch.day, day);
          batch.count += 1;
          imports.set(file, batch);
        }
        fromPerson(next(), {
          day: on(day),
          minor: minor(pounds),
          method,
          campaign: key,
          bar: campaign.kind === 'challenge' && random() < 0.06 ? 'raffle' : null,
          benefit: campaign.kind === 'challenge' && pounds >= 100 && random() < 0.2 ? minor(12) : 0,
          more: {
            ...(batch === undefined ? {} : { import_id: batch.id }),
            ...(method === 'platform' ? { reference: `GP-${String(48_000 + gifts.length)}` } : {}),
          },
        });
      }
    }
    // Everything else: money sent in with a note, or in someone's memory.
    for (let index = 0; index < 320; index += 1) {
      const day = -1 - Math.floor(1_090 * random());
      fromPerson(next(), {
        day: on(day),
        minor: minor(pick(sums)),
        method: pick(['cheque', 'transfer', 'transfer', 'cash', 'charity_account']),
        fund: fundNamed('General fund')?.id ?? null,
        more: index % 12 === 0 ? { note: 'Given in memory of a friend.' } : {},
      });
    }
    // Nobody can be named for a collection tin.
    for (let back = 1; back <= 34; back += 1) {
      add({
        donor: null,
        to: '',
        day: on(-back * 31),
        minor: between(3_100, 16_400),
        method: 'tin',
        fund: fundNamed('General fund')?.id ?? null,
        thank: false,
        more: { note: pick(['The harbour café', 'The ferry ticket office', 'The library desk']) },
      });
    }
    // Last week's file from the giving page has three names that matched nobody.
    const latest = { id: randomUUID(), day: -3, count: 3 };
    imports.set('giving-page-last-week.csv', latest);
    for (const [index, [name, pounds]] of (
      [
        ['J Heron', 25],
        ['The Proudlocks', 60],
        ['K. Dodds-Tait', 15],
      ] as const
    ).entries()) {
      add({
        donor: null,
        to: '',
        day: on(-5 + index),
        minor: minor(pounds),
        method: 'platform',
        campaign: 'winterOnline',
        more: {
          import_id: latest.id,
          reference: `GP-${String(49_900 + index)}`,
          note: `The file named ${name}.`,
        },
      });
    }

    const asks: { row: Row }[] = [];
    for (const ask of demoAsks) {
      const party = donors.get(ask.from) ?? '';
      const ended = ask.stage === 'won' || ask.stage === 'lost' || ask.stage === 'dropped';
      const id = randomUUID();
      asks.push({
        row: {
          id,
          party_id: party,
          name: ask.name,
          kind_key: ask.kind,
          stage_key: ask.stage,
          stage_since: on(ask.since),
          amount_minor: ask.pounds === undefined ? null : minor(ask.pounds),
          currency: 'GBP',
          likelihood: ask.likelihood,
          decision_on: ask.decides === undefined ? null : on(ask.decides),
          owner_id: fundraiser,
          next_step: ask.next?.[0] ?? '',
          next_on: ask.next === undefined ? null : on(ask.next[1]),
          campaign_id: ask.campaign === undefined ? null : campaigns.get(ask.campaign),
          fund_id: fundNamed(ask.fund)?.id ?? fundOf(ask.campaign ?? null),
          note: ask.note ?? '',
          closed_on: ended ? on(ask.since) : null,
          ...by,
          created_at: at(ask.opened),
          updated_at: at(ask.since),
        },
      });
      for (const [days, pounds, restriction] of ask.paid ?? []) {
        add({
          donor: party,
          to: organisationName(party),
          day: on(days),
          minor: minor(pounds),
          method: 'transfer',
          campaign: ask.campaign ?? null,
          fund: fundNamed(ask.fund)?.id ?? fundOf(ask.campaign ?? null),
          bar: 'company',
          more: { ask_id: id, restriction: restriction ?? '' },
        });
      }
    }
    await bulk(
      'fundraising.ask',
      asks.map(({ row }) => row),
    );

    for (const pledge of demoPledges) {
      const person = typeof pledge.from === 'number' ? supporter(pledge.from) : null;
      const party =
        typeof pledge.from === 'number' ? (person?.id ?? '') : (donors.get(pledge.from) ?? '');
      const promise = await insert('fundraising.promise', {
        tenant_id: tenantId,
        kind: 'pledge',
        donor_party_id: party,
        amount_minor: minor(pledge.dates.reduce((sum, [, pounds]) => sum + pounds, 0)),
        currency: 'GBP',
        method_key: 'cheque',
        starts_on: on(pledge.made),
        campaign_id: campaigns.get(pledge.campaign),
        fund_id: fundOf(pledge.campaign),
        note: pledge.note ?? '',
        stopped_on: pledge.stopped === undefined ? null : on(pledge.stopped[0]),
        stop_reason: pledge.stopped?.[1] ?? '',
        ...by,
        ...times(pledge.made),
      });
      for (const [days, pounds] of pledge.dates) {
        await insert('fundraising.promise_date', {
          tenant_id: tenantId,
          promise_id: promise,
          due_on: on(days),
          amount_minor: minor(pounds),
          created_by: fundraiser,
          created_at: at(pledge.made),
        });
      }
      for (const [days, pounds] of pledge.paid) {
        const gift = {
          day: on(days),
          minor: minor(pounds),
          method: 'cheque',
          campaign: pledge.campaign,
          more: { promise_id: promise },
        };
        if (person === null) add({ donor: party, to: organisationName(party), ...gift });
        else fromPerson(person, gift);
      }
    }

    for (const legacy of demoLegacies) {
      const id = await insert('fundraising.legacy', {
        tenant_id: tenantId,
        estate_name: legacy.estate,
        contact_party_id: donors.get('solicitors'),
        share: legacy.share,
        stage_key: legacy.stage,
        told_on: on(legacy.told),
        estimate_minor: legacy.pounds === undefined ? null : minor(legacy.pounds),
        currency: 'GBP',
        expected_on: legacy.expected === undefined ? null : on(legacy.expected),
        fund_id: fundNamed(legacy.fund)?.id ?? null,
        note: legacy.note ?? '',
        closed_on: legacy.closed === undefined ? null : on(legacy.closed),
        ...by,
        created_at: at(legacy.told),
        updated_at: at(legacy.closed ?? Math.min(legacy.told + 60, -1)),
      });
      for (const [days, pounds] of legacy.paid ?? []) {
        add({
          donor: null,
          to: '',
          day: on(days),
          minor: minor(pounds),
          method: 'transfer',
          fund: fundNamed(legacy.fund)?.id ?? null,
          thank: false,
          more: { legacy_id: id },
        });
      }
    }

    // Gifts by card on the website since it was connected, and one file from JustGiving. Enthuse's comes below.
    for (let days = CONNECTED + 2; days < -3; days += 2 + (days % 3 === 0 ? 1 : 0)) {
      const warm = days > -46;
      fromPerson(next(), {
        day: on(days),
        minor: minor(pick(sums)),
        method: CARD,
        campaign: warm ? 'winterOnline' : null,
        ...(warm ? {} : { fund: fundNamed('General fund')?.id ?? null }),
      });
    }
    const justGiving = randomUUID();
    const sponsored = Array.from({ length: 9 }, (_, index) =>
      fromPerson(next(), {
        day: on(-128 + index),
        minor: minor(pick([10, 20, 25, 50])),
        method: 'platform',
        campaign: 'swim',
        bar: 'platform',
        more: { import_id: justGiving },
      }),
    );

    // Two cheques that Gift Aid was claimed on have since been paid back, and one gift was typed twice.
    const single = gifts.filter(
      ({ person, regular, bar, benefit, minor, more }) =>
        person &&
        !regular &&
        bar === null &&
        benefit === 0 &&
        minor <= 10_000 &&
        more['promise_id'] === undefined,
    );
    const near = (days: number) => single.find(({ day }) => day >= on(days) && day < on(days + 60));
    const paidBack = [near(-280), near(-200)];
    const [early, later] = paidBack;
    if (early === undefined || later === undefined)
      throw new Error('No gift was there to pay back.');
    early.voided = [-70, 'refunded'];
    later.voided = [-9, 'bounced'];
    const twice = fromPerson(supporter(80), { day: on(-33), minor: minor(50), method: 'cheque' });
    twice.voided = [-32, 'mistake'];
    const refunded = gifts.find(({ method, day }) => method === CARD && day >= on(-30));
    if (refunded === undefined) throw new Error('No card gift was there to give back.');
    refunded.voided = [-20, 'refunded'];
    const enthuse = randomUUID();
    const walked = [15, 20, 10, 40, 25, 10, 30].map((pounds, index) =>
      fromPerson(supporter(30 + index * 9), {
        day: on(-41 + index),
        minor: minor(pounds),
        method: 'platform',
        campaign: 'winterOnline',
        bar: 'platform',
        more: { import_id: enthuse },
      }),
    );

    await bulk(
      'fundraising.gift_import',
      [...imports].map(([file, { id, day, count }]) => ({
        id,
        file_name: file,
        gifts: count,
        created_at: at(Math.min(day + 2, -1)),
        created_by: fundraiser,
      })),
    );
    await bulk('fundraising.gift_import', [
      {
        id: justGiving,
        file_name: 'justgiving-harbour-swim.csv',
        gifts: sponsored.length,
        platform: 'justgiving',
        method_key: 'platform',
        campaign_id: campaigns.get('swim'),
        claims_gift_aid: true,
        created_at: at(-98),
        created_by: fundraiser,
      },
      {
        id: enthuse,
        file_name: 'enthuse-winter-walk.csv',
        gifts: walked.length,
        platform: 'enthuse',
        method_key: 'platform',
        campaign_id: campaigns.get('winterOnline'),
        claims_gift_aid: true,
        created_at: at(-24),
        created_by: fundraiser,
      },
    ]);
    const daysTo = (day: string) => (Date.parse(day) - Date.parse(today)) / DAY;
    await bulk(
      'fundraising.gift',
      gifts.map((gift) => {
        const recorded = at(Math.min(daysTo(gift.day) + 2, -0.2));
        return {
          id: gift.id,
          donor_party_id: gift.donor,
          received_on: gift.day,
          amount_minor: gift.minor,
          currency: 'GBP',
          method_key: gift.method,
          reference: gift.more['reference'] ?? null,
          campaign_id: gift.campaign === null ? null : campaigns.get(gift.campaign),
          fund_id: gift.fund,
          restriction: gift.more['restriction'] ?? '',
          promise_id: gift.more['promise_id'] ?? null,
          legacy_id: gift.more['legacy_id'] ?? null,
          ask_id: gift.more['ask_id'] ?? null,
          benefit_minor: gift.benefit,
          gift_aid_bar: gift.bar,
          thanks_wanted: gift.thank,
          note: gift.more['note'] ?? '',
          import_id: gift.more['import_id'] ?? null,
          status: gift.voided === null ? 'recorded' : 'voided',
          void_reason: gift.voided?.[1] ?? null,
          voided_at: gift.voided === null ? null : at(gift.voided[0]),
          voided_by: gift.voided === null ? null : fundraiser,
          ...by,
          created_at: recorded,
          updated_at: gift.voided === null ? recorded : at(gift.voided[0]),
        };
      }),
    );

    const declared = declarationsOf(supporters, gifts, [early.donor, later.donor], random, on);
    await bulk(
      'fundraising.declaration',
      declared.map((declaration) => {
        const { supporter: donor, overseas } = declaration;
        const spoken = declaration.unconfirmed || random() < 0.1;
        const created = at(Math.min(daysTo(declaration.given) + 1, -0.2));
        return {
          id: declaration.id,
          donor_party_id: donor.id,
          way: spoken ? 'spoken' : pick(['paper', 'online']),
          given_on: declaration.given,
          gift_id: declaration.gift,
          from_on: declaration.from,
          wording: (declaration.gift === null
            ? demoGiftAid.wordingAll
            : demoGiftAid.wordingOne
          ).replace('{{charity}}', CHARITY),
          title: donor.title,
          first_name: donor.names[0],
          last_name: donor.names[1],
          house: donor.house,
          address: overseas ? 'Rua do Cais, Vila Clara, Portugal' : donor.address,
          postcode: overseas ? null : donor.postcode,
          overseas,
          confirmed_on: spoken && !declaration.unconfirmed ? declaration.given : null,
          ended_on: declaration.ended,
          ...by,
          created_at: created,
          updated_at: created,
        };
      }),
    );
    const payer = (index: number) => {
      const { names } = supporter(index);
      return { name: names.join(' '), email: personEmail(tenant, 'supporters', names) };
    };
    await writePaymentsIn(writer, bulk, {
      gifts,
      justGiving: { id: justGiving, gifts: sponsored },
      enthuse: { id: enthuse, gifts: walked },
      refunded: refunded.id,
      known: [payer(64), payer(91), payer(120)],
      general: fundNamed('General fund')?.id ?? null,
      campaign: campaigns.get('friends') ?? null,
      fundraiser,
    });
    await writeClaims(writer, { gifts, declared, claimer, at, on, back: early });
    await writeLetters(writer, bulk, { gifts, fundraiser, at, on, daysTo });
  });
}

/** Whether they agreed to hear about appeals: the shared purpose the settings name. */
async function writeContact(
  { client, tenantId }: PartWriter,
  supporters: readonly Supporter[],
  recorder: string,
  at: (days: number) => Date,
): Promise<void> {
  await client.query(
    `UPDATE app.tenant
        SET consent_purposes = jsonb_set(consent_purposes, '{purposes}',
              consent_purposes -> 'purposes' || $2::jsonb)
      WHERE id = $1`,
    [tenantId, JSON.stringify([SUPPORTER_PURPOSE])],
  );
  const consent = ({ id }: Supporter, state: 'given' | 'withdrawn', days: number) => ({
    id: randomUUID(),
    tenant_id: tenantId,
    person_id: id,
    purpose: SUPPORTER_PURPOSE.key,
    channel: 'email',
    state,
    privacy_notice_version: '1.0',
    source: 'staff',
    recorded_at: at(days),
    recorded_by: recorder,
  });
  const agreed = supporters.filter((_, index) => index % 5 < 3);
  await insertRows(
    client,
    'party.consent',
    [
      ...agreed.map((supporter, index) => consent(supporter, 'given', -700 + index * 5)),
      ...agreed.filter((_, index) => index % 19 === 8).map((s) => consent(s, 'withdrawn', -40)),
    ],
    {},
  );
}

/**
 * Declarations from about three in four of the people who gave: most for
 * every gift, a few for one gift, two since cancelled, one from abroad, and
 * three made by telephone and not yet confirmed.
 */
function declarationsOf(
  supporters: readonly Supporter[],
  gifts: readonly Gift[],
  always: readonly (string | null)[],
  random: () => number,
  on: (days: number) => string,
): Declared[] {
  const first = new Map<string, Gift>();
  for (const gift of gifts) {
    if (gift.donor === null || !gift.person) continue;
    const had = first.get(gift.donor);
    if (had === undefined || gift.day < had.day) first.set(gift.donor, gift);
  }
  return supporters.flatMap((supporter, index): Declared[] => {
    const gift = first.get(supporter.id);
    if (gift === undefined) return [];
    const kept = always.includes(supporter.id);
    const unconfirmed = !kept && index % 55 === 33;
    if (!kept && !unconfirmed && random() < 0.26) return [];
    const one = !kept && index % 23 === 9;
    const ended = !kept && index % 61 === 14 && gift.day < on(-300);
    return [
      {
        id: randomUUID(),
        gift: one ? gift.id : null,
        from: one ? null : gift.day,
        given: gift.day,
        ended: !one && ended ? on(-75) : null,
        unconfirmed,
        overseas: index === 101,
        supporter,
      },
    ];
  });
}

/** A claim every quarter for what had come in by then. The last has been sent and not paid. */
async function writeClaims(
  { client, insert, tenantId }: PartWriter,
  {
    gifts,
    declared,
    claimer,
    at,
    on,
    back,
  }: {
    readonly gifts: readonly Gift[];
    readonly declared: readonly Declared[];
    readonly claimer: string;
    readonly at: (days: number) => Date;
    readonly on: (days: number) => string;
    /** The gift paid back in time for the last claim to give its tax back. */
    readonly back: Gift;
  },
): Promise<void> {
  const covering = (gift: Gift): Declared | undefined =>
    declared.find(
      ({ supporter, from, gift: only, ended, unconfirmed }) =>
        supporter.id === gift.donor &&
        !unconfirmed &&
        (only === gift.id ||
          (from !== null && from <= gift.day && (ended === null || gift.day < ended))),
    );
  const done = new Set<string>();
  for (let number = 1; number <= CLAIMS; number += 1) {
    const sent = -18 - 91 * (CLAIMS - number);
    const to = on(sent - 6);
    const ready = gifts.flatMap((gift) => {
      const declaration = covering(gift);
      const out = gift.voided !== null && on(gift.voided[0]) <= to;
      return declaration === undefined ||
        done.has(gift.id) ||
        gift.day > to ||
        gift.bar !== null ||
        out
        ? []
        : [{ gift, declaration }];
    });
    if (ready.length === 0) continue;
    const claim = await insert('fundraising.claim', {
      tenant_id: tenantId,
      number,
      to_on: to,
      rate_percent: RATE,
      created_by: claimer,
      updated_by: claimer,
      created_at: at(sent - 5),
      updated_at: at(sent - 5),
    });
    const line = (gift: Gift, { id, supporter, overseas }: Declared, kind: string): Row => ({
      id: randomUUID(),
      tenant_id: tenantId,
      claim_id: claim,
      gift_id: gift.id,
      declaration_id: id,
      donor_party_id: supporter.id,
      kind,
      donation_minor: gift.minor,
      given_on: gift.day,
      title: supporter.title,
      first_name: supporter.names[0],
      last_name: supporter.names[1],
      house: supporter.house,
      postcode: overseas ? null : supporter.postcode,
      overseas,
      created_at: at(sent - 5),
      created_by: claimer,
    });
    const returned = number === CLAIMS ? covering(back) : undefined;
    await insertRows(
      client,
      'fundraising.claim_line',
      [
        ...ready.map(({ gift, declaration }) => line(gift, declaration, 'gift')),
        ...(returned === undefined ? [] : [line(back, returned, 'adjustment')]),
      ],
      {},
    );
    for (const { gift } of ready) done.add(gift.id);
    const tax =
      Math.floor(ready.reduce((sum, { gift }) => sum + gift.minor, 0) / 4) -
      (returned === undefined ? 0 : Math.floor(back.minor / 4));
    const last = ready.reduce((latest, { gift }) => (gift.day > latest ? gift.day : latest), '');
    const end = yearEnd(last);
    const settled = number < CLAIMS;
    await client.query(
      `UPDATE fundraising.claim
          SET status = $2, sent_on = $3, hmrc_reference = $4, settled_on = $5,
              received_minor = $6, updated_at = $7
        WHERE id = $1`,
      [
        claim,
        settled ? 'settled' : 'sent',
        on(sent),
        `GA-${String(7_310 + number * 47)}`,
        settled ? on(sent + 17) : null,
        settled ? tax : null,
        at(settled ? sent + 17 : sent),
      ],
    );
    await client.query('UPDATE fundraising.claim_line SET keep_until = $2 WHERE claim_id = $1', [
      claim,
      `${String(Number(end.slice(0, 4)) + 6)}${end.slice(4)}`,
    ]);
  }
  await client.query(
    `UPDATE fundraising.declaration d
        SET keep_until = kept.until
       FROM (SELECT declaration_id, max(keep_until) AS until
               FROM fundraising.claim_line WHERE tenant_id = $1 GROUP BY 1) kept
      WHERE d.id = kept.declaration_id`,
    [tenantId],
  );
}

/**
 * A thank-you for each gift that wanted one, within a week or so. This
 * week's are still to write, a few before them were missed, and one email
 * was refused.
 */
async function writeLetters(
  { tenantId }: PartWriter,
  bulk: (table: string, rows: readonly Row[]) => Promise<void>,
  {
    gifts,
    fundraiser,
    at,
    on,
    daysTo,
  }: {
    readonly gifts: readonly Gift[];
    readonly fundraiser: string;
    readonly at: (days: number) => Date;
    readonly on: (days: number) => string;
    readonly daysTo: (day: string) => number;
  },
): Promise<void> {
  const letters: Row[] = [];
  const links: Row[] = [];
  const wanted = gifts
    .filter(({ thank, donor, voided }) => thank && donor !== null && voided?.[1] !== 'mistake')
    .toSorted((a, b) => a.day.localeCompare(b.day));
  const [thankYou, friends] = demoLetters;
  let failed = false;
  let missed = 0;
  for (const [index, gift] of wanted.entries()) {
    const given = daysTo(gift.day);
    const sent = given + 2 + (index % 7);
    if (sent > -2) continue;
    if (given > -44 && given < -16 && missed < 4 && index % 5 === 0) {
      missed += 1;
      continue;
    }
    const template = gift.regular ? friends : thankYou;
    const email = gift.person && gift.method !== 'cheque';
    const refused = email && !failed && given > -14;
    if (refused) failed = true;
    const campaign = gift.campaign === null ? '' : `, ${demoCampaigns[gift.campaign].name}`;
    const values: Readonly<Record<string, string>> = {
      greeting: gift.to,
      amount: money(gift.minor),
      gifts: `${money(gift.minor)} on ${longDate(gift.day)}${campaign}`,
      organisation: CHARITY,
    };
    const id = randomUUID();
    letters.push({
      id,
      tenant_id: tenantId,
      donor_party_id: gift.donor,
      way: email ? 'email' : 'print',
      template_key: template.key,
      person_id: email ? gift.donor : null,
      subject: template.subject,
      body: template.body.replaceAll(
        /\{\{([a-z]+)\}\}/g,
        (whole, name: string) => values[name] ?? whole,
      ),
      status: email ? (refused ? 'failed' : 'sent') : 'printed',
      outcome_code: refused ? 'rejected' : null,
      sent_on: on(sent),
      created_by: fundraiser,
      created_at: at(sent),
    });
    links.push({ id: randomUUID(), letter_id: id, gift_id: gift.id });
  }
  await bulk('fundraising.letter', letters);
  await bulk('fundraising.letter_gift', links);
}
