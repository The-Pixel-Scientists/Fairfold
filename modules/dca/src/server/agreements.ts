// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Contracts with suppliers, and when each is paid. A payment is asked for
// through Payments, where the organisation uses it, and Payments answers
// for whether it was made: the payee's bank details, the run and its two
// approvers are all there (ADR 0052). A person asks for each one. Without
// Payments, someone records the day it was paid.

import { currencyOf } from '@pixel-scientists/domain/platform';

import {
  contractProblems,
  CONTRACTS_PAGE_SIZE,
  contractWarningLabels,
  contractWarnings,
  dcaMessages,
  dcaRefusals,
  noticeBy,
  unapprovedWarnings,
  type Contract,
  type ContractChange,
  type ContractInput,
  type ContractList,
  type ContractPaid,
  type ContractPaymentInput,
  type ContractRow,
  type ContractShow,
  type ContractWarning,
  type EndContract,
} from '../contracts/index.ts';
import {
  changesBetween,
  dcaDb,
  fieldProblem,
  iso,
  matches,
  onlyChanged,
  pageOf,
  refusing,
  type Args,
  type DcaContext,
  type DcaDependencies,
  type Tx,
} from './context.ts';
import { readDocuments } from './documents.ts';
import { mayUse, readSettings, wordOf } from './settings.ts';
import {
  contractFlows,
  readContracts,
  readWork,
  ruleInTotal,
  ruleOf,
  type ContractFacts,
} from './work.ts';

export interface ContractParams {
  readonly params: { readonly supplierContractId: string };
}

type PaymentParams = {
  readonly params: { readonly supplierContractId: string; readonly contractPaymentId: string };
};

export interface ContractListQuery {
  readonly q: string;
  readonly show: ContractShow;
  readonly project?: string | undefined;
  readonly page: number;
}

interface ProjectName {
  readonly id: string;
  readonly reference: string;
  readonly name: string;
  readonly closed: boolean;
}

/** In words, so an audit event names the field and never its value. */
const UNKEPT = ['reason', 'end_note'];

/** Whether a payment is still to be made. One only planned stops being owed when its contract ends. */
const owed = (
  contract: Pick<ContractFacts, 'endedOn'>,
  payment: ContractFacts['payments'][number],
): boolean =>
  payment.state !== 'paid' && (contract.endedOn === null || payment.state !== 'planned');

/** Whether a payment still to be made is past the day it was due. */
export const paymentLate = (contract: ContractFacts, today: string): boolean =>
  contract.payments.some((payment) => owed(contract, payment) && payment.dueOn < today);

/** Whether it has had less approval than the buying rules asked for when it was last saved. */
export const unapproved = (contract: ContractFacts): boolean =>
  contract.warnings.some((code) => unapprovedWarnings.includes(code));

export function agreementHandlers(deps: DcaDependencies) {
  const field = fieldProblem(deps);
  const refused = refusing(deps, dcaRefusals);

  const toRow = (
    contract: ContractFacts,
    project: ProjectName,
    supplier: string,
    category: ContractRow['category'],
    today: string,
  ): ContractRow => {
    const next = contract.payments.find((payment) => owed(contract, payment));
    return {
      id: contract.id,
      reference: contract.reference,
      title: contract.title,
      supplier: { id: contract.supplierId, name: supplier },
      project,
      category,
      currency: currencyOf(contract.currency),
      valueMinor: contract.valueMinor,
      paidMinor: contract.payments
        .filter((payment) => payment.state === 'paid')
        .reduce((sum, payment) => sum + payment.amountMinor, 0),
      startsOn: contract.startsOn,
      endsOn: contract.endsOn,
      noticeBy: noticeBy(contract),
      renews: contract.renews,
      state: contract.state,
      nextPayment:
        next === undefined
          ? null
          : { dueOn: next.dueOn, amountMinor: next.amountMinor, late: next.dueOn < today },
    };
  };

  async function projectNames(tx: Tx): Promise<ReadonlyMap<string, ProjectName>> {
    const rows = await dcaDb(tx)
      .selectFrom('dca.project')
      .select(['id', 'reference', 'name', 'closed_at'])
      .execute();
    return new Map(
      rows.map(({ closed_at: closedAt, ...row }) => [
        row.id,
        { ...row, closed: closedAt !== null },
      ]),
    );
  }

  async function readContract(tx: Tx, contractId: string): Promise<Contract> {
    const settings = await readSettings(tx);
    const today = await deps.today(tx);
    const [facts] = await readContracts(deps, tx, settings, today, { contractId });
    if (facts === undefined) throw deps.notFound();
    const db = dcaDb(tx);
    const row = await db
      .selectFrom('dca.contract as c')
      .innerJoin('dca.project as j', 'j.id', 'c.project_id')
      .leftJoin('dca.purchase as p', 'p.id', 'c.purchase_id')
      .select((eb) => [
        eb.cast<string | null>('c.signed_on', 'text').as('signed_on'),
        'c.reason',
        'c.end_note',
        'c.created_at',
        'c.updated_at',
        'j.reference as project_reference',
        'j.name as project_name',
        'j.closed_at',
        'p.title as purchase_title',
      ])
      .where('c.id', '=', contractId)
      .executeTakeFirstOrThrow();
    const names = await deps.partyNames(tx, [facts.supplierId]);
    return {
      ...toRow(
        facts,
        {
          id: facts.projectId,
          reference: row.project_reference,
          name: row.project_name,
          closed: row.closed_at !== null,
        },
        names.get(facts.supplierId) ?? '',
        wordOf(settings, 'costCategories', facts.categoryKey),
        today,
      ),
      purchase:
        facts.purchaseId === null
          ? null
          : { id: facts.purchaseId, title: row.purchase_title ?? '' },
      signedOn: row.signed_on,
      noticeDays: facts.noticeDays,
      warnings: facts.warnings.filter((code): code is ContractWarning =>
        (contractWarnings as readonly string[]).includes(code),
      ),
      reason: row.reason,
      endedOn: facts.endedOn,
      endNote: row.end_note,
      payments: facts.payments.map((payment) => ({
        id: payment.id,
        description: payment.description,
        dueOn: payment.dueOn,
        amountMinor: payment.amountMinor,
        state: payment.state,
        paidOn: payment.paidOn,
        reference: payment.reference,
        late: owed(facts, payment) && payment.dueOn < today,
        cameBackOn: payment.cameBackOn,
        byHand: payment.byHand,
        updatedAt: payment.updatedAt,
      })),
      unplannedMinor: facts.unplannedMinor,
      viaPayments: await deps.payments.on(tx),
      documents: await readDocuments(deps, tx, { contractId }),
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
  }

  const getContract = ({ tx, input }: Args<ContractParams>) =>
    readContract(tx, input.params.supplierContractId);

  async function listContracts({
    tx,
    input,
  }: Args<{ query: ContractListQuery }>): Promise<ContractList> {
    const { q, show, project, page } = input.query;
    const settings = await readSettings(tx);
    const today = await deps.today(tx);
    const facts = (await readContracts(deps, tx, settings, today, { projectId: project })).filter(
      (contract) => {
        if (show === 'all') return true;
        if (show === 'live') return contract.endedOn === null;
        if (show === 'late') return contract.endedOn === null && paymentLate(contract, today);
        if (show === 'unapproved') return contract.endedOn === null && unapproved(contract);
        if (show === 'warned') return contract.warnings.length > 0;
        return contract.state === show;
      },
    );
    const projects = await projectNames(tx);
    const names = await deps.partyNames(
      tx,
      facts.map((contract) => contract.supplierId),
    );
    const found = facts
      .flatMap((contract) => {
        const own = projects.get(contract.projectId);
        return own === undefined
          ? []
          : [
              toRow(
                contract,
                own,
                names.get(contract.supplierId) ?? '',
                wordOf(settings, 'costCategories', contract.categoryKey),
                today,
              ),
            ];
      })
      .filter((row) => matches(q, row.title, row.reference, row.supplier.name, row.project.name))
      .toSorted(
        (a, b) =>
          (a.endsOn ?? '9999').localeCompare(b.endsOn ?? '9999') || a.title.localeCompare(b.title),
      );
    const shown = pageOf(found, page, CONTRACTS_PAGE_SIZE);
    return {
      contracts: shown.rows,
      total: found.length,
      page: shown.page,
      pageSize: CONTRACTS_PAGE_SIZE,
    };
  }

  /** What the checks find in a contract as it would be saved. */
  async function problems(
    tx: Tx,
    projectId: string,
    purchaseId: string | null,
    body: ContractChange,
    contractId: string | null,
  ): Promise<ContractWarning[]> {
    const db = dcaDb(tx);
    const work = await readWork(deps, tx, projectId);
    const project = work.projects.get(projectId);
    if (project === undefined) throw deps.notFound();
    const approval =
      purchaseId === null
        ? undefined
        : await db
            .selectFrom('dca.purchase_approval as a')
            .innerJoin('dca.quote as q', 'q.id', 'a.quote_id')
            .select(['a.amount_minor', 'q.supplier_party_id'])
            .where('a.purchase_id', '=', purchaseId)
            .where('a.status', '=', 'applied')
            .executeTakeFirst();
    const rule = await ruleOf(deps, tx, work.settings, body.valueMinor, project.currency);
    const before = project.contracts.find((contract) => contract.id === contractId);
    const already =
      before === undefined
        ? 0
        : contractFlows(before).reduce((sum, flow) => sum + flow.amountMinor, 0);
    const { leftMinor } = project.figures;
    return contractProblems({
      valueMinor: body.valueMinor,
      supplierId: body.supplierId,
      needsApproval: rule.approval,
      needsApprovalInTotal: (
        await ruleInTotal(deps, tx, work, {
          supplierId: body.supplierId,
          amountMinor: body.valueMinor,
          currency: project.currency,
          contractId,
        })
      ).approval,
      approved:
        approval === undefined
          ? null
          : {
              supplierId: approval.supplier_party_id,
              amountMinor: Number(approval.amount_minor),
            },
      leftAfterMinor: leftMinor === null ? null : leftMinor + already - body.valueMinor,
    });
  }

  const written = (body: ContractChange) => ({
    supplier_party_id: body.supplierId,
    reference: body.reference,
    title: body.title,
    category_key: body.categoryKey,
    value_minor: body.valueMinor,
    signed_on: body.signedOn,
    starts_on: body.startsOn,
    ends_on: body.endsOn,
    notice_days: body.noticeDays,
    renews: body.renews,
  });

  async function checkFields(tx: Tx, body: ContractChange, had: string | null) {
    if (!mayUse(await readSettings(tx), 'costCategories', body.categoryKey, had)) {
      throw field('categoryKey', dcaMessages.category);
    }
    if (!(await deps.partyNames(tx, [body.supplierId])).has(body.supplierId)) {
      throw field('supplierId', dcaMessages.supplier);
    }
  }

  function mustSayWhy(warnings: readonly ContractWarning[], reason: string) {
    if (warnings.length > 0 && reason === '') {
      throw deps.refuse(400, dcaRefusals.warned, [
        ...warnings.map((code) => ({ field: 'body', message: contractWarningLabels[code] })),
        { field: 'body.reason', message: dcaMessages.warnReason },
      ]);
    }
  }

  async function createContract({
    tx,
    context,
    input,
  }: Args<{ body: ContractInput }>): Promise<Contract> {
    const { projectId, purchaseId, ...body } = input.body;
    const db = dcaDb(tx);
    // Two contracts recorded at once wait for each other, so each is checked against the other.
    const project = await db
      .selectFrom('dca.project')
      .select(['currency', 'closed_at'])
      .where('id', '=', projectId)
      .forUpdate()
      .executeTakeFirst();
    if (project === undefined) throw field('projectId', dcaMessages.project);
    if (project.closed_at !== null) throw deps.refuse(409, dcaRefusals.projectClosed);
    if (purchaseId !== null) {
      const purchase = await db
        .selectFrom('dca.purchase')
        .select('cancelled_at')
        .where('id', '=', purchaseId)
        .where('project_id', '=', projectId)
        // Whoever is cancelling it at the same moment goes first, or waits.
        .forUpdate()
        .executeTakeFirst();
      if (purchase === undefined) throw deps.notFound();
      if (purchase.cancelled_at !== null) throw deps.refuse(409, dcaRefusals.purchaseCancelled);
    }
    await checkFields(tx, body, null);
    const warnings = await problems(tx, projectId, purchaseId, body, null);
    mustSayWhy(warnings, body.reason);
    const values = {
      ...written(body),
      warnings,
      reason: warnings.length > 0 ? body.reason : '',
    };
    const { id } = await refused(() =>
      db
        .insertInto('dca.contract')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          project_id: projectId,
          purchase_id: purchaseId,
          currency: project.currency,
          ...values,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    const { supplier_party_id: supplierId, ...recorded } = values;
    await context.audit.record({
      action: 'dca.contract.created',
      entityId: id,
      subjectPartyId: supplierId,
      changes: {
        'dca.contract.project_id': { after: projectId },
        ...changesBetween('dca.contract', {}, recorded, UNKEPT),
      },
    });
    return readContract(tx, id);
  }

  /** The contract's row, locked, and not yet ended. */
  async function running(tx: Tx, contractId: string) {
    const row = await dcaDb(tx)
      .selectFrom('dca.contract')
      .select((eb) => [
        'id',
        'project_id',
        'purchase_id',
        'supplier_party_id',
        'reference',
        'title',
        'category_key',
        'value_minor',
        'currency',
        eb.cast<string | null>('signed_on', 'text').as('signed_on'),
        eb.cast<string>('starts_on', 'text').as('starts_on'),
        eb.cast<string | null>('ends_on', 'text').as('ends_on'),
        'notice_days',
        'renews',
        'warnings',
        'reason',
        'ended_on',
      ])
      .where('id', '=', contractId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return { ...row, value_minor: Number(row.value_minor) };
  }

  async function live(tx: Tx, contractId: string) {
    const row = await running(tx, contractId);
    if (row.ended_on !== null) throw deps.refuse(409, dcaRefusals.contractEnded);
    return row;
  }

  async function updateContract({
    tx,
    context,
    input,
  }: Args<ContractParams & { body: ContractChange }>): Promise<Contract> {
    const { supplierContractId: contractId } = input.params;
    const { body } = input;
    const before = await live(tx, contractId);
    await checkFields(tx, body, before.category_key);
    const warnings = await problems(tx, before.project_id, before.purchase_id, body, contractId);
    mustSayWhy(warnings, body.reason);
    const values = {
      ...written(body),
      warnings,
      reason: warnings.length > 0 ? body.reason : '',
    };
    if (values.supplier_party_id !== before.supplier_party_id) {
      // Payments already asked for name the old supplier.
      const asked = await dcaDb(tx)
        .selectFrom('dca.contract_payment')
        .select('id')
        .where('contract_id', '=', contractId)
        .where('status', '<>', 'planned')
        .executeTakeFirst();
      if (asked !== undefined) throw deps.refuse(409, dcaRefusals.supplierPaid);
    }
    const changes = changesBetween('dca.contract', before, values, [
      ...UNKEPT,
      'supplier_party_id',
    ]);
    if (Object.keys(changes).length > 0) {
      const { supplier_party_id: supplierId } = before;
      const names = await deps.partyNames(tx, [supplierId]);
      await refused(() =>
        dcaDb(tx)
          .updateTable('dca.contract')
          .set({ ...onlyChanged(before, values), updated_by: context.membership.id })
          .where('id', '=', contractId)
          .execute(),
      );
      if (values.supplier_party_id !== supplierId) {
        // An event of the old supplier's own: they may be a person, and an erasure reaches it there.
        await context.audit.record({
          action: 'dca.contract.changed',
          entityId: contractId,
          subjectPartyId: supplierId,
          changes: {},
          earlier: { 'dca.contract.supplier_party_id': names.get(supplierId) ?? null },
        });
      }
      await context.audit.record({
        action: 'dca.contract.changed',
        entityId: contractId,
        subjectPartyId: values.supplier_party_id,
        changes,
      });
    }
    return readContract(tx, contractId);
  }

  async function endContract({
    tx,
    context,
    input,
  }: Args<ContractParams & { body: EndContract }>): Promise<Contract> {
    const { supplierContractId: contractId } = input.params;
    const { endedOn, note } = input.body;
    const before = await live(tx, contractId);
    const today = await deps.today(tx);
    // One that has not started yet can be called off today.
    const earliest = before.starts_on < today ? before.starts_on : today;
    if (endedOn < earliest || endedOn > today) throw field('endedOn', dcaMessages.endedOn);
    await dcaDb(tx)
      .updateTable('dca.contract')
      .set({ ended_on: endedOn, end_note: note, updated_by: context.membership.id })
      .where('id', '=', contractId)
      .execute();
    await context.audit.record({
      action: 'dca.contract.ended',
      entityId: contractId,
      subjectPartyId: before.supplier_party_id,
      changes: { 'dca.contract.ended_on': { after: endedOn } },
    });
    return readContract(tx, contractId);
  }

  async function addContractPayment({
    tx,
    context,
    input,
  }: Args<ContractParams & { body: ContractPaymentInput }>): Promise<Contract> {
    const { supplierContractId: contractId } = input.params;
    const { description, dueOn, amountMinor } = input.body;
    const contract = await live(tx, contractId);
    const { id } = await refused(() =>
      dcaDb(tx)
        .insertInto('dca.contract_payment')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          contract_id: contractId,
          description,
          due_on: dueOn,
          amount_minor: amountMinor,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'dca.contract.payment_planned',
      entityId: contractId,
      subjectPartyId: contract.supplier_party_id,
      changes: {
        'dca.contract_payment.id': { after: id },
        'dca.contract_payment.due_on': { after: dueOn },
        'dca.contract_payment.amount_minor': { after: amountMinor },
      },
    });
    return readContract(tx, contractId);
  }

  /**
   * One payment of a locked contract, still planned: one Payments no longer
   * has, because someone cancelled it there, is made planned again first.
   */
  async function planned(tx: Tx, context: DcaContext, params: PaymentParams['params']) {
    const { supplierContractId: contractId, contractPaymentId: paymentId } = params;
    const contract = await running(tx, contractId);
    const db = dcaDb(tx);
    const row = await db
      .selectFrom('dca.contract_payment')
      .select((eb) => [
        'id',
        'status',
        'description',
        eb.cast<string>('due_on', 'text').as('due_on'),
        'amount_minor',
      ])
      .where('id', '=', paymentId)
      .where('contract_id', '=', contractId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.status === 'asked' && !(await deps.payments.states(tx, [paymentId])).has(paymentId)) {
      await setStatus(tx, context, paymentId, 'planned');
    } else if (row.status !== 'planned') {
      throw deps.refuse(409, dcaRefusals.paymentNotPlanned);
    }
    return { contract, payment: { ...row, amount_minor: Number(row.amount_minor) } };
  }

  const setStatus = (tx: Tx, context: DcaContext, id: string, status: 'planned' | 'asked') =>
    dcaDb(tx)
      .updateTable('dca.contract_payment')
      .set({ status, paid_on: null, reference: null, updated_by: context.membership.id })
      .where('id', '=', id)
      .execute();

  async function updateContractPayment({
    tx,
    context,
    input,
  }: Args<PaymentParams & { body: ContractPaymentInput }>): Promise<Contract> {
    const { supplierContractId: contractId, contractPaymentId: paymentId } = input.params;
    const { contract, payment } = await planned(tx, context, input.params);
    const values = {
      description: input.body.description,
      due_on: input.body.dueOn,
      amount_minor: input.body.amountMinor,
    };
    const changes = changesBetween('dca.contract_payment', payment, values);
    if (Object.keys(changes).length > 0) {
      await refused(() =>
        dcaDb(tx)
          .updateTable('dca.contract_payment')
          .set({ ...values, updated_by: context.membership.id })
          .where('id', '=', paymentId)
          .execute(),
      );
      await context.audit.record({
        action: 'dca.contract.payment_changed',
        entityId: contractId,
        subjectPartyId: contract.supplier_party_id,
        changes: { 'dca.contract_payment.id': { after: paymentId }, ...changes },
      });
    }
    return readContract(tx, contractId);
  }

  async function removeContractPayment({
    tx,
    context,
    input,
  }: Args<PaymentParams>): Promise<Contract> {
    const { supplierContractId: contractId, contractPaymentId: paymentId } = input.params;
    const { contract, payment } = await planned(tx, context, input.params);
    await refused(() =>
      dcaDb(tx).deleteFrom('dca.contract_payment').where('id', '=', paymentId).execute(),
    );
    await context.audit.record({
      action: 'dca.contract.payment_removed',
      entityId: contractId,
      subjectPartyId: contract.supplier_party_id,
      changes: {
        'dca.contract_payment.id': { before: paymentId },
        'dca.contract_payment.amount_minor': { before: payment.amount_minor },
      },
    });
    return readContract(tx, contractId);
  }

  async function askContractPayment({
    tx,
    context,
    input,
  }: Args<PaymentParams>): Promise<Contract> {
    const { supplierContractId: contractId, contractPaymentId: paymentId } = input.params;
    if (!(await deps.payments.on(tx))) throw deps.refuse(409, dcaRefusals.paymentsOff);
    const { contract, payment } = await planned(tx, context, input.params);
    const answer = await deps.payments.request(tx, context, {
      paymentId,
      payeePartyId: contract.supplier_party_id,
      amountMinor: payment.amount_minor,
      currency: currencyOf(contract.currency),
      dueOn: payment.due_on,
    });
    if (answer === 'noRate') throw deps.refuse(409, dcaRefusals.noRate);
    await setStatus(tx, context, paymentId, 'asked');
    await context.audit.record({
      action: 'dca.contract.payment_asked',
      entityId: contractId,
      subjectPartyId: contract.supplier_party_id,
      changes: {
        'dca.contract_payment.id': { after: paymentId },
        'dca.contract_payment.status': { before: 'planned', after: 'asked' },
      },
    });
    return readContract(tx, contractId);
  }

  async function recallContractPayment({
    tx,
    context,
    input,
  }: Args<PaymentParams>): Promise<Contract> {
    const { supplierContractId: contractId, contractPaymentId: paymentId } = input.params;
    const contract = await running(tx, contractId);
    const row = await dcaDb(tx)
      .selectFrom('dca.contract_payment')
      .select((eb) => [
        'status',
        eb.cast<string | null>('paid_on', 'text').as('paid_on'),
        'reference',
      ])
      .where('id', '=', paymentId)
      .where('contract_id', '=', contractId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.status !== 'planned') {
      // One recorded as paid here was never with Payments, so there is nothing to take back there.
      if (row.status === 'asked') {
        const answer = await deps.payments.cancel(tx, context, paymentId);
        if (answer === 'in_run') throw deps.refuse(409, dcaRefusals.paymentInRun);
        if (answer === 'paid') throw deps.refuse(409, dcaRefusals.paymentPaid);
      }
      await setStatus(tx, context, paymentId, 'planned');
      await context.audit.record({
        action: 'dca.contract.payment_recalled',
        entityId: contractId,
        subjectPartyId: contract.supplier_party_id,
        changes: {
          'dca.contract_payment.id': { after: paymentId },
          'dca.contract_payment.status': { before: row.status, after: 'planned' },
          ...changesBetween('dca.contract_payment', row, { paid_on: null, reference: null }),
        },
      });
    }
    return readContract(tx, contractId);
  }

  async function recordContractPayment({
    tx,
    context,
    input,
  }: Args<PaymentParams & { body: ContractPaid }>): Promise<Contract> {
    const { supplierContractId: contractId, contractPaymentId: paymentId } = input.params;
    const { paidOn, reference } = input.body;
    const { contract } = await planned(tx, context, input.params);
    if (paidOn > (await deps.today(tx))) throw field('paidOn', dcaMessages.paidOn);
    await refused(() =>
      dcaDb(tx)
        .updateTable('dca.contract_payment')
        .set({ status: 'paid', paid_on: paidOn, reference, updated_by: context.membership.id })
        .where('id', '=', paymentId)
        .execute(),
    );
    await context.audit.record({
      action: 'dca.contract.payment_recorded',
      entityId: contractId,
      subjectPartyId: contract.supplier_party_id,
      changes: {
        'dca.contract_payment.id': { after: paymentId },
        'dca.contract_payment.status': { before: 'planned', after: 'paid' },
        'dca.contract_payment.paid_on': { after: paidOn },
      },
    });
    return readContract(tx, contractId);
  }

  return {
    listContracts,
    createContract,
    getContract,
    updateContract,
    endContract,
    addContractPayment,
    updateContractPayment,
    removeContractPayment,
    askContractPayment,
    recallContractPayment,
    recordContractPayment,
  };
}
