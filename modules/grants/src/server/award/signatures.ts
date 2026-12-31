// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who has signed an agreement, who may, and how many a new one asks for
// (ADR 0121, migration 0540). The database hashes what each person signed and
// refuses to accept an agreement without the signatures it needs; this only
// reads the same hash, to say which signatures still count.

import { organisationNames, peopleByIds, personAccounts } from '@pixel-scientists/party/server';

import type {
  AgreementSignature,
  AgreementState,
  EarlierOffer,
  SignedCondition,
  SigningSetting,
  SigningSettingInput,
} from '../../contracts/index.ts';
import type { Args } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { agreementState, awardDb } from './tables.ts';

/** How many people sign an agreement until the organisation says otherwise. */
const SHIPPED_SIGNATURES = 1;

export async function readSigningSetting(tx: Tx): Promise<SigningSetting> {
  const row = await awardDb(tx)
    .selectFrom('grants.agreement_setting')
    .select(['signatures_needed', 'updated_at'])
    .executeTakeFirst();
  return row === undefined
    ? { signaturesNeeded: SHIPPED_SIGNATURES, updatedAt: null }
    : { signaturesNeeded: row.signatures_needed, updatedAt: row.updated_at.toISOString() };
}

/** What the agreement says now, as the database hashes it. */
export async function agreementReads(tx: Tx, agreementId: string): Promise<string> {
  const { reads } = await tx
    .selectNoFrom((eb) =>
      eb.fn<Buffer>('grants.agreement_digest', [eb.val(agreementId)]).as('reads'),
    )
    .executeTakeFirstOrThrow();
  return reads.toString('hex');
}

/** An award's conditions in the order staff gave them, with the payment and report of each. */
export async function awardConditions(tx: Tx, applicationId: string) {
  const rows = await awardDb(tx)
    .selectFrom('grants.award_condition as c')
    .leftJoin('grants.payment as p', 'p.id', 'c.payment_id')
    .leftJoin('grants.progress_report as r', 'r.id', 'c.report_id')
    .select((eb) => [
      'c.id',
      'c.title',
      'c.payment_id',
      'c.report_id',
      'c.state',
      'c.decided_at',
      'p.position',
      eb.cast<string | null>('p.due_on', 'text').as('due_on'),
      'p.amount_minor',
      'r.title as report',
      eb.cast<string | null>('r.due_on', 'text').as('reportDueOn'),
    ])
    .where('c.application_id', '=', applicationId)
    .orderBy('c.position')
    .execute();
  return rows.map(({ position, due_on: dueOn, amount_minor: amountMinor, ...row }) => ({
    ...row,
    payment:
      position === null || dueOn === null
        ? null
        : { number: position, dueOn, amountMinor: Number(amountMinor) },
  }));
}

/** What an accepted agreement keeps of its conditions. */
export interface Agreed {
  readonly conditions:
    | readonly (Omit<SignedCondition, 'reportDueOn'> & { readonly reportDueOn?: string | null })[]
    | null;
  /** The payment and report behind each, from migration 0567 on. */
  readonly held?: readonly {
    readonly title: string;
    readonly paymentId: string | null;
    readonly reportId: string | null;
  }[];
}

/**
 * The conditions it was accepted with, where they are not the ones the award
 * has now. Null while they are, and for one accepted before this was kept. A
 * payment and a report are known by their ids, since a variation may agree
 * another day, amount or place in the schedule for a payment, and a report's
 * day may move. One accepted before the ids were kept goes by the number.
 */
export function conditionsSigned(
  agreed: Agreed | null,
  now: Awaited<ReturnType<typeof awardConditions>>,
): SignedCondition[] | null {
  // A build of 0540 before v1.2 kept only the titles, which say too little to compare.
  if (agreed === null || agreed.conditions?.some((one) => typeof one !== 'object')) return null;
  const signed = (agreed.conditions ?? []).map((condition) => ({
    reportDueOn: null,
    ...condition,
  }));
  const same = (one: readonly unknown[][], other: readonly unknown[][]) => {
    const inOrder = (rows: readonly unknown[][]) =>
      JSON.stringify(rows.map((row) => JSON.stringify(row)).sort());
    return inOrder(one) === inOrder(other);
  };
  const byPlace = ({
    title,
    payment,
    report,
  }: Pick<SignedCondition, 'title' | 'payment' | 'report'>) => [
    title,
    payment?.number ?? null,
    report,
  ];
  const isSame =
    agreed.held === undefined
      ? same(signed.map(byPlace), now.map(byPlace))
      : same(
          agreed.held.map(({ title, paymentId, reportId }) => [title, paymentId, reportId]),
          now.map((row) => [row.title, row.payment_id, row.report_id]),
        );
  return isSame ? null : signed;
}

/** One person's latest signature on the offer that stands. */
interface Signature extends AgreementSignature {
  readonly personId: string;
}

/** What to call each person: their name, else their address; null once their record is erased. */
async function calledBy(tx: Tx, personIds: readonly string[]) {
  const accounts = await personAccounts(tx, personIds);
  const people = await peopleByIds(tx, personIds);
  // Erasure leaves an address nobody has in place of theirs, which is not shown.
  const addressOf = (personId: string) =>
    people.get(personId)?.current === true ? (accounts.get(personId)?.email ?? null) : null;
  return (personId: string, name = people.get(personId)?.name ?? '') =>
    name === '' ? addressOf(personId) : name;
}

/**
 * Who has signed the offer that stands, the first first, each person once
 * with their latest signature. Before it is accepted a signature counts while
 * the agreement still says what they signed. Once accepted, only the ones
 * that accepted it are listed, and they count whatever is agreed later.
 */
export async function signaturesOf(
  tx: Tx,
  agreement: { readonly id: string; readonly state: AgreementState; readonly offer: number },
): Promise<Signature[]> {
  if (agreement.state === 'draft') return [];
  const rows = await awardDb(tx)
    .selectFrom('grants.agreement_signature')
    .select(['id', 'person_id', 'signer_name', 'role', 'agreed_sha256', 'signed_at'])
    .where('agreement_id', '=', agreement.id)
    .where('offer', '=', agreement.offer)
    .orderBy('signed_at')
    .orderBy('id')
    .execute();
  const last = rows.at(-1);
  if (last === undefined) return [];
  const agreed =
    agreement.state === 'accepted'
      ? last.agreed_sha256.toString('hex')
      : await agreementReads(tx, agreement.id);
  const latest = new Map(rows.map((row) => [row.person_id, row]));
  // Something may change and change back, so a person's earlier signature can be the one that counts.
  for (const row of rows) {
    if (row.agreed_sha256.toString('hex') === agreed) latest.set(row.person_id, row);
  }
  const called = await calledBy(tx, [...latest.keys()]);
  return rows
    .filter((row) => latest.get(row.person_id) === row)
    .filter((row) => agreement.state !== 'accepted' || row.agreed_sha256.toString('hex') === agreed)
    .map((row) => ({
      id: row.id,
      personId: row.person_id,
      name: called(row.person_id, row.signer_name),
      role: row.role,
      signedAt: row.signed_at.toISOString(),
      counts: row.agreed_sha256.toString('hex') === agreed,
      fingerprint: row.agreed_sha256.toString('hex'),
    }));
}

/**
 * Every other signature the agreement was ever given, the first first: each
 * was ended by a change to it, or by taking back the offer it was given to.
 */
export async function earlierSignatures(
  tx: Tx,
  agreementId: string,
  standing: readonly Signature[],
): Promise<AgreementSignature[]> {
  const shown = new Set(standing.map(({ id }) => id));
  const rows = (
    await awardDb(tx)
      .selectFrom('grants.agreement_signature')
      .select(['id', 'person_id', 'signer_name', 'role', 'agreed_sha256', 'signed_at'])
      .where('agreement_id', '=', agreementId)
      .orderBy('signed_at')
      .orderBy('id')
      .execute()
  ).filter(({ id }) => !shown.has(id));
  if (rows.length === 0) return [];
  const called = await calledBy(
    tx,
    rows.map((row) => row.person_id),
  );
  return rows.map((row) => ({
    id: row.id,
    name: called(row.person_id, row.signer_name),
    role: row.role,
    signedAt: row.signed_at.toISOString(),
    counts: false,
    fingerprint: row.agreed_sha256.toString('hex'),
  }));
}

/**
 * What each offer but the one that stands said, the latest first, with who
 * signed it (#1075). All of them, while the agreement is a draft again.
 */
export async function earlierOffers(
  tx: Tx,
  agreement: { readonly id: string; readonly state: AgreementState; readonly offer: number },
): Promise<EarlierOffer[]> {
  const db = awardDb(tx);
  let taken = db
    .selectFrom('grants.agreement_offer')
    .select(['offer', 'terms', 'signatures_needed', 'offered_at'])
    .where('agreement_id', '=', agreement.id);
  if (agreement.state !== 'draft') taken = taken.where('offer', '<', agreement.offer);
  const offers = await taken.orderBy('offer', 'desc').execute();
  if (offers.length === 0) return [];
  const signed = await db
    .selectFrom('grants.agreement_signature')
    .select(['id', 'offer', 'person_id', 'signer_name', 'role', 'agreed_sha256', 'signed_at'])
    .where('agreement_id', '=', agreement.id)
    .where(
      'offer',
      'in',
      offers.map(({ offer }) => offer),
    )
    .orderBy('signed_at')
    .orderBy('id')
    .execute();
  const called = await calledBy(tx, [...new Set(signed.map((row) => row.person_id))]);
  return offers.map((row) => ({
    offer: row.offer,
    terms: row.terms,
    signaturesNeeded: row.signatures_needed,
    offeredAt: row.offered_at.toISOString(),
    signatures: signed
      .filter(({ offer }) => offer === row.offer)
      .map((one) => ({
        id: one.id,
        name: called(one.person_id, one.signer_name),
        role: one.role,
        signedAt: one.signed_at.toISOString(),
        counts: false,
        fingerprint: one.agreed_sha256.toString('hex'),
      })),
  }));
}

/** The signatures as the console and portal show them. */
export const shownSignatures = (signatures: readonly Signature[]): AgreementSignature[] =>
  signatures.map(({ id, name, role, signedAt, counts, fingerprint }) => ({
    id,
    name,
    role,
    signedAt,
    counts,
    fingerprint,
  }));

/** Whether the person has a name on their record, which an agreement with several signers shows. */
export const isNamed = async (tx: Tx, personId: string): Promise<boolean> =>
  typeof (await peopleByIds(tx, [personId])).get(personId)?.name === 'string';

/** The people who may sign for the grantee now: the applicant, and colleagues they let submit. */
export async function whoMaySign(
  tx: Tx,
  applicationId: string,
): Promise<{ readonly applicant: string; readonly all: ReadonlySet<string> }> {
  const db = awardDb(tx);
  const { applicant_person_id: applicant } = await db
    .selectFrom('grants.application')
    .select('applicant_person_id')
    .where('id', '=', applicationId)
    .executeTakeFirstOrThrow();
  const colleagues = await db
    .selectFrom('grants.application_colleague')
    .select('person_id')
    .where('application_id', '=', applicationId)
    .where('may_submit', '=', true)
    .where('ending', 'is', null)
    .where('person_id', 'is not', null)
    .execute();
  return {
    applicant,
    all: new Set([applicant, ...colleagues.flatMap((row) => row.person_id ?? [])]),
  };
}

/**
 * The people who may sign as staff see them: each one's name, whether they
 * have signed, and any other organisation they apply for here, since somebody
 * who speaks for two may not be the second pair of eyes a funder asked for.
 */
export async function signersFor(
  tx: Tx,
  applicationId: string,
  signatures: readonly Signature[],
): Promise<{
  who: { name: string | null; signed: boolean; elsewhere: string[] }[];
  invited: string[];
}> {
  const db = awardDb(tx);
  const ids = [...(await whoMaySign(tx, applicationId)).all];
  const { organisation_id: own } = await db
    .selectFrom('grants.application')
    .select('organisation_id')
    .where('id', '=', applicationId)
    .executeTakeFirstOrThrow();
  const others = await db
    .selectFrom('grants.application')
    .select(['applicant_person_id', 'organisation_id'])
    .distinct()
    .where('applicant_person_id', 'in', ids)
    .where('organisation_id', 'is not', null)
    .where('organisation_id', 'is distinct from', own)
    .execute();
  const names = await organisationNames(
    tx,
    [own, ...others.map((row) => row.organisation_id)].flatMap((id) => id ?? []),
  );
  // Two records of one organisation, not merged yet, are one to whoever reads this.
  const named = (id: string | null) => names.get(id ?? '') ?? '';
  const called = await calledBy(tx, ids);
  const invited = await db
    .selectFrom('grants.application_colleague')
    .select('email')
    .where('application_id', '=', applicationId)
    .where('may_submit', '=', true)
    .where('ending', 'is', null)
    .where('person_id', 'is', null)
    .orderBy('email')
    .execute();
  return {
    who: ids.map((id) => ({
      name: called(id),
      signed: signatures.some(({ personId, counts }) => personId === id && counts),
      elsewhere: [
        ...new Set(
          others
            .filter((row) => row.applicant_person_id === id)
            .map((row) => named(row.organisation_id))
            .filter((name) => name !== '' && name !== named(own)),
        ),
      ].sort((a, b) => a.localeCompare(b)),
    })),
    invited: invited.flatMap(({ email }) => email ?? []),
  };
}

/** Whether the application is one person's own, with nobody else to sign for them. */
export async function isIndividual(tx: Tx, applicationId: string): Promise<boolean> {
  const row = await awardDb(tx)
    .selectFrom('grants.application')
    .select('organisation_id')
    .where('id', '=', applicationId)
    .executeTakeFirstOrThrow();
  return row.organisation_id === null;
}

/**
 * How many people would usually sign, where that is more than one and the
 * award has no agreement; null otherwise. Older and imported grants have
 * none either, so it asks for a member's word and holds nothing.
 */
export async function unsignedBy(tx: Tx, applicationId: string): Promise<number | null> {
  const { signaturesNeeded } = await readSigningSetting(tx);
  if (signaturesNeeded < 2 || (await agreementState(tx, applicationId)) !== null) return null;
  return (await isIndividual(tx, applicationId)) ? null : signaturesNeeded;
}

export function signingSettingHandlers() {
  const getSigningSetting = ({ tx }: Args<unknown>): Promise<SigningSetting> =>
    readSigningSetting(tx);

  async function setSigningSetting({
    tx,
    context,
    input,
  }: Args<{ body: SigningSettingInput }>): Promise<SigningSetting> {
    const before = await readSigningSetting(tx);
    const values = {
      signatures_needed: input.body.signaturesNeeded,
      updated_by: context.membership.id,
    };
    const { id } = await awardDb(tx)
      .insertInto('grants.agreement_setting')
      .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...values }))
      .onConflict((conflict) => conflict.column('tenant_id').doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow();
    const after = await readSigningSetting(tx);
    await context.audit.record({
      action: 'grants.agreement_setting.changed',
      entityId: id,
      changes: {
        'grants.agreement_setting.signatures_needed': {
          before: before.signaturesNeeded,
          after: after.signaturesNeeded,
        },
      },
    });
    return after;
  }

  return { getSigningSetting, setSigningSetting };
}
