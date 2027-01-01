// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's profile: its details, the questions it adds, its
// people, its yearly figures and evidence of its bank account. An audit
// event says what each short fact was and is now. What personal and long
// text said before shows on the profile's own history alone (ADR 0141).

import { funderFormats } from '@pixel-scientists/db';
import { countryOf, LANGUAGE } from '@pixel-scientists/domain/platform';

import {
  accountsChecks,
  MAX_ACCOUNTS,
  MAX_DETAILS,
  MAX_PEOPLE,
  MAX_YEARS,
  passportMessages,
  passportRefusals,
  type BankEvidence,
  type BankEvidenceInput,
  type ExtraDetail,
  type ExtraDetailInput,
  type OrganisationProfile,
  type ProfileDetails,
  type ProfileInput,
  type ProfilePerson,
  type ProfilePersonInput,
  type ProfilePersonUpdate,
  type ProfileYear,
  type ProfileYearInput,
} from '../contracts/index.ts';
import {
  blank,
  changesBetween,
  earlierWords,
  fieldProblem,
  iso,
  isoOrNull,
  minor,
  minorOrNull,
  passportDb,
  takenBy,
  type Args,
  type PassportDependencies,
  type Tx,
} from './context.ts';
import { addDefaultKinds, readDocuments, readKinds } from './documents.ts';
import { whatIsNeeded, type WaitingShare } from './todo.ts';

const detailColumns = [
  'id',
  'name',
  'other_name',
  'legal_form',
  'charity_number',
  'company_number',
  'purpose',
  'activities',
  'beneficiaries',
  'works_in',
  'email',
  'phone',
  'website',
  'address_line1',
  'address_line2',
  'address_town',
  'address_postcode',
  'address_country_code',
  'confirmed_at',
  'updated_at',
] as const;

const selectDetails = (tx: Tx) =>
  passportDb(tx)
    .selectFrom('passport.profile')
    .select(detailColumns)
    .select((eb) => eb.cast<string | null>('founded_on', 'text').as('founded_on'));

type DetailsRow = Awaited<ReturnType<ReturnType<typeof selectDetails>['executeTakeFirstOrThrow']>>;

const toDetails = (row: DetailsRow): ProfileDetails => ({
  id: row.id,
  name: row.name,
  otherName: row.other_name,
  legalForm: row.legal_form,
  charityNumber: row.charity_number,
  companyNumber: row.company_number,
  foundedOn: row.founded_on,
  purpose: row.purpose,
  activities: row.activities,
  beneficiaries: row.beneficiaries,
  worksIn: row.works_in,
  email: row.email,
  phone: row.phone,
  website: row.website,
  addressLine1: row.address_line1,
  addressLine2: row.address_line2,
  town: row.address_town,
  postcode: row.address_postcode,
  country: row.address_country_code,
  confirmedAt: isoOrNull(row.confirmed_at),
  updatedAt: iso(row.updated_at),
});

const detailValues = (body: ProfileInput) => ({
  name: body.name,
  other_name: blank(body.otherName),
  legal_form: blank(body.legalForm),
  charity_number: blank(body.charityNumber),
  company_number: blank(body.companyNumber),
  founded_on: body.foundedOn,
  purpose: blank(body.purpose),
  activities: blank(body.activities),
  beneficiaries: blank(body.beneficiaries),
  works_in: blank(body.worksIn),
  email: blank(body.email),
  phone: blank(body.phone),
  website: blank(body.website),
  address_line1: blank(body.addressLine1),
  address_line2: blank(body.addressLine2),
  address_town: blank(body.town),
  address_postcode: blank(body.postcode),
  address_country_code: body.country,
});

/** What the profile's own history says of these and the audit log does not: how to reach it, and its long text. */
const ownWords = [
  'purpose',
  'activities',
  'beneficiaries',
  'email',
  'phone',
  'address_line1',
  'address_line2',
  'address_town',
  'address_postcode',
] as const;

/** Everything else about it, whose values an event keeps. */
const keptDetails = [
  'name',
  'other_name',
  'legal_form',
  'charity_number',
  'company_number',
  'founded_on',
  'works_in',
  'website',
  'address_country_code',
] as const;

export async function readDetails(tx: Tx): Promise<ProfileDetails | null> {
  const row = await selectDetails(tx).executeTakeFirst();
  return row === undefined ? null : toDetails(row);
}

const extraDetailColumns = ['id', 'label', 'answer', 'updated_at'] as const;

const toExtraDetail = ({
  updated_at,
  ...row
}: Omit<ExtraDetail, 'updatedAt'> & { updated_at: Date }): ExtraDetail => ({
  ...row,
  updatedAt: iso(updated_at),
});

export async function readExtraDetails(tx: Tx): Promise<ExtraDetail[]> {
  const rows = await passportDb(tx)
    .selectFrom('passport.extra_detail')
    .select(extraDetailColumns)
    .orderBy('position')
    .orderBy('label')
    .execute();
  return rows.map(toExtraDetail);
}

const selectPeople = (tx: Tx) =>
  passportDb(tx)
    .selectFrom('passport.profile_person')
    .select((eb) => [
      'id',
      'person_id',
      'role',
      'is_trustee',
      'is_main_contact',
      'is_signatory',
      eb.cast<string | null>('started_on', 'text').as('started_on'),
      eb.cast<string | null>('ended_on', 'text').as('ended_on'),
      'updated_at',
    ]);

type PersonRow = Awaited<ReturnType<ReturnType<typeof selectPeople>['executeTakeFirstOrThrow']>>;

async function toPeople(
  tx: Tx,
  people: PassportDependencies['people'],
  rows: readonly PersonRow[],
): Promise<ProfilePerson[]> {
  const names = await people(tx, [...new Set(rows.map(({ person_id }) => person_id))]);
  return rows.map((row) => ({
    id: row.id,
    personId: row.person_id,
    name: names.get(row.person_id)?.name ?? null,
    role: row.role,
    isTrustee: row.is_trustee,
    isMainContact: row.is_main_contact,
    isSignatory: row.is_signatory,
    startedOn: row.started_on,
    endedOn: row.ended_on,
    updatedAt: iso(row.updated_at),
  }));
}

/** Everybody in the profile: the main contact, then trustees, then the rest, with those who have left last. */
export async function readPeople(
  tx: Tx,
  people: PassportDependencies['people'],
): Promise<ProfilePerson[]> {
  const listed = await toPeople(tx, people, await selectPeople(tx).execute());
  const left = ({ endedOn }: ProfilePerson) => (endedOn === null ? 0 : 1);
  return listed.sort(
    (a, b) =>
      left(a) - left(b) ||
      Number(b.isMainContact) - Number(a.isMainContact) ||
      Number(b.isTrustee) - Number(a.isTrustee) ||
      (a.name ?? '').localeCompare(b.name ?? '', LANGUAGE),
  );
}

const selectYears = (tx: Tx) =>
  passportDb(tx)
    .selectFrom('passport.profile_year')
    .select((eb) => [
      'id',
      eb.cast<string>('ended_on', 'text').as('ended_on'),
      'currency',
      'income_minor',
      'spending_minor',
      'reserves_minor',
      'employees',
      'volunteers',
      'accounts_checked',
      'document_id',
      'updated_at',
    ]);

type YearRow = Awaited<ReturnType<ReturnType<typeof selectYears>['executeTakeFirstOrThrow']>>;

const toYear = (row: YearRow): ProfileYear => ({
  id: row.id,
  endedOn: row.ended_on,
  currency: row.currency,
  incomeMinor: minor(row.income_minor),
  spendingMinor: minor(row.spending_minor),
  reservesMinor: minorOrNull(row.reserves_minor),
  employees: row.employees,
  volunteers: row.volunteers,
  accountsChecked: accountsChecks.find((check) => check === row.accounts_checked) ?? 'not_checked',
  documentId: row.document_id,
  updatedAt: iso(row.updated_at),
});

/** Newest first. */
export async function readYears(tx: Tx): Promise<ProfileYear[]> {
  return (await selectYears(tx).orderBy('ended_on', 'desc').execute()).map(toYear);
}

const selectAccounts = (tx: Tx) =>
  passportDb(tx)
    .selectFrom('passport.bank_evidence')
    .select(['id', 'account_name', 'bank_name', 'last_four', 'document_id', 'updated_at']);

type AccountRow = Awaited<ReturnType<ReturnType<typeof selectAccounts>['executeTakeFirstOrThrow']>>;

const toAccount = (row: AccountRow): BankEvidence => ({
  id: row.id,
  accountName: row.account_name,
  bankName: row.bank_name,
  lastFour: row.last_four,
  documentId: row.document_id,
  updatedAt: iso(row.updated_at),
});

export async function readAccounts(tx: Tx): Promise<BankEvidence[]> {
  return (await selectAccounts(tx).orderBy('account_name').orderBy('id').execute()).map(toAccount);
}

export function profileHandlers(
  deps: PassportDependencies,
  waitingShares: (tx: Tx, today: string) => Promise<readonly WaitingShare[]>,
) {
  const field = fieldProblem(deps);

  /** Locks the profile, which every part of it needs before it can be added to. */
  async function lockProfile(tx: Tx): Promise<string> {
    const row = await passportDb(tx)
      .selectFrom('passport.profile')
      .select('id')
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row.id;
  }

  async function refuseFull(
    tx: Tx,
    table: 'extra_detail' | 'profile_person' | 'profile_year' | 'bank_evidence',
    most: number,
  ): Promise<void> {
    const { count } = await passportDb(tx)
      .selectFrom(`passport.${table}`)
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .executeTakeFirstOrThrow();
    if (Number(count) >= most) throw deps.refuse(409, passportRefusals.tooMany);
  }

  async function checkDocument(tx: Tx, documentId: string | null): Promise<void> {
    if (documentId === null) return;
    const row = await passportDb(tx)
      .selectFrom('passport.document')
      .select('id')
      .where('id', '=', documentId)
      .executeTakeFirst();
    if (row === undefined) throw field('documentId', passportMessages.document);
  }

  async function getProfile({ tx }: { tx: Tx }): Promise<OrganisationProfile> {
    const today = await deps.today(tx);
    const details = await readDetails(tx);
    const held = {
      details,
      extraDetails: await readExtraDetails(tx),
      people: await readPeople(tx, deps.people),
      documents: await readDocuments(tx, today),
      years: await readYears(tx),
      bankAccounts: await readAccounts(tx),
      currency: await deps.currency(tx),
    };
    const kinds = await readKinds(tx);
    const waiting = await waitingShares(tx, today);
    return { ...held, ...whatIsNeeded({ ...held, kinds, waiting }, today) };
  }

  async function readStarted(tx: Tx): Promise<ProfileDetails> {
    const details = await readDetails(tx);
    if (details === null) throw deps.notFound();
    return details;
  }

  async function startProfile({
    tx,
    context,
    input,
  }: Args<{ body: { name: string } }>): Promise<ProfileDetails> {
    const by = context.membership.id;
    const country = countryOf(await funderFormats(tx));
    const made = await passportDb(tx)
      .insertInto('passport.profile')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        name: input.body.name,
        address_country_code: country,
        created_by: by,
        updated_by: by,
      }))
      .onConflict((oc) => oc.column('tenant_id').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (made === undefined) throw deps.refuse(409, passportRefusals.started);
    await addDefaultKinds(tx, by);
    await context.audit.record({ action: 'passport.profile.started', entityId: made.id });
    return readStarted(tx);
  }

  async function updateProfile({
    tx,
    context,
    input,
  }: Args<{ body: ProfileInput }>): Promise<ProfileDetails> {
    const { foundedOn } = input.body;
    if (foundedOn !== null && foundedOn > (await deps.today(tx))) {
      throw field('foundedOn', passportMessages.founded);
    }
    const found = await selectDetails(tx).forUpdate().executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    const values = detailValues(input.body);
    const changes = changesBetween('passport.profile', found, values, keptDetails);
    if (Object.keys(changes).length > 0) {
      await passportDb(tx)
        .updateTable('passport.profile')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', found.id)
        .execute();
      await context.audit.record({
        action: 'passport.profile.changed',
        entityId: found.id,
        changes,
        earlier: earlierWords('passport.profile', found, values, ownWords),
      });
    }
    return readStarted(tx);
  }

  async function confirmProfile({
    tx,
    context,
  }: Omit<Args<unknown>, 'input'>): Promise<ProfileDetails> {
    const id = await lockProfile(tx);
    await passportDb(tx)
      .updateTable('passport.profile')
      .set((eb) => ({
        confirmed_at: eb.fn<Date>('now', []),
        confirmed_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .where('id', '=', id)
      .execute();
    await context.audit.record({ action: 'passport.profile.confirmed', entityId: id });
    return readStarted(tx);
  }

  async function readExtraDetail(tx: Tx, id: string): Promise<ExtraDetail> {
    const row = await passportDb(tx)
      .selectFrom('passport.extra_detail')
      .select(extraDetailColumns)
      .where('id', '=', id)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return toExtraDetail(row);
  }

  async function detailTaken(tx: Tx, label: string, except?: string): Promise<boolean> {
    let query = passportDb(tx)
      .selectFrom('passport.extra_detail')
      .select('id')
      .where((eb) =>
        eb(eb.fn<string>('lower', ['label']), '=', eb.fn<string>('lower', [eb.val(label)])),
      );
    if (except !== undefined) query = query.where('id', '<>', except);
    return (await query.executeTakeFirst()) !== undefined;
  }

  async function addExtraDetail({
    tx,
    context,
    input,
  }: Args<{ body: ExtraDetailInput }>): Promise<ExtraDetail> {
    await lockProfile(tx);
    await refuseFull(tx, 'extra_detail', MAX_DETAILS);
    const { label, answer } = input.body;
    if (await detailTaken(tx, label)) throw deps.refuse(409, passportRefusals.detailTaken);
    const { last } = await passportDb(tx)
      .selectFrom('passport.extra_detail')
      .select((eb) => eb.fn.coalesce(eb.fn.max('position'), eb.val(0)).as('last'))
      .executeTakeFirstOrThrow();
    const by = context.membership.id;
    const { id } = await passportDb(tx)
      .insertInto('passport.extra_detail')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        label,
        answer: blank(answer),
        position: Math.min(last + 1, 999),
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'passport.extra_detail.added', entityId: id });
    return readExtraDetail(tx, id);
  }

  async function updateExtraDetail({
    tx,
    context,
    input,
  }: Args<{ params: { detailId: string }; body: ExtraDetailInput }>): Promise<ExtraDetail> {
    await lockProfile(tx);
    const { detailId } = input.params;
    const found = await readExtraDetail(tx, detailId);
    const values = { label: input.body.label, answer: blank(input.body.answer) };
    if (await detailTaken(tx, values.label, detailId)) {
      throw deps.refuse(409, passportRefusals.detailTaken);
    }
    const changes = changesBetween('passport.extra_detail', { ...found }, values, ['label']);
    if (Object.keys(changes).length > 0) {
      await passportDb(tx)
        .updateTable('passport.extra_detail')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', detailId)
        .execute();
      await context.audit.record({
        action: 'passport.extra_detail.changed',
        entityId: detailId,
        changes,
        earlier: earlierWords('passport.extra_detail', { ...found }, values, ['answer']),
      });
    }
    return readExtraDetail(tx, detailId);
  }

  /** What the record of a removal says went: the year, the person, or the row's own label. */
  const removedAs = {
    extra_detail: ['label'],
    profile_person: ['person_id', 'role'],
    profile_year: ['ended_on'],
    bank_evidence: ['bank_name'],
  } as const;

  /**
   * Deletes one row of a part that no share points at, since a share keeps
   * its own copy. Recorded first, while the row still says who it is about.
   */
  async function removeRow(
    tx: Tx,
    context: Args<unknown>['context'],
    table: 'extra_detail' | 'profile_person' | 'profile_year' | 'bank_evidence',
    id: string,
  ): Promise<undefined> {
    const db = passportDb(tx);
    const found = await db
      .selectFrom(`passport.${table}`)
      .select((eb) => [
        'id',
        ...removedAs[table].map((column) =>
          eb.cast<string | null>(eb.ref(column as 'id'), 'text').as(column),
        ),
      ])
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    const row: Readonly<Record<string, string | null>> = found;
    await context.audit.record({
      action: `passport.${table}.removed`,
      entityId: id,
      changes: Object.fromEntries(
        removedAs[table].map((column) => [
          `passport.${table}.${column}`,
          { before: row[column] ?? null, after: null },
        ]),
      ),
    });
    await db.deleteFrom(`passport.${table}`).where('id', '=', id).execute();
  }

  const removeExtraDetail = ({
    tx,
    context,
    input,
  }: Args<{ params: { detailId: string } }>): Promise<undefined> =>
    removeRow(tx, context, 'extra_detail', input.params.detailId);

  async function readPerson(tx: Tx, id: string): Promise<ProfilePerson> {
    const row = await selectPeople(tx).where('id', '=', id).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const [person] = await toPeople(tx, deps.people, [row]);
    if (person === undefined) throw deps.notFound();
    return person;
  }

  const seatValues = (body: ProfilePersonUpdate) => ({
    role: body.role,
    is_trustee: body.isTrustee,
    is_main_contact: body.isMainContact,
    is_signatory: body.isSignatory,
    started_on: body.startedOn,
    ended_on: body.endedOn,
  });

  const seatTaken = (error: unknown): Error | null => {
    switch (takenBy(error)) {
      case 'profile_person_open':
        return deps.refuse(409, passportRefusals.alreadyListed);
      case 'profile_person_main_contact':
        return deps.refuse(409, passportRefusals.mainContact);
      default:
        return null;
    }
  };

  async function addProfilePerson({
    tx,
    context,
    input,
  }: Args<{ body: ProfilePersonInput }>): Promise<ProfilePerson> {
    await lockProfile(tx);
    await refuseFull(tx, 'profile_person', MAX_PEOPLE);
    const { personId, newPerson, ...seat } = input.body;
    const by = context.membership.id;
    let chosen = personId;
    if (newPerson !== null) {
      chosen = await deps.addPerson(tx, newPerson, by);
      if (chosen !== null) {
        await context.audit.record({
          action: 'party.person.created',
          entityId: chosen,
          subjectPartyId: chosen,
        });
      }
      if (chosen === null) throw deps.refuse(409, passportRefusals.sameEmail);
    }
    if (chosen === null) throw field('personId', passportMessages.person);
    const person = (await deps.people(tx, [chosen])).get(chosen);
    if (person === undefined) throw field('personId', passportMessages.person);
    if (!person.current) throw deps.refuse(409, passportRefusals.personGone);
    const { id } = await passportDb(tx)
      .insertInto('passport.profile_person')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        person_id: chosen,
        ...seatValues(seat),
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow()
      .catch((error: unknown) => {
        throw seatTaken(error) ?? error;
      });
    await context.audit.record({ action: 'passport.profile_person.added', entityId: id });
    return readPerson(tx, id);
  }

  async function updateProfilePerson({
    tx,
    context,
    input,
  }: Args<{ params: { entryId: string }; body: ProfilePersonUpdate }>): Promise<ProfilePerson> {
    const { entryId } = input.params;
    const found = await selectPeople(tx).where('id', '=', entryId).forUpdate().executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    const values = seatValues(input.body);
    const changes = changesBetween('passport.profile_person', found, values, Object.keys(values));
    if (Object.keys(changes).length > 0) {
      await passportDb(tx)
        .updateTable('passport.profile_person')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', entryId)
        .execute()
        .catch((error: unknown) => {
          throw seatTaken(error) ?? error;
        });
      await context.audit.record({
        action: 'passport.profile_person.changed',
        entityId: entryId,
        changes,
      });
    }
    return readPerson(tx, entryId);
  }

  const removeProfilePerson = ({
    tx,
    context,
    input,
  }: Args<{ params: { entryId: string } }>): Promise<undefined> =>
    removeRow(tx, context, 'profile_person', input.params.entryId);

  async function readYear(tx: Tx, id: string): Promise<ProfileYear> {
    const row = await selectYears(tx).where('id', '=', id).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return toYear(row);
  }

  const yearValues = (body: ProfileYearInput) => ({
    ended_on: body.endedOn,
    income_minor: body.incomeMinor,
    spending_minor: body.spendingMinor,
    reserves_minor: body.reservesMinor,
    employees: body.employees,
    volunteers: body.volunteers,
    accounts_checked: body.accountsChecked,
    document_id: body.documentId,
  });

  async function checkYear(tx: Tx, body: ProfileYearInput): Promise<void> {
    if (body.endedOn > (await deps.today(tx))) {
      throw deps.refuse(409, passportRefusals.yearFuture, [
        { field: 'body.endedOn', message: passportRefusals.yearFuture },
      ]);
    }
    await checkDocument(tx, body.documentId);
  }

  const yearTaken = (error: unknown): Error | null =>
    takenBy(error) === null ? null : deps.refuse(409, passportRefusals.yearTaken);

  async function addProfileYear({
    tx,
    context,
    input,
  }: Args<{ body: ProfileYearInput }>): Promise<ProfileYear> {
    await lockProfile(tx);
    await refuseFull(tx, 'profile_year', MAX_YEARS);
    await checkYear(tx, input.body);
    const by = context.membership.id;
    const values = yearValues(input.body);
    const currency = await deps.currency(tx);
    const { id } = await passportDb(tx)
      .insertInto('passport.profile_year')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        currency,
        ...values,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow()
      .catch((error: unknown) => {
        throw yearTaken(error) ?? error;
      });
    await context.audit.record({
      action: 'passport.profile_year.added',
      entityId: id,
      changes: changesBetween('passport.profile_year', {}, values, Object.keys(values)),
    });
    return readYear(tx, id);
  }

  async function updateProfileYear({
    tx,
    context,
    input,
  }: Args<{ params: { yearId: string }; body: ProfileYearInput }>): Promise<ProfileYear> {
    const { yearId } = input.params;
    const found = await selectYears(tx).where('id', '=', yearId).forUpdate().executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    await checkYear(tx, input.body);
    const values = yearValues(input.body);
    const before = {
      ...found,
      income_minor: minor(found.income_minor),
      spending_minor: minor(found.spending_minor),
      reserves_minor: minorOrNull(found.reserves_minor),
    };
    const changes = changesBetween('passport.profile_year', before, values, Object.keys(values));
    if (Object.keys(changes).length > 0) {
      await passportDb(tx)
        .updateTable('passport.profile_year')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', yearId)
        .execute()
        .catch((error: unknown) => {
          throw yearTaken(error) ?? error;
        });
      await context.audit.record({
        action: 'passport.profile_year.changed',
        entityId: yearId,
        changes,
      });
    }
    return readYear(tx, yearId);
  }

  const removeProfileYear = ({
    tx,
    context,
    input,
  }: Args<{ params: { yearId: string } }>): Promise<undefined> =>
    removeRow(tx, context, 'profile_year', input.params.yearId);

  async function readAccount(tx: Tx, id: string): Promise<BankEvidence> {
    const row = await selectAccounts(tx).where('id', '=', id).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return toAccount(row);
  }

  const accountValues = (body: BankEvidenceInput) => ({
    account_name: body.accountName,
    bank_name: body.bankName,
    last_four: body.lastFour,
    document_id: body.documentId,
  });

  async function addBankEvidence({
    tx,
    context,
    input,
  }: Args<{ body: BankEvidenceInput }>): Promise<BankEvidence> {
    await lockProfile(tx);
    await refuseFull(tx, 'bank_evidence', MAX_ACCOUNTS);
    await checkDocument(tx, input.body.documentId);
    const by = context.membership.id;
    const { id } = await passportDb(tx)
      .insertInto('passport.bank_evidence')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...accountValues(input.body),
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'passport.bank_evidence.added', entityId: id });
    return readAccount(tx, id);
  }

  async function updateBankEvidence({
    tx,
    context,
    input,
  }: Args<{ params: { accountId: string }; body: BankEvidenceInput }>): Promise<BankEvidence> {
    const { accountId } = input.params;
    const found = await selectAccounts(tx)
      .where('id', '=', accountId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    await checkDocument(tx, input.body.documentId);
    const values = accountValues(input.body);
    const changes = changesBetween('passport.bank_evidence', found, values, [
      'bank_name',
      'document_id',
    ]);
    if (Object.keys(changes).length > 0) {
      await passportDb(tx)
        .updateTable('passport.bank_evidence')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', accountId)
        .execute();
      await context.audit.record({
        action: 'passport.bank_evidence.changed',
        entityId: accountId,
        changes,
        earlier: earlierWords('passport.bank_evidence', found, values, [
          'account_name',
          'last_four',
        ]),
      });
    }
    return readAccount(tx, accountId);
  }

  const removeBankEvidence = ({
    tx,
    context,
    input,
  }: Args<{ params: { accountId: string } }>): Promise<undefined> =>
    removeRow(tx, context, 'bank_evidence', input.params.accountId);

  return {
    getProfile,
    startProfile,
    updateProfile,
    confirmProfile,
    addExtraDetail,
    updateExtraDetail,
    removeExtraDetail,
    addProfilePerson,
    updateProfilePerson,
    removeProfilePerson,
    addProfileYear,
    updateProfileYear,
    removeProfileYear,
    addBankEvidence,
    updateBankEvidence,
    removeBankEvidence,
    replays: { readStarted, readExtraDetail, readPerson, readYear, readAccount },
  };
}
