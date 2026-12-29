// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's link to its accounts package (ADR 0073). It is linked to
// practice accounts, which call nowhere, from the first day of the
// financial year. What was awarded, paid, owed and given since then has
// been sent each week, coded by programme and fund. That leaves the last fortnight
// ready to send, one record refused, one left out, one that someone voided
// in the accounts, and two programmes with no account of their own.
//
// The records are coded as modules/finance/src/server/accounts/coding.ts
// codes them, with each fund's part on its own line. What practice accounts
// hold is written out here too, which a test in apps/api checks.

import { randomInt } from 'node:crypto';

import { splitMinor } from '@pixel-scientists/domain/platform';

import type { PartWriter } from '../wave1/write.ts';
import { holder } from './bank.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
/** Anything from the last days is still to send. */
const UNSENT_DAYS = 12;

const account = (id: string, name: string, group: string) => ({
  kind: 'account',
  id,
  parentId: null,
  name,
  class: group,
});
const category = (id: string, name: string, options: readonly string[]) => [
  { kind: 'category', id, parentId: null, name, class: null },
  ...options.map((option, index) => ({
    kind: 'option',
    id: `${id}-${String(index + 1)}`,
    parentId: id,
    name: option,
    class: null,
  })),
];

/** What practice accounts hold, as modules/finance/src/server/accounts/practice.ts has it. */
export const shippedPracticeItems = [
  { kind: 'bank', id: 'practice-current', parentId: null, name: 'Current account', class: 'bank' },
  { kind: 'bank', id: 'practice-grants', parentId: null, name: 'Grants account', class: 'bank' },
  account('200', 'Donations and legacies', 'revenue'),
  account('210', 'Gift Aid', 'revenue'),
  account('260', 'Money returned by grantees', 'revenue'),
  account('300', 'Grants to organisations', 'expense'),
  account('310', 'Grants to people', 'expense'),
  account('320', 'Programme costs', 'expense'),
  account('410', 'Payment processing fees', 'expense'),
  account('610', 'Loans and recoverable grants', 'asset'),
  account('840', 'Grants payable', 'liability'),
  ...category('programme', 'Programme', ['Communities', 'Young people', 'Research', 'Emergency']),
  ...category('fund', 'Fund', ['Unrestricted', 'Designated', 'Restricted', 'Endowment']),
];

const BANK = 'practice-grants';
const PAYABLE = '840';
const GRANTS = '300';
const DONATIONS = '200';
const GIFT_AID = '210';
const FEES = '410';
/** The one name every gift goes under, as no donor is named to the accounts. */
const DONORS = 'Donations';

/** Each programme's option. The two prizes have none yet, so the settings have something to do. */
const programmeOptions: Readonly<Record<string, string>> = {
  'Neighbourhood Fund': 'programme-1',
  'Digital Inclusion Fund': 'programme-1',
};
/** Each fund's option, by the code of its type in funds.ts. */
const fundOptions: Readonly<Record<string, string>> = {
  unrestricted: 'fund-1',
  designated: 'fund-2',
  restricted: 'fund-3',
  named_fund: 'fund-3',
  endowment: 'fund-4',
};

const optionOf = (id: string | undefined) => {
  const option = shippedPracticeItems.find((item) => item.kind === 'option' && item.id === id);
  const parent = shippedPracticeItems.find(
    (item) => item.kind === 'category' && item.id === option?.parentId,
  );
  return option === undefined || parent === undefined
    ? []
    : [{ categoryId: parent.id, category: parent.name, id: option.id, name: option.name }];
};

interface Line {
  account: string;
  bank: boolean;
  amountMinor: number;
  about: string;
  options: ReturnType<typeof optionOf>;
  /** The fund a part of some income is for. */
  fundId?: string | null;
}

/** What is known of a grant that is needed to code anything on it. */
interface Award {
  id: string;
  organisation_id: string;
  title: string;
  owed_minor: string;
  currency: string;
  awarded_on: string;
  parts: { type: string; minor: number }[];
}

/** An award's or a payment's lines: each fund's part to `account`, options and all. */
function linesFor(award: Award, amountMinor: number, to: string): Line[] {
  const drawn = award.parts.reduce((sum, { minor }) => sum + minor, 0);
  const left = Number(award.owed_minor) - drawn;
  const parts = [
    ...award.parts,
    ...(left > 0 || drawn === 0 ? [{ type: '', minor: Math.max(left, 1) }] : []),
  ];
  const amounts = splitMinor(
    amountMinor,
    parts.map(({ minor }) => minor),
  );
  const lines = new Map<string, Line>();
  for (const [index, { type }] of parts.entries()) {
    const minor = amounts[index] ?? 0;
    if (minor === 0) continue;
    const options = [...optionOf(programmeOptions[award.title]), ...optionOf(fundOptions[type])];
    const key = options.map(({ id }) => id).join(' ');
    const same = lines.get(key);
    lines.set(key, {
      account: to,
      bank: false,
      amountMinor: minor + (same?.amountMinor ?? 0),
      about: award.title,
      options,
    });
  }
  return [...lines.values()];
}

/** A number as Payments makes one: ten characters no other record has. */
const numberOf = () =>
  `FF-${Array.from({ length: 10 }, () => randomInt(36).toString(36))
    .join('')
    .toUpperCase()}`;

/** Run last: it reads the awards, payments, funds and money owed as they were left. */
export async function writeAccountsLink(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const clerk = await holder(writer, 'payments_preparer');
  const approver = await holder(writer, 'payments_approver');
  const now = new Date();
  const year = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const startOn = `${String(year)}-04-01`;
  const linkedAt = new Date(`${startOn}T09:15:00Z`);
  const until = new Date(now.getTime() - UNSENT_DAYS * DAY).toISOString().slice(0, 10);
  const checkedAt = new Date(now.getTime() - 5 * 3_600_000);

  await backdated(
    client,
    [
      ['finance.accounts_link', 'set_created_at'],
      ['finance.accounts_link', 'set_updated_at'],
      ['finance.accounts_mapping', 'set_updated_at'],
      ['finance.accounts_contact', 'set_created_at'],
      ['finance.accounts_record', 'set_created_at'],
      ['finance.accounts_record', 'set_updated_at'],
    ],
    async () => {
      const linkId = await insert('finance.accounts_link', {
        tenant_id: tenantId,
        package: 'practice',
        organisation_name: 'Practice accounts',
        organisation_currency: 'GBP',
        status: 'working',
        start_on: startOn,
        sends: ['awards', 'payments', 'returns', 'repayments', 'owed', 'income'],
        payments_as: 'spend',
        arrive_as: 'approved',
        accounts: JSON.stringify({
          grants: GRANTS,
          work: '320',
          payable: PAYABLE,
          bank: BANK,
          returned: '260',
          donations: DONATIONS,
          gift_aid: GIFT_AID,
          fees: FEES,
        }),
        programme_category_id: 'programme',
        fund_category_id: 'fund',
        donors_name: DONORS,
        refreshed_at: checkedAt,
        checked_at: checkedAt,
        created_at: linkedAt,
        created_by: approver,
        updated_at: linkedAt,
        updated_by: approver,
      });
      for (const item of shippedPracticeItems) {
        await insert('finance.accounts_item', {
          tenant_id: tenantId,
          link_id: linkId,
          kind: item.kind,
          external_id: item.id,
          parent_id: item.parentId,
          name: item.name,
          class: item.class,
        });
      }

      const map = (subject: string, key: string, accountCode: string | null, option?: string) =>
        insert('finance.accounts_mapping', {
          tenant_id: tenantId,
          link_id: linkId,
          subject,
          subject_key: key,
          account_code: accountCode,
          option_id: option ?? null,
          updated_at: linkedAt,
          updated_by: approver,
        });
      const { rows: programmes } = await client.query<{ id: string; title: string }>(
        'SELECT id, title FROM grants.programme WHERE tenant_id = $1 ORDER BY title',
        [tenantId],
      );
      for (const { id, title } of programmes) {
        const option = programmeOptions[title];
        if (option !== undefined) await map('programme', id, null, option);
      }
      const { rows: funds } = await client.query<{ id: string; type_key: string }>(
        'SELECT id, type_key FROM funds.fund WHERE tenant_id = $1 ORDER BY code',
        [tenantId],
      );
      for (const { id, type_key: type } of funds) {
        const option = fundOptions[type];
        if (option !== undefined) await map('fund', id, null, option);
      }
      await map('owed_kind', 'recoverable', '610');

      // What an award owes is its amount, less what still depends on something.
      const { rows: awards } = await client.query<Award>(
        `SELECT a.id, a.organisation_id, p.title, d.currency,
                d.amount_minor - coalesce((
                  SELECT sum(gp.amount_minor) FROM grants.payment gp
                   WHERE gp.tenant_id = a.tenant_id AND gp.application_id = a.id
                     AND gp.basis = 'contingent' AND gp.paid_on IS NULL), 0) AS owed_minor,
                (d.released_at AT TIME ZONE 'UTC')::date::text AS awarded_on,
                coalesce((
                  SELECT jsonb_agg(jsonb_build_object('type', f.type_key, 'minor', al.amount_minor)
                                   ORDER BY f.code)
                    FROM funds.allocation al
                    JOIN funds.fund f ON f.tenant_id = al.tenant_id AND f.id = al.fund_id
                   WHERE al.tenant_id = a.tenant_id AND al.source_id = a.id), '[]') AS parts
           FROM grants.application a
           JOIN grants.decision d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
           JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
           JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
          WHERE a.tenant_id = $1 AND d.outcome = 'accepted' AND d.released_at IS NOT NULL
            AND d.amount_minor IS NOT NULL AND a.organisation_id IS NOT NULL`,
        [tenantId],
      );
      const awardOf = new Map(awards.map((award) => [award.id, award]));

      const contacts = new Set<string>();
      const record = async (values: {
        kind: string;
        sourceId: string;
        /** Null on income, which goes under the name `payer`. */
        party: string | null;
        payer?: string;
        dated: string;
        dueOn?: string | null;
        minor: number;
        currency: string;
        detail: string;
        path: string;
        lines: Line[];
        settles?: string;
        ledger?: 'approved' | 'reconciled' | 'voided' | 'paid';
        failed?: string;
        leftOut?: string;
      }) => {
        // Sent on the Monday after, or the day before yesterday if that has not come.
        const day = new Date(`${values.dated}T10:40:00Z`);
        const monday = new Date(day.getTime() + ((8 - day.getUTCDay()) % 7 || 7) * DAY);
        const sentAt = new Date(Math.min(monday.getTime(), now.getTime() - 2 * DAY));
        const number = numberOf();
        const sent = values.failed === undefined && values.leftOut === undefined;
        if (sent && values.party !== null && !contacts.has(values.party)) {
          contacts.add(values.party);
          await insert('finance.accounts_contact', {
            tenant_id: tenantId,
            link_id: linkId,
            party_id: values.party,
            external_id: `practice-${values.party}`,
            created_at: sentAt,
          });
        }
        return insert('finance.accounts_record', {
          tenant_id: tenantId,
          link_id: linkId,
          kind: values.kind,
          source_id: values.sourceId,
          party_id: values.party,
          payer_name: values.payer ?? null,
          number,
          dated: values.dated,
          due_on: values.dueOn ?? null,
          amount_minor: values.minor,
          currency: values.currency,
          detail: values.detail,
          path: values.path,
          lines: JSON.stringify(values.leftOut === undefined ? values.lines : []),
          settles_id: values.settles ?? null,
          attempts: values.leftOut === undefined ? 1 : 0,
          created_at: sentAt,
          created_by: clerk,
          updated_at: sentAt,
          ...(sent
            ? {
                status: 'sent',
                external_id: `practice-${values.ledger === 'voided' ? 'voided' : 'approved'}-${number}`,
                ledger_status: values.ledger ?? 'approved',
                sent_at: sentAt,
                checked_at: checkedAt,
              }
            : values.failed === undefined
              ? { status: 'left_out', reason: values.leftOut }
              : { status: 'failed', problem: 'refused', problem_detail: values.failed }),
        });
      };
      const bankLine = (minor: number, about: string): Line => ({
        account: BANK,
        bank: true,
        amountMinor: minor,
        about,
        options: [],
      });

      const between = (day: string) => day >= startOn && day <= until;
      for (const award of awards.filter(({ awarded_on: day }) => between(day))) {
        const minor = Number(award.owed_minor);
        if (minor <= 0) continue;
        await record({
          kind: 'award',
          sourceId: award.id,
          party: award.organisation_id,
          dated: award.awarded_on,
          minor,
          currency: award.currency,
          detail: award.title,
          path: `/grants/${award.id}`,
          lines: [
            ...linesFor(award, minor, GRANTS),
            { ...bankLine(-minor, award.title), account: PAYABLE, bank: false },
          ],
        });
      }

      const { rows: payments } = await client.query<{
        id: string;
        application_id: string;
        amount_minor: string;
        currency: string;
        paid_on: string;
      }>(
        `SELECT pr.id, gp.application_id, pr.amount_minor, pr.currency, pr.paid_on::text AS paid_on
           FROM finance.payment_request pr
           JOIN grants.payment gp ON gp.tenant_id = pr.tenant_id AND gp.id = pr.source_id
          WHERE pr.tenant_id = $1 AND pr.status = 'paid' AND pr.paid_on BETWEEN $2 AND $3
          ORDER BY pr.paid_on DESC, pr.id`,
        [tenantId, startOn, until],
      );
      for (const [index, payment] of payments.entries()) {
        const award = awardOf.get(payment.application_id);
        if (award === undefined) continue;
        const minor = Number(payment.amount_minor);
        await record({
          kind: 'payment',
          sourceId: payment.id,
          party: award.organisation_id,
          dated: payment.paid_on,
          minor,
          currency: payment.currency,
          detail: award.title,
          path: `/grants/${award.id}`,
          lines: [...linesFor(award, minor, PAYABLE), bankLine(minor, award.title)],
          ledger: index === 4 ? 'voided' : 'reconciled',
          ...(index === 1
            ? { failed: 'The period this is dated in is locked. Unlock it, or use a later date.' }
            : {}),
          ...(index === 9
            ? { leftOut: 'Entered by hand in the accounts while the link was down.' }
            : {}),
        });
      }

      const { rows: owed } = await client.query<{
        id: string;
        payer: string;
        reference: string;
        kind_key: string;
        minor: string;
        agreed_on: string;
        due_on: string;
        grant_id: string | null;
        receipts: { id: string; day: string; minor: number }[];
      }>(
        `SELECT o.id, o.payer_party_id AS payer, o.reference, o.kind_key, o.amount_minor AS minor,
                o.agreed_on::text, o.source_id AS grant_id,
                (SELECT max(d.due_on)::text FROM finance.owed_due d
                   JOIN finance.owed_plan p ON p.id = d.plan_id
                  WHERE p.owed_id = o.id AND p.version = (
                    SELECT max(version) FROM finance.owed_plan WHERE owed_id = o.id)) AS due_on,
                coalesce((SELECT jsonb_agg(jsonb_build_object(
                            'id', c.id, 'day', c.received_on, 'minor', c.amount_minor)
                            ORDER BY c.received_on)
                   FROM finance.owed_receipt c WHERE c.owed_id = o.id), '[]') AS receipts
           FROM finance.owed o
          WHERE o.tenant_id = $1 AND o.status <> 'cancelled'
          ORDER BY o.agreed_on`,
        [tenantId],
      );
      const labels: Readonly<Record<string, string>> = {
        unspent: 'Unspent grant',
        overpaid: 'Overpayment',
        recoverable: 'Recoverable grant',
        clawback: 'Condition not met',
        other: 'Something else',
      };
      for (const debt of owed) {
        const to = debt.kind_key === 'recoverable' ? '610' : '260';
        const about = `${labels[debt.kind_key] ?? debt.kind_key} ${debt.reference}`;
        const award = awardOf.get(debt.grant_id ?? '');
        const lines = (minor: number): Line[] =>
          (award === undefined
            ? [{ account: to, bank: false, amountMinor: minor, about, options: [] }]
            : linesFor(award, minor, to)
          ).map((line) => ({ ...line, about }));
        const common = {
          party: debt.payer,
          currency: 'GBP',
          detail: about,
          path: `/payments/owed/${debt.id}`,
        };
        const total = Number(debt.minor);
        const paid = debt.receipts.reduce((sum, { minor }) => sum + minor, 0);
        let invoice: string | undefined;
        if (between(debt.agreed_on)) {
          invoice = await record({
            ...common,
            kind: 'owed',
            sourceId: debt.id,
            dated: debt.agreed_on,
            dueOn: debt.due_on,
            minor: total,
            lines: lines(total),
            ledger: paid === total ? 'paid' : 'approved',
          });
        }
        for (const receipt of debt.receipts) {
          if (!between(receipt.day)) continue;
          await record({
            ...common,
            kind: 'owed_receipt',
            sourceId: receipt.id,
            dated: receipt.day,
            minor: receipt.minor,
            lines:
              invoice === undefined
                ? [...lines(receipt.minor), bankLine(receipt.minor, about)]
                : [bankLine(receipt.minor, about)],
            ...(invoice === undefined ? {} : { settles: invoice }),
            ledger: 'reconciled',
          });
        }
      }

      const typeOf = new Map(funds.map(({ id, type_key: type }) => [id, type]));
      const { rows: own } = await client.query<{ id: string | null }>(
        'SELECT income_fund_id AS id FROM funds.settings WHERE tenant_id = $1',
        [tenantId],
      );
      for (const sum of await readMoneyIn(writer, startOn, until)) {
        const net = sum.parts.reduce((total, part) => total + part.minor, 0);
        const came = net > 0;
        // One sort of thing needs no saying twice.
        const mixed = new Set(sum.parts.map(({ kind }) => kind)).size > 1;
        const lines = new Map<string, Line>();
        for (const { kind, minor, fund } of sum.parts) {
          const to = kind === 'fee' ? FEES : kind === 'gift_aid' ? GIFT_AID : DONATIONS;
          const key = JSON.stringify([to, kind, minor < 0, fund]);
          lines.set(key, {
            account: to,
            bank: false,
            amountMinor: (lines.get(key)?.amountMinor ?? 0) + (came ? minor : -minor),
            about: mixed ? `${partWords[kind]}, ${sum.detail}` : sum.detail,
            options: optionOf(fundOptions[typeOf.get(fund ?? own[0]?.id ?? '') ?? '']),
            fundId: fund,
          });
        }
        await record({
          kind: came ? 'income' : 'income_back',
          sourceId: sum.id,
          party: null,
          payer: sum.payer ?? DONORS,
          dated: sum.day,
          minor: Math.abs(net),
          currency: 'GBP',
          detail: sum.detail,
          path: sum.path,
          lines: [...lines.values(), bankLine(Math.abs(net), sum.detail)],
          ledger: 'reconciled',
        });
      }
    },
  );
}

const partWords = {
  gift: 'Gifts',
  gift_aid: 'Gift Aid',
  refund: 'Refunds',
  dispute: 'Disputed payments',
  fee: 'Payment fees',
} as const;

interface MoneyIn {
  readonly id: string;
  readonly detail: string;
  /** Who paid it in; null where donors did. */
  readonly payer: string | null;
  readonly day: string;
  readonly path: string;
  /** Below zero for what went out, such as a fee. */
  readonly parts: readonly {
    readonly kind: keyof typeof partWords;
    readonly minor: number;
    readonly fund: string | null;
  }[];
}

/**
 * Each sum that reached the bank or left it, as moneyIn() in
 * modules/fundraising/src/server/income.ts tells them to the accounts: a
 * payment service's payout with its fees and refunds, what was paid in
 * together on one slip, each gift that came by itself, a gift paid back,
 * and what HMRC paid on a claim.
 */
async function readMoneyIn(
  { client, tenantId }: PartWriter,
  from: string,
  until: string,
): Promise<readonly MoneyIn[]> {
  const { rows: banked } = await client.query<MoneyIn>(
    `WITH sum AS (
       SELECT d.id, d.arrived_on, d.reference, d.fee_minor,
              CASE d.platform WHEN 'stripe' THEN 'Stripe' WHEN 'gocardless' THEN 'GoCardless'
                              WHEN 'justgiving' THEN 'JustGiving' END AS service
         FROM fundraising.deposit d
        WHERE d.tenant_id = $1 AND d.status = 'arrived' AND d.arrived_on BETWEEN $2 AND $3
          AND (d.kind = 'paid_in' OR d.matched_at IS NOT NULL)
     ), part AS (
       SELECT p.deposit_id AS id, p.taken_on AS day, p.id AS part_id,
              CASE p.kind WHEN 'payment' THEN 'gift' WHEN 'failure' THEN 'refund' ELSE p.kind END AS kind,
              p.amount_minor AS minor, g.fund_id AS fund
         FROM fundraising.payment p
         LEFT JOIN fundraising.payment about
           ON p.kind = 'gift_aid' AND about.tenant_id = p.tenant_id AND about.kind = 'payment'
          AND about.platform = p.platform AND about.external_id = p.payment_ref
         LEFT JOIN fundraising.gift g ON g.id = coalesce(p.gift_id, about.gift_id)
        WHERE p.tenant_id = $1
        UNION ALL
       SELECT p.deposit_id, p.taken_on, p.id, 'fee', -p.fee_minor, NULL
         FROM fundraising.payment p WHERE p.tenant_id = $1 AND p.fee_minor <> 0
        UNION ALL
       SELECT g.deposit_id, g.received_on, g.id, 'gift', g.amount_minor, g.fund_id
         FROM fundraising.gift g WHERE g.tenant_id = $1
        UNION ALL
       SELECT sum.id, sum.arrived_on, sum.id, 'fee', -sum.fee_minor, NULL
         FROM sum WHERE sum.fee_minor <> 0 AND sum.service IS NULL
     )
     SELECT s.id, s.service AS payer, s.arrived_on::text AS day, '/fundraising/bank/' || s.id AS path,
            concat_ws(' ', coalesce(s.service || ' payout', 'Gifts paid in together'),
                      nullif(s.reference, '')) AS detail,
            jsonb_agg(jsonb_build_object('kind', p.kind, 'minor', p.minor, 'fund', p.fund)
                      ORDER BY p.day, p.part_id) AS parts
       FROM sum s JOIN part p ON p.id = s.id
      GROUP BY s.id, s.service, s.arrived_on, s.reference
      UNION ALL
     SELECT g.id, NULL, g.received_on::text, '/fundraising/gifts/' || g.id, 'Gift',
            jsonb_build_array(jsonb_build_object('kind', 'gift', 'minor', g.amount_minor, 'fund', g.fund_id))
       FROM fundraising.gift g
      WHERE g.tenant_id = $1 AND g.received_on BETWEEN $2 AND $3 AND g.deposit_id IS NULL
        AND g.method_key IN ('transfer', 'standing_order')
        AND (g.status = 'recorded' OR g.given_back_on IS NOT NULL)
      UNION ALL
     SELECT g.id, NULL, g.given_back_on::text, '/fundraising/gifts/' || g.id, 'Gift paid back',
            jsonb_build_array(jsonb_build_object('kind', 'refund', 'minor', -g.amount_minor, 'fund', g.fund_id))
       FROM fundraising.gift g
      WHERE g.tenant_id = $1 AND g.given_back_on BETWEEN $2 AND $3
        AND (g.deposit_id IS NOT NULL OR g.method_key IN ('transfer', 'standing_order'))
      ORDER BY day, id`,
    [tenantId, from, until],
  );
  // What HMRC paid goes where the gifts went, less the tax on any that were paid back.
  const { rows: claims } = await client.query<{
    id: string;
    number: string;
    reference: string;
    day: string;
    received: string;
    given: { fund: string | null; minor: number }[];
    back: { fund: string | null; minor: number }[];
  }>(
    `SELECT c.id, c.number, c.hmrc_reference AS reference, c.settled_on::text AS day,
            c.received_minor AS received,
            coalesce(jsonb_agg(jsonb_build_object('fund', l.fund_id, 'minor', l.minor)
                     ORDER BY l.fund_id) FILTER (WHERE l.kind = 'gift'), '[]') AS given,
            coalesce(jsonb_agg(jsonb_build_object('fund', l.fund_id,
                       'minor', floor(l.minor * c.rate_percent / (100 - c.rate_percent)))
                     ORDER BY l.fund_id) FILTER (WHERE l.kind = 'adjustment'), '[]') AS back
       FROM fundraising.claim c
       JOIN (SELECT l.claim_id, l.kind, g.fund_id, sum(l.donation_minor) AS minor
               FROM fundraising.claim_line l JOIN fundraising.gift g ON g.id = l.gift_id
              WHERE l.tenant_id = $1 GROUP BY 1, 2, 3) l ON l.claim_id = c.id
      WHERE c.tenant_id = $1 AND c.status = 'settled' AND c.settled_on BETWEEN $2 AND $3
      GROUP BY c.id
      ORDER BY c.settled_on, c.id`,
    [tenantId, from, until],
  );
  return [
    ...banked,
    ...claims.map(({ id, number, reference, day, received, given, back }): MoneyIn => {
      const amounts = splitMinor(
        back.reduce((sum, { minor }) => sum + minor, Number(received)),
        given.map(({ minor }) => minor),
      );
      return {
        id,
        detail: `Gift Aid claim ${number} ${reference}`,
        payer: 'HMRC',
        day,
        path: `/fundraising/gift-aid/claims/${id}`,
        parts: [
          ...given.map(({ fund }, index) => ({
            kind: 'gift_aid' as const,
            minor: amounts[index] ?? 0,
            fund,
          })),
          ...back.map(({ fund, minor }) => ({ kind: 'gift_aid' as const, minor: -minor, fund })),
        ],
      };
    }),
  ];
}
