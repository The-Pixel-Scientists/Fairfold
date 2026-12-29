// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A giving site's file, read in the browser (ADR 0103). Each row becomes a
// payment to check, unless it is here already. Where the file names the
// payout a row was in, the payout is made up of its rows, and what they come
// to after fees is what the bank statement shows.

import {
  entryIdOf,
  fundraisingMessages,
  fundraisingRefusals,
  type FilePlatform,
  type PaymentFile,
  type PaymentFileKind,
  type PaymentFileList,
  type PaymentFileRow,
  type PaymentFileTaken,
} from '../../contracts/index.ts';
import {
  fieldProblem,
  fundraisingDb,
  iso,
  type Args,
  type FundraisingDependencies,
  type Tx,
} from '../context.ts';
import { checkMoney } from '../money.ts';
import { mayUse, readSettings } from '../settings.ts';
import { leaveOutReturns, settleDeposits } from './decide.ts';

const FILES_SHOWN = 20;

interface Entry {
  readonly id: string;
  readonly kind: PaymentFileKind;
  readonly about: string;
  readonly takenOn: string;
  /** Below zero for money that went back. */
  readonly amountMinor: number;
  readonly feeMinor: number;
  readonly payerName: string;
  readonly payerEmail: string;
  readonly detail: string;
  readonly payout: PaymentFileRow['payout'];
}

/** What a row says happened: the payment, and any Gift Aid that came with it. */
export function entriesOf(platform: FilePlatform, row: PaymentFileRow): Entry[] {
  const named = row.kind === 'payment';
  const one: Entry = {
    id: entryIdOf(platform, row.kind, row),
    kind: row.kind,
    about: row.about ?? row.reference,
    takenOn: row.takenOn,
    amountMinor: row.kind === 'refund' ? -row.amountMinor : row.amountMinor,
    feeMinor: row.feeMinor,
    payerName: named ? row.payerName : '',
    payerEmail: named ? row.payerEmail : '',
    detail: named ? row.detail : '',
    payout: row.payout,
  };
  if (row.giftAidMinor === 0 || !named) return [one];
  return [
    one,
    {
      ...one,
      id: entryIdOf(platform, 'gift_aid', row),
      kind: 'gift_aid',
      amountMinor: row.giftAidMinor,
      feeMinor: 0,
      payerName: '',
      payerEmail: '',
      detail: '',
    },
  ];
}

/** The payouts some entries were in, each with what reached the bank and the last day named for it. */
export function payoutsOf(
  entries: readonly Entry[],
): { id: string; arrivedOn: string; amountMinor: number }[] {
  const payouts = new Map<string, { id: string; arrivedOn: string; amountMinor: number }>();
  for (const { payout, amountMinor, feeMinor } of entries) {
    if (payout === null) continue;
    const had = payouts.get(payout.reference);
    payouts.set(payout.reference, {
      id: payout.reference,
      arrivedOn: had === undefined || payout.on > had.arrivedOn ? payout.on : had.arrivedOn,
      amountMinor: (had?.amountMinor ?? 0) + amountMinor - feeMinor,
    });
  }
  return [...payouts.values()];
}

export function paymentFileHandlers(deps: FundraisingDependencies) {
  const refuse = (reason: keyof typeof fundraisingRefusals) =>
    deps.refuse(409, fundraisingRefusals[reason]);
  const field = fieldProblem(deps);

  async function takePaymentFile({
    tx,
    context,
    input: { body },
  }: Args<{ body: PaymentFile }>): Promise<PaymentFileTaken> {
    const db = fundraisingDb(tx);
    const { platform } = body;
    if (!mayUse(await readSettings(tx), 'methods', body.methodKey)) {
      throw field('methodKey', fundraisingMessages.method);
    }
    await checkMoney(deps, tx, body, null);
    const today = await deps.today(tx);
    const late = body.rows.findIndex(
      ({ takenOn, payout }) => takenOn > today || (payout !== null && payout.on > today),
    );
    if (late !== -1) {
      throw field(`rows.${String(late)}.takenOn`, fundraisingMessages.receivedOn);
    }

    const entries = body.rows.flatMap((row) => entriesOf(platform, row));
    if (new Set(entries.map(({ id }) => id)).size !== entries.length) {
      throw field('rows', fundraisingMessages.fileRepeats);
    }
    const here = new Map(
      (
        await db
          .selectFrom('fundraising.payment')
          .select(['id', 'external_id', 'import_id', 'deposit_id', 'amount_minor'])
          .where('platform', '=', platform)
          .where(
            'external_id',
            'in',
            entries.map(({ id }) => id),
          )
          .orderBy('id')
          .forUpdate()
          .execute()
      ).map((payment) => [payment.external_id, payment]),
    );
    const fresh = entries.filter(({ id }) => !here.has(id));
    // A later file can say which payout took a payment that an earlier one had no payout for.
    const paidOut = entries.flatMap((entry) => {
      const payment = here.get(entry.id);
      return entry.payout !== null &&
        payment !== undefined &&
        payment.import_id !== null &&
        payment.deposit_id === null &&
        Number(payment.amount_minor) === entry.amountMinor
        ? [{ ...entry, paymentId: payment.id }]
        : [];
    });
    const taken = fresh.length + paidOut.length;
    if (taken === 0) throw refuse('fileTaken');

    const payouts = payoutsOf([...fresh, ...paidOut]);
    const known =
      payouts.length === 0
        ? undefined
        : await db
            .selectFrom('fundraising.deposit')
            .select('id')
            .where('platform', '=', platform)
            .where(
              'external_id',
              'in',
              payouts.map(({ id }) => id),
            )
            .limit(1)
            .executeTakeFirst();
    if (known !== undefined) throw refuse('filePayoutTaken');

    const { id } = await db
      .insertInto('fundraising.gift_import')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        file_name: body.fileName,
        gifts: Math.min(taken, body.rows.length),
        platform,
        method_key: body.methodKey,
        campaign_id: body.campaignId,
        fund_id: body.fundId,
        claims_gift_aid: body.claimsGiftAid,
        receipts: body.receipts,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    const depositIds = await addPayouts(tx, context.membership.id, body, payouts);
    const depositOf = ({ payout }: Entry): string | null =>
      payout === null ? null : (depositIds.get(payout.reference) ?? null);
    if (fresh.length > 0) {
      await db
        .insertInto('fundraising.payment')
        .values((eb) =>
          fresh.map((entry) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            platform,
            import_id: id,
            kind: entry.kind,
            external_id: entry.id,
            payment_ref: entry.about,
            taken_on: entry.takenOn,
            amount_minor: entry.amountMinor,
            fee_minor: entry.feeMinor,
            currency: body.currency,
            payer_name: entry.payerName,
            payer_email: entry.payerEmail,
            detail: entry.detail,
            status: entry.kind === 'gift_aid' ? 'none' : 'waiting',
            deposit_id: depositOf(entry),
          })),
        )
        .execute();
    }
    for (const entry of paidOut) {
      await db
        .updateTable('fundraising.payment')
        .set({ deposit_id: depositOf(entry), fee_minor: entry.feeMinor })
        .where('id', '=', entry.paymentId)
        .execute();
    }
    await leaveOutReturns(tx);
    await settleDeposits(tx);
    await context.audit.record({
      action: 'fundraising.payments.imported',
      entityId: id,
      changes: {
        'fundraising.gift_import.platform': { after: platform },
        'fundraising.gift_import.gifts': { after: Math.min(taken, body.rows.length) },
      },
    });
    return readPaymentFile(tx, id);
  }

  async function addPayouts(
    tx: Tx,
    membershipId: string,
    { platform, currency }: PaymentFile,
    payouts: ReturnType<typeof payoutsOf>,
  ): Promise<ReadonlyMap<string, string>> {
    if (payouts.length === 0) return new Map();
    const rows = await fundraisingDb(tx)
      .insertInto('fundraising.deposit')
      .values((eb) =>
        payouts.map((payout) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          kind: 'payout',
          platform,
          external_id: payout.id,
          arrived_on: payout.arrivedOn,
          amount_minor: payout.amountMinor,
          currency,
          reference: payout.id,
          status: 'arrived',
          listed_at: eb.fn<Date>('now', []),
          created_by: membershipId,
        })),
      )
      .returning(['id', 'external_id'])
      .execute();
    return new Map(rows.map((row) => [row.external_id ?? '', row.id]));
  }

  const files = (tx: Tx) =>
    fundraisingDb(tx)
      .selectFrom('fundraising.gift_import')
      .select(['id', 'file_name', 'platform', 'gifts', 'created_at'])
      .where('platform', 'is not', null);

  const fileOf = (
    row: Awaited<ReturnType<ReturnType<typeof files>['execute']>>[number],
  ): PaymentFileTaken => ({
    id: row.id,
    fileName: row.file_name,
    platform: row.platform as FilePlatform,
    taken: row.gifts,
    at: iso(row.created_at),
  });

  async function readPaymentFile(tx: Tx, importId: string): Promise<PaymentFileTaken> {
    const row = await files(tx).where('id', '=', importId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return fileOf(row);
  }

  async function listPaymentFiles({ tx }: Args<unknown>): Promise<PaymentFileList> {
    const rows = await files(tx)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(FILES_SHOWN)
      .execute();
    return { files: rows.map(fileOf) };
  }

  return { takePaymentFile, readPaymentFile, listPaymentFiles };
}
