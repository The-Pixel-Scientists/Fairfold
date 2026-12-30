// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the demo funder does for the funds it holds for others (ADR 0133).
// The Tolsgarth Family Fund shows all of it: capital that is kept, a yearly
// share charged every quarter, what its investments did, what the family
// said about its awards, and a balance from the accounts halfway through
// the year that is a little more than Fairfold had made it. Its latest
// charge has not been taken, so there is one to take. The Harbour Endowment
// keeps capital too, and gives its investment manager's charge.
//
// The seed cannot import a module, so it works out each charge here the way
// Fund Accounting does. The family's fund pays for whole awards only, which
// keeps that to a sum. To check one, take it out on the fund's page: it is due
// again, at what Fund Accounting makes it.

import { addDays, addMonths } from '@pixel-scientists/domain/platform';

import type { PartWriter } from '../wave1/write.ts';
import { holder } from './bank.ts';
import { backdated } from './desk.ts';

export const FAMILY = '905';
const ENDOWMENT = '900';
const GENERAL = '100';
const YOUNG = '315';

const FAMILY_START = { minor: 433_650_00, capital: 385_000_00 } as const;
const ENDOWMENT_CAPITAL = 3_090_000_00;
/** 1.25%, in hundredths of a per cent. */
const RATE = 125;
/** Bank interest on the family's money, which the accounts had and Fairfold did not. */
const INTEREST = 31_42;

interface Entry {
  readonly day: string;
  readonly kind: 'income' | 'gain' | 'loss' | 'release' | 'charge';
  readonly minor: number;
  readonly onCapital?: boolean;
  readonly note?: string;
}

const signed = ({ kind, minor }: Entry) =>
  kind === 'release' ? 0 : kind === 'loss' || kind === 'charge' ? -minor : minor;

export async function writeHeldFunds(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const clerk = await holder(writer, 'funds_manager');
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const year = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const yearEnd = `${String(year)}-03-31`;
  const autumn = `${String(year)}-09-30`;

  const { rows: funds } = await client.query<{ id: string; code: string; donor: string | null }>(
    'SELECT id, code, donor_party_id AS donor FROM funds.fund WHERE tenant_id = $1',
    [tenantId],
  );
  const fund = (code: string) => {
    const found = funds.find((row) => row.code === code);
    if (found === undefined) throw new Error(`The demo has no fund with the code ${code}.`);
    return found;
  };
  const family = fund(FAMILY);
  if (family.donor === null) throw new Error('Nobody gave the family fund.');

  // Every gift to the family's fund and every payment of an award from it, by day.
  const { rows: moved } = await client.query<{ day: string; minor: string }>(
    `SELECT received_on::text AS day, amount_minor AS minor
       FROM fundraising.gift
      WHERE tenant_id = $1 AND fund_id = $2 AND status = 'recorded'
      UNION ALL
     -- One sent to Payments is paid once Payments says so.
     SELECT coalesce(gp.paid_on, pr.paid_on)::text, -gp.amount_minor
       FROM funds.allocation al
       JOIN grants.payment gp ON gp.tenant_id = al.tenant_id AND gp.application_id = al.source_id
       LEFT JOIN finance.payment_request pr
         ON pr.tenant_id = gp.tenant_id AND pr.source_id = gp.id AND pr.source_module = 'grants'
        AND pr.status = 'paid'
      WHERE al.tenant_id = $1 AND al.fund_id = $2
        AND coalesce(gp.paid_on, pr.paid_on) IS NOT NULL
      UNION ALL
     SELECT hp.paid_on::text, -hp.amount_minor
       FROM funds.allocation al
       JOIN grants.history_payment hp
         ON hp.tenant_id = al.tenant_id AND hp.application_id = al.source_id
      WHERE al.tenant_id = $1 AND al.fund_id = $2 AND hp.currency = 'GBP'
      UNION ALL
     SELECT rp.received_on::text, rp.amount_minor
       FROM funds.allocation al
       JOIN grants.repayment rp
         ON rp.tenant_id = al.tenant_id AND rp.application_id = al.source_id
      WHERE al.tenant_id = $1 AND al.fund_id = $2 AND rp.status = 'recorded'`,
    [tenantId, family.id],
  );

  const day = (monthAndDay: string) => `${String(year)}-${monthAndDay}`;
  const past = <T extends { readonly day: string }>(rows: readonly T[]) =>
    rows.filter((row) => row.day <= today);
  const familyEntries: Entry[] = past<Entry>([
    { day: day('06-30'), kind: 'income', minor: 3_118_40, note: 'Dividends, April to June.' },
    {
      day: day('06-30'),
      kind: 'gain',
      minor: 6_240_00,
      onCapital: true,
      note: 'From the investment manager’s June report.',
    },
    {
      day: day('07-14'),
      kind: 'release',
      minor: 14_000_00,
      note: 'Agreed by the trustees in July.',
    },
    { day: day('09-30'), kind: 'income', minor: 2_964_75, note: 'Dividends, July to September.' },
    {
      day: day('09-30'),
      kind: 'loss',
      minor: 3_875_00,
      onCapital: true,
      note: 'From the investment manager’s September report.',
    },
  ]);
  const endowmentEntries: Entry[] = past<Entry>([
    { day: day('06-30'), kind: 'income', minor: 24_310_00, note: 'Dividends, April to June.' },
    {
      day: day('07-03'),
      kind: 'charge',
      minor: 2_388_05,
      onCapital: true,
      note: 'Investment manager, April to June',
    },
    { day: day('09-30'), kind: 'income', minor: 23_685_50, note: 'Dividends, July to September.' },
    {
      day: day('10-05'),
      kind: 'charge',
      minor: 2_402_90,
      onCapital: true,
      note: 'Investment manager, July to September',
    },
  ]);

  // In the fund at the end of a day, from the year-end balance.
  const entries: Entry[] = [...familyEntries];
  const heldOn = (last: string) =>
    FAMILY_START.minor +
    moved
      .filter((row) => row.day > yearEnd && row.day <= last)
      .reduce((sum, { minor }) => sum + Number(minor), 0) +
    entries
      .filter((entry) => entry.day > yearEnd && entry.day <= last)
      .reduce((sum, entry) => sum + signed(entry), 0);

  // The quarters that are over, from the one the year-end balance closes. The latest waits to be taken.
  const firstDay = `${String(year)}-01-01`;
  const quarters: { from: string; to: string }[] = [];
  for (let from = firstDay; ; from = addMonths(from, 3)) {
    const to = addDays(addMonths(from, 3), -1);
    if (to >= today) break;
    quarters.push({ from, to });
  }

  await backdated(
    client,
    [
      ['funds.accounts_figure', 'set_created_at'],
      ['funds.charge_rule', 'set_created_at'],
      ['funds.charge_rule', 'set_updated_at'],
      ['funds.fund_charge', 'set_created_at'],
      ['funds.fund_charge', 'set_updated_at'],
      ['funds.entry', 'set_created_at'],
      ['funds.donor_view', 'set_created_at'],
    ],
    async () => {
      // At ten in the morning of a day, or now for one that is not over.
      const at = (on: string) =>
        new Date(Math.min(Date.parse(`${on}T10:00:00Z`), now.getTime() - 60_000));
      const by = { created_by: clerk, updated_by: clerk };
      await client.query(
        `UPDATE funds.fund SET keeps_capital = true, gifts_to_capital = true, ask_donor = true
          WHERE tenant_id = $1 AND id = $2`,
        [tenantId, family.id],
      );
      await client.query(
        'UPDATE funds.fund SET keeps_capital = true WHERE tenant_id = $1 AND id = $2',
        [tenantId, fund(ENDOWMENT).id],
      );
      await client.query(
        'UPDATE funds.fund SET ask_donor = true WHERE tenant_id = $1 AND id = $2',
        [tenantId, fund(YOUNG).id],
      );
      const figure = (on: string, minor: number, capital: number, note: string) =>
        insert('funds.accounts_figure', {
          tenant_id: tenantId,
          fund_id: family.id,
          as_at: on,
          amount_minor: minor,
          capital_minor: capital,
          currency: 'GBP',
          note,
          created_at: at(addDays(on, 24)),
          created_by: clerk,
        });
      await figure(
        yearEnd,
        FAMILY_START.minor,
        FAMILY_START.capital,
        'From the year-end accounts.',
      );
      // The endowment's balance was written with the others, before anyone said how much is capital.
      await client.query(`ALTER TABLE funds.accounts_figure DISABLE TRIGGER USER`);
      await client.query(
        'UPDATE funds.accounts_figure SET capital_minor = $3 WHERE tenant_id = $1 AND fund_id = $2',
        [tenantId, fund(ENDOWMENT).id, ENDOWMENT_CAPITAL],
      );
      await client.query(`ALTER TABLE funds.accounts_figure ENABLE TRIGGER USER`);

      const rule = (values: Record<string, unknown>) =>
        insert('funds.charge_rule', {
          tenant_id: tenantId,
          currency: 'GBP',
          ...by,
          created_at: at(firstDay),
          updated_at: at(firstDay),
          ...values,
        });
      const yearly = await rule({
        name: 'Looking after a family fund',
        basis: 'held',
        rate: RATE,
        measured: 'end',
        every: 'quarter',
        to_fund_id: fund(GENERAL).id,
      });
      const ofGifts = await rule({
        name: 'Share of new gifts',
        basis: 'gifts',
        rate: 500,
        every: 'half_year',
        to_fund_id: fund(GENERAL).id,
      });
      const charged = (fundId: string, ruleId: string, startsOn: string) =>
        insert('funds.fund_charge', {
          tenant_id: tenantId,
          fund_id: fundId,
          rule_id: ruleId,
          currency: 'GBP',
          starts_on: startsOn,
          ...by,
          created_at: at(startsOn),
          updated_at: at(startsOn),
        });
      const familyCharge = await charged(family.id, yearly, firstDay);
      await charged(fund(YOUNG).id, ofGifts, `${String(year)}-10-01`);

      const add = (fundId: string, entry: Entry, more: Record<string, unknown> = {}) =>
        insert('funds.entry', {
          tenant_id: tenantId,
          fund_id: fundId,
          kind: entry.kind,
          moved_on: entry.day,
          amount_minor: entry.minor,
          currency: 'GBP',
          on_capital: entry.onCapital ?? false,
          note: entry.note ?? '',
          created_at: at(addDays(entry.day, 2)),
          created_by: clerk,
          ...more,
        });
      for (const entry of familyEntries) await add(family.id, entry);
      for (const entry of endowmentEntries) await add(fund(ENDOWMENT).id, entry);
      for (const { from, to } of quarters.slice(0, -1)) {
        const base = to <= yearEnd ? FAMILY_START.minor : heldOn(to);
        const charge: Entry = {
          day: addDays(to, 5),
          kind: 'charge',
          // A quarter of the yearly share, a half penny rounded up.
          minor: Math.floor((base * RATE * 2 + 40_000) / 80_000),
        };
        await add(family.id, charge, {
          to_fund_id: fund(GENERAL).id,
          fund_charge_id: familyCharge,
          covers_from: from,
          covers_to: to,
          base_minor: base,
          worked_minor: charge.minor,
        });
        entries.push(charge);
      }

      if (addDays(autumn, 24) <= today) {
        const { rows } = await client.query<{ gifts: string }>(
          `SELECT coalesce(sum(amount_minor), 0) AS gifts FROM fundraising.gift
            WHERE tenant_id = $1 AND fund_id = $2 AND status = 'recorded'
              AND received_on > $3 AND received_on <= $4`,
          [tenantId, family.id, yearEnd, autumn],
        );
        const onCapital = familyEntries.reduce(
          (sum, entry) =>
            sum +
            (entry.kind === 'release'
              ? -entry.minor
              : entry.onCapital === true
                ? signed(entry)
                : 0),
          0,
        );
        await figure(
          autumn,
          heldOn(autumn) + INTEREST,
          FAMILY_START.capital + Number(rows[0]?.gifts ?? 0) + onCapital,
          'From the half-year accounts, with interest from the bank.',
        );
      }

      await writeViews(writer, family.id, family.donor ?? '', clerk);
    },
  );
}

/** What the family said about their latest awards, and about an application still being read. */
async function writeViews(
  { client, insert, tenantId }: PartWriter,
  fundId: string,
  donorId: string,
  clerk: string,
): Promise<void> {
  const { rows: awards } = await client.query<{ id: string; day: string; told: Date }>(
    `SELECT d.application_id AS id, (d.released_at - interval '9 days')::date::text AS day,
            d.released_at - interval '8 days' AS told
       FROM funds.allocation al
       JOIN grants.decision d ON d.tenant_id = al.tenant_id AND d.application_id = al.source_id
      WHERE al.tenant_id = $1 AND al.fund_id = $2 AND al.source_kind = 'award'
      ORDER BY d.released_at DESC, d.application_id
      LIMIT 3`,
    [tenantId, fundId],
  );
  const { rows: waiting } = await client.query<{ id: string }>(
    `SELECT a.id
       FROM grants.application a
       JOIN party.organisation o ON o.tenant_id = a.tenant_id AND o.id = a.organisation_id
       LEFT JOIN grants.decision d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
      WHERE a.tenant_id = $1 AND a.status = 'submitted' AND d.id IS NULL
        AND o.name = 'Low Fellgate Youth Project'
      ORDER BY a.submitted_at DESC
      LIMIT 1`,
    [tenantId],
  );
  const said = [
    ['agreed', 'They would like a photo of the first session, if the group is happy to send one.'],
    ['suggested', 'They heard about the group from a neighbour.'],
    ['agreed', ''],
  ] as const;
  const view = (id: string, answer: string, day: string, note: string, time: Date) =>
    insert('funds.donor_view', {
      tenant_id: tenantId,
      fund_id: fundId,
      donor_party_id: donorId,
      source_module: 'grants',
      source_kind: 'award',
      source_id: id,
      answer,
      given_on: day,
      note,
      created_at: time,
      created_by: clerk,
    });
  for (const [index, award] of awards.entries()) {
    const [answer, note] = said[index] ?? ['agreed', ''];
    await view(award.id, answer, award.day, note, award.told);
  }
  const lastWeek = new Date(Date.now() - 6 * 86_400_000);
  for (const { id } of waiting) {
    await view(
      id,
      'agreed',
      lastWeek.toISOString().slice(0, 10),
      'They would be glad to pay for the whole of it.',
      lastWeek,
    );
  }
}
