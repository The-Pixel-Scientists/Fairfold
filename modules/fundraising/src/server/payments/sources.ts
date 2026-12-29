// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Connections to payment services (ADR 0103). The charity makes a key that
// can only read, in its own account, and gives it to Fairfold. It is sealed
// before it is kept, and nothing the console asks ever answers with it.
// Every change here needs the permission to set Fundraising up and a recent
// sign-in, which the routes check.

import {
  checkSourceKey,
  daysAfter,
  fundraisingMessages,
  fundraisingRefusals,
  isPracticeKey,
  paymentServiceKeys,
  type PaymentService,
  type PaymentSource,
  type PaymentSourceChange,
  type PaymentSourceInput,
  type PaymentSourceKey,
  type PaymentSourceList,
} from '../../contracts/index.ts';
import {
  changesBetween,
  fieldProblem,
  fundraisingDb,
  iso,
  isoOrNull,
  onlyChanged,
  refusing,
  type Args,
  type FundraisingDependencies,
  type Tx,
} from '../context.ts';
import { campaignNames, fundNames, namedOf } from '../gifts.ts';
import { mayUse, readSettings, wordOf } from '../settings.ts';

const SOURCE = 'fundraising.payment_source';

export interface SourceParams {
  readonly params: { readonly paymentSourceId: string };
}

export function sourceHandlers(deps: FundraisingDependencies) {
  const refuse = (reason: keyof typeof fundraisingRefusals) =>
    deps.refuse(409, fundraisingRefusals[reason]);
  const refused = refusing(deps, fundraisingRefusals);
  const field = fieldProblem(deps);

  /** Nobody's real key belongs where anyone can sign in. */
  function checkDemo(kind: PaymentService, practice: boolean): void {
    if (!deps.demo) return;
    if (paymentServiceKeys[kind].practice === null) throw refuse('sourceDemoPaypal');
    if (!practice) throw refuse('sourceDemo');
  }

  async function readSources(tx: Tx, id?: string): Promise<PaymentSource[]> {
    let query = fundraisingDb(tx)
      .selectFrom(`${SOURCE} as s`)
      .select((eb) => [
        's.id',
        's.kind',
        's.name',
        's.account_name',
        's.practice',
        's.made_up',
        's.status',
        's.problem',
        eb.cast<string>('s.start_on', 'text').as('start_on'),
        's.method_key',
        's.campaign_id',
        's.fund_id',
        's.records_known',
        's.receipts',
        's.read_to',
        's.checked_at',
        's.updated_at',
        eb
          .selectFrom('fundraising.payment as p')
          .select((inner) => inner.fn.countAll<string>().as('waiting'))
          .whereRef('p.source_id', '=', 's.id')
          .where('p.status', '=', 'waiting')
          .as('waiting'),
      ]);
    if (id !== undefined) query = query.where('s.id', '=', id);
    const rows = await query
      .orderBy((eb) => eb('s.status', '=', 'ended'))
      .orderBy('s.created_at')
      .orderBy('s.id')
      .execute();
    const settings = await readSettings(tx);
    const campaigns = await campaignNames(
      tx,
      rows.map((row) => row.campaign_id),
    );
    const funds = await fundNames(
      deps,
      tx,
      rows.map((row) => row.fund_id),
    );
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind as PaymentService,
      name: row.name,
      accountName: row.account_name,
      practice: row.practice,
      madeUp: row.made_up,
      status: row.status as PaymentSource['status'],
      problem: row.problem as PaymentSource['problem'],
      startOn: row.start_on,
      method: wordOf(settings, 'methods', row.method_key),
      campaign: namedOf(campaigns, row.campaign_id),
      fund: namedOf(funds, row.fund_id),
      recordsKnown: row.records_known,
      receipts: row.receipts,
      readTo: isoOrNull(row.read_to),
      checkedAt: isoOrNull(row.checked_at),
      waiting: Number(row.waiting ?? 0),
      updatedAt: iso(row.updated_at),
    }));
  }

  async function readSource(tx: Tx, id: string): Promise<PaymentSource> {
    const [source] = await readSources(tx, id);
    if (source === undefined) throw deps.notFound();
    return source;
  }

  async function checkSettings(
    tx: Tx,
    body: PaymentSourceChange,
    had: {
      readonly method_key: string;
      readonly campaign_id: string | null;
      readonly fund_id: string | null;
    } | null,
  ): Promise<void> {
    if (!mayUse(await readSettings(tx), 'methods', body.methodKey, had?.method_key)) {
      throw field('methodKey', fundraisingMessages.method);
    }
    if (body.campaignId !== null && body.campaignId !== had?.campaign_id) {
      const campaign = await fundraisingDb(tx)
        .selectFrom('fundraising.campaign')
        .select('closed_at')
        .where('id', '=', body.campaignId)
        .executeTakeFirst();
      if (campaign?.closed_at !== null) throw field('campaignId', fundraisingMessages.campaign);
    }
    if (body.fundId !== null && body.fundId !== had?.fund_id) {
      if (!(await deps.funds(tx)).some(({ id, open }) => open && id === body.fundId)) {
        throw field('fundId', fundraisingMessages.fund);
      }
    }
  }

  async function sealed(tx: Tx, sourceId: string, key: PaymentSourceKey) {
    if (deps.sealKey === undefined) throw refuse('sourceNoKeys');
    const { id: tenantId } = await fundraisingDb(tx)
      .selectFrom('app.tenant')
      .select('id')
      .where('id', '=', (eb) => eb.fn<string>('app.current_tenant_id', []))
      .executeTakeFirstOrThrow();
    const { sealed: value, keyVersion } = deps.sealKey({ tenantId, sourceId }, key.secret);
    return { account_name: key.accountName, sealed_secret: value, key_version: keyVersion };
  }

  const columnsOf = (body: PaymentSourceChange) => ({
    name: body.name,
    method_key: body.methodKey,
    campaign_id: body.campaignId,
    fund_id: body.fundId,
    records_known: body.recordsKnown,
    receipts: body.receipts,
  });

  async function listPaymentSources({ tx }: Args<unknown>): Promise<PaymentSourceList> {
    return { sources: await readSources(tx), canKeepKeys: deps.sealKey !== undefined };
  }

  const getPaymentSource = ({ tx, input }: Args<SourceParams>): Promise<PaymentSource> =>
    readSource(tx, input.params.paymentSourceId);

  async function connectPaymentSource({
    tx,
    context,
    input: { body },
  }: Args<{ body: PaymentSourceInput }>): Promise<PaymentSource> {
    await checkSettings(tx, body, null);
    if (body.startOn > (await deps.today(tx))) {
      throw field('startOn', fundraisingMessages.sourceStartOn);
    }
    const back = paymentServiceKeys[body.kind].daysBack;
    if (back !== null && body.startOn < daysAfter(await deps.today(tx), -back)) {
      throw field('startOn', fundraisingMessages.sourceTooOld);
    }
    const practice = isPracticeKey(body.kind, body);
    checkDemo(body.kind, practice);
    if (practice && (body.recordsKnown || body.receipts)) throw refuse('sourcePractice');
    const id = deps.newId();
    const key = await sealed(tx, id, body);
    const columns = columnsOf(body);
    await refused(() =>
      fundraisingDb(tx)
        .insertInto(SOURCE)
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          id,
          kind: body.kind,
          ...columns,
          ...key,
          practice,
          start_on: body.startOn,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .execute(),
    );
    await context.audit.record({
      action: 'fundraising.payment_source.connected',
      entityId: id,
      changes: changesBetween(
        SOURCE,
        {},
        { kind: body.kind, ...columns, practice, start_on: body.startOn },
      ),
    });
    await deps.queueRead(tx, context, id);
    return readSource(tx, id);
  }

  async function locked(tx: Tx, id: string) {
    const row = await fundraisingDb(tx)
      .selectFrom(SOURCE)
      .select([
        'kind',
        'name',
        'method_key',
        'campaign_id',
        'fund_id',
        'records_known',
        'receipts',
        'practice',
        'status',
      ])
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.status === 'ended') throw refuse('sourceEnded');
    return row;
  }

  async function updatePaymentSource({
    tx,
    context,
    input: { params, body },
  }: Args<SourceParams & { body: PaymentSourceChange }>): Promise<PaymentSource> {
    const id = params.paymentSourceId;
    const before = await locked(tx, id);
    if (before.practice && (body.recordsKnown || body.receipts)) throw refuse('sourcePractice');
    await checkSettings(tx, body, before);
    const after = columnsOf(body);
    const changes = changesBetween(SOURCE, before, after);
    if (Object.keys(changes).length > 0) {
      await refused(() =>
        fundraisingDb(tx)
          .updateTable(SOURCE)
          .set({ ...onlyChanged(before, after), updated_by: context.membership.id })
          .where('id', '=', id)
          .execute(),
      );
      await context.audit.record({
        action: 'fundraising.payment_source.changed',
        entityId: id,
        changes,
      });
    }
    return readSource(tx, id);
  }

  async function setPaymentSourceKey({
    tx,
    context,
    input: { params, body },
  }: Args<SourceParams & { body: PaymentSourceKey }>): Promise<PaymentSource> {
    const id = params.paymentSourceId;
    const before = await locked(tx, id);
    const kind = before.kind as PaymentService;
    const [problem] = checkSourceKey(kind, body);
    if (problem !== undefined) throw field(problem.path, problem.message);
    const practice = isPracticeKey(kind, body);
    checkDemo(kind, practice);
    if (practice !== before.practice) throw refuse('sourceOtherPlace');
    await fundraisingDb(tx)
      .updateTable(SOURCE)
      .set({
        ...(await sealed(tx, id, body)),
        // It works again as soon as the service has been read with the new key.
        status: 'new',
        problem: null,
        updated_by: context.membership.id,
      })
      .where('id', '=', id)
      .execute();
    await context.audit.record({
      action: 'fundraising.payment_source.key_changed',
      entityId: id,
      changes: { [`${SOURCE}.sealed_secret`]: {} },
    });
    await deps.queueRead(tx, context, id);
    return readSource(tx, id);
  }

  async function endPaymentSource({
    tx,
    context,
    input: { params },
  }: Args<SourceParams>): Promise<PaymentSource> {
    const id = params.paymentSourceId;
    const before = await locked(tx, id);
    await fundraisingDb(tx)
      .updateTable(SOURCE)
      .set((eb) => ({
        status: 'ended',
        problem: null,
        sealed_secret: null,
        key_version: null,
        ended_at: eb.fn<Date>('now', []),
        ended_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .where('id', '=', id)
      .execute();
    await context.audit.record({
      action: 'fundraising.payment_source.ended',
      entityId: id,
      changes: { [`${SOURCE}.status`]: { before: before.status, after: 'ended' } },
    });
    return readSource(tx, id);
  }

  async function readPaymentSource({
    tx,
    context,
    input: { params },
  }: Args<SourceParams>): Promise<PaymentSource> {
    const id = params.paymentSourceId;
    const before = await locked(tx, id);
    if ((await readSource(tx, id)).madeUp) throw refuse('sourceExample');
    if (before.status === 'stopped') {
      // One that refused the key, or whose key cannot be opened, needs another first. What a key
      // may read can be changed in the service, so that is worth asking about again.
      const { problem } = await readSource(tx, id);
      if (problem === 'key_refused' || problem === 'no_secret') throw refuse('sourceStopped');
      await fundraisingDb(tx)
        .updateTable(SOURCE)
        // Whoever asks again has changed nothing about it: gifts it records are not theirs.
        .set({ status: 'new', problem: null })
        .where('id', '=', id)
        .execute();
      await context.audit.record({
        action: 'fundraising.payment_source.changed',
        entityId: id,
        changes: { [`${SOURCE}.status`]: { before: 'stopped', after: 'new' } },
      });
    }
    await deps.queueRead(tx, context, id);
    return readSource(tx, id);
  }

  return {
    listPaymentSources,
    getPaymentSource,
    readSource,
    connectPaymentSource,
    updatePaymentSource,
    setPaymentSourceKey,
    endPaymentSource,
    readPaymentSource,
  };
}
