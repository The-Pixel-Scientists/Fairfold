// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's side of sharing (ADR 0084): it asks an organisation on its
// records for a profile, gives it a code, and reads the copy it is given.
// Nothing here can change a copy. Its people are names until a member
// matches one to a person on record; from then on subject access and
// erasure reach that row.

import {
  passportMessages,
  passportRefusals,
  requestStatuses,
  profileSectionLabels,
  type AskAgain,
  type AskedDocument,
  type EarlierCopy,
  type ProfileRequest,
  type ProfileRequestInput,
  type ProfileRequestSummary,
  type ReceivedPerson,
  type ReceivedProfile,
  type RequestCode,
  type RequestList,
  type RequestQuery,
  type RequestStatus,
  type OtherOrganisation,
  type ApplicantCode,
  type ApplicantShare,
  type RequestTemplate,
  type RequestTemplateInput,
} from '../contracts/index.ts';
import { CODE_DAYS, newCode } from './codes.ts';
import { askedDocuments, knownSections, storedContent } from './content.ts';
import {
  addDays,
  changesBetween,
  fieldProblem,
  iso,
  isoOrNull,
  passportDb,
  type Args,
  type PassportDependencies,
  type Tx,
} from './context.ts';
import { fileViews } from './files.ts';
import { otherOrganisation, type OrganisationOnRecord } from './other.ts';
import { decodeCursor, PAGE_SIZE, toPage } from './page.ts';

/** The furthest off a request may close. */
const LONGEST_DAYS = 366;

const selectRequests = (tx: Tx) =>
  passportDb(tx)
    .selectFrom('passport.profile_request as r')
    .leftJoin('passport.received_profile as p', 'p.request_id', 'r.id')
    .select((eb) => [
      'r.id',
      'r.organisation_id',
      'r.application_id',
      'r.purpose',
      'r.status',
      eb.cast<string>('r.closes_on', 'text').as('closes_on'),
      'r.created_at',
      'p.id as received_id',
      'p.shared_content',
    ]);

type SummaryRow = Awaited<ReturnType<ReturnType<typeof selectRequests>['executeTakeFirstOrThrow']>>;

/** An open request past its last day is closed, which is worked out and never stored. */
const statusOn = (row: { status: string; closes_on: string }, today: string): RequestStatus =>
  row.status === 'open' && row.closes_on < today
    ? 'closed'
    : (requestStatuses.find((status) => status === row.status) ?? 'closed');

const toSummary = (
  row: SummaryRow,
  today: string,
  names: ReadonlyMap<string, string>,
  other: OtherOrganisation | null,
): ProfileRequestSummary => ({
  id: row.id,
  organisationId: row.organisation_id,
  organisationName: names.get(row.organisation_id) ?? null,
  applicationId: row.application_id,
  purpose: row.purpose,
  status: statusOn(row, today),
  closesOn: row.closes_on,
  madeAt: iso(row.created_at),
  receivedId: row.received_id,
  mayBeOther: other !== null,
});

export interface RequestParams {
  readonly params: { readonly requestId: string };
}

export interface ReceivedParams {
  readonly params: { readonly receivedId: string };
}

export interface ApplicationParams {
  readonly params: { readonly applicationId: string };
}

export interface TemplateParams {
  readonly params: { readonly templateId: string };
}

/** The file behind a received document, or null when there is none. */
export async function receivedFile(
  tx: Tx,
  receivedId: string,
  documentId: string,
): Promise<string | null> {
  const row = await passportDb(tx)
    .selectFrom('passport.received_document')
    .select('file_id')
    .where('id', '=', documentId)
    .where('received_id', '=', receivedId)
    .executeTakeFirst();
  return row?.file_id ?? null;
}

export function requestHandlers(deps: PassportDependencies) {
  const field = fieldProblem(deps);

  async function readRequest(tx: Tx, requestId: string): Promise<ProfileRequest> {
    const row = await selectRequests(tx)
      .select(['r.sections', 'r.documents', 'r.opened_at', 'r.asked_from', 'r.answered_at'])
      .where('r.id', '=', requestId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const names = await deps.organisations(tx, [row.organisation_id]);
    const other =
      row.received_id === null
        ? null
        : otherOrganisation(
            await deps.organisationOnRecord(tx, row.organisation_id),
            storedContent(row.shared_content),
          );
    return {
      ...toSummary(row, await deps.today(tx), names, other),
      sections: knownSections(row.sections),
      documents: askedDocuments(row.documents),
      opened: row.opened_at !== null,
      askedAgain: row.asked_from !== null,
      answeredAt: isoOrNull(row.answered_at),
      otherOrganisation: other,
    };
  }

  async function closing(tx: Tx, closesOn: string | null): Promise<string> {
    const today = await deps.today(tx);
    if (closesOn === null) return addDays(today, CODE_DAYS);
    if (closesOn < today || closesOn > addDays(today, LONGEST_DAYS)) {
      throw field('closesOn', passportMessages.closes);
    }
    return closesOn;
  }

  async function refuseOpenAlready(
    tx: Tx,
    organisationId: string,
    applicationId: string | null,
    purpose: string,
  ): Promise<void> {
    const today = await deps.today(tx);
    const same = await passportDb(tx)
      .selectFrom('passport.profile_request')
      .select('id')
      .where('organisation_id', '=', organisationId)
      .where('application_id', 'is not distinct from', applicationId)
      .where('status', '=', 'open')
      .where((eb) => eb(eb.cast<string>('closes_on', 'text'), '>=', today))
      .where((eb) =>
        eb(eb.fn<string>('lower', ['purpose']), '=', eb.fn<string>('lower', [eb.val(purpose)])),
      )
      .executeTakeFirst();
    if (same !== undefined) throw deps.refuse(409, passportRefusals.requestOpen);
  }

  async function insertRequest(
    tx: Tx,
    by: string,
    row: {
      readonly organisationId: string;
      readonly applicationId: string | null;
      readonly purpose: string;
      readonly sections: readonly string[];
      readonly documents: readonly AskedDocument[];
      readonly closesOn: string;
      readonly askedFrom: string | null;
    },
  ): Promise<string> {
    await refuseOpenAlready(tx, row.organisationId, row.applicationId, row.purpose);
    const { id } = await passportDb(tx)
      .insertInto('passport.profile_request')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        organisation_id: row.organisationId,
        application_id: row.applicationId,
        purpose: row.purpose,
        sections: [...row.sections],
        documents: JSON.stringify(row.documents),
        closes_on: row.closesOn,
        asked_from: row.askedFrom,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    return id;
  }

  async function makeRequest({
    tx,
    context,
    input,
  }: Args<{ body: ProfileRequestInput }>): Promise<ProfileRequest> {
    const { organisationId, applicationId, purpose, sections, documents } = input.body;
    if (!(await deps.organisations(tx, [organisationId])).has(organisationId)) {
      throw field('organisationId', passportMessages.organisation);
    }
    if (
      applicationId !== null &&
      (await deps.applicationOrganisation(tx, applicationId)) !== organisationId
    ) {
      throw deps.refuse(409, passportRefusals.otherApplication);
    }
    const id = await insertRequest(tx, context.membership.id, {
      organisationId,
      applicationId,
      purpose,
      sections,
      documents,
      closesOn: await closing(tx, input.body.closesOn),
      askedFrom: null,
    });
    await context.audit.record({
      action: 'passport.profile_request.made',
      entityId: id,
      changes: { 'passport.profile_request.organisation_id': { after: organisationId } },
    });
    return readRequest(tx, id);
  }

  async function listRequests({ tx, input }: Args<{ query: RequestQuery }>): Promise<RequestList> {
    const { status, organisation, application, cursor } = input.query;
    const offset = decodeCursor(cursor);
    if (offset === null) throw deps.refuse(400, passportRefusals.page);
    const today = await deps.today(tx);
    const db = passportDb(tx);
    let query = selectRequests(tx);
    let counting = db
      .selectFrom('passport.profile_request as r')
      .select((eb) => [
        'r.status',
        eb(eb.cast<string>('r.closes_on', 'text'), '<', today).as('past'),
        eb.fn.countAll<string>().as('count'),
      ])
      .groupBy(['r.status', 'past']);
    if (organisation !== undefined) {
      query = query.where('r.organisation_id', '=', organisation);
      counting = counting.where('r.organisation_id', '=', organisation);
    }
    if (application !== undefined) {
      query = query.where('r.application_id', '=', application);
      counting = counting.where('r.application_id', '=', application);
    }
    if (status === 'open' || status === 'closed') {
      query = query
        .where('r.status', '=', 'open')
        .where((eb) =>
          eb(eb.cast<string>('r.closes_on', 'text'), status === 'open' ? '>=' : '<', today),
        );
    } else if (status !== undefined) {
      query = query.where('r.status', '=', status);
    }
    const rows = await query
      .orderBy('r.created_at', 'desc')
      .orderBy('r.id')
      .offset(offset)
      .limit(PAGE_SIZE + 1)
      .execute();
    const counts = new Map<RequestStatus, number>(requestStatuses.map((known) => [known, 0]));
    for (const row of await counting.execute()) {
      const known =
        row.status === 'open' && row.past === true
          ? 'closed'
          : requestStatuses.find((candidate) => candidate === row.status);
      if (known !== undefined) counts.set(known, (counts.get(known) ?? 0) + Number(row.count));
    }
    const { items, nextCursor } = toPage(rows, offset);
    const names = await deps.organisations(tx, [
      ...new Set(items.map(({ organisation_id }) => organisation_id)),
    ]);
    // Those that came back are checked against the organisation asked, as the request itself is.
    const onRecord = new Map<string, OrganisationOnRecord | null>();
    for (const { organisation_id: id, received_id: received } of items) {
      if (received !== null && !onRecord.has(id)) {
        onRecord.set(id, await deps.organisationOnRecord(tx, id));
      }
    }
    return {
      requests: items.map((row) =>
        toSummary(
          row,
          today,
          names,
          row.received_id === null
            ? null
            : otherOrganisation(
                onRecord.get(row.organisation_id) ?? null,
                storedContent(row.shared_content),
              ),
        ),
      ),
      nextCursor,
      counts: [...counts].map(([known, count]) => ({ status: known, count })),
    };
  }

  const getRequest = ({ tx, input }: Args<RequestParams>): Promise<ProfileRequest> =>
    readRequest(tx, input.params.requestId);

  /** Locks a request nobody has opened or answered, and that has not closed. */
  async function lockOpen(tx: Tx, requestId: string) {
    const row = await passportDb(tx)
      .selectFrom('passport.profile_request')
      .select((eb) => [
        'status',
        'opened_at',
        'asked_from',
        eb.cast<string>('closes_on', 'text').as('closes_on'),
      ])
      .where('id', '=', requestId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.status !== 'open') throw deps.refuse(409, passportRefusals.requestDone);
    return row;
  }

  /** Gives an open request a new code, which takes the place of any before it. */
  async function newRequestCode(
    tx: Tx,
    context: Args<unknown>['context'],
    requestId: string,
  ): Promise<string> {
    const row = await lockOpen(tx, requestId);
    if (row.opened_at !== null || row.closes_on < (await deps.today(tx))) {
      throw deps.refuse(409, passportRefusals.requestDone);
    }
    const { shown, hash } = await newCode();
    await passportDb(tx)
      .updateTable('passport.profile_request')
      .set({
        token_hash: hash,
        // The request's own last day is checked as well when the code is used.
        token_expires_at: new Date(Date.now() + CODE_DAYS * 86_400_000),
        updated_by: context.membership.id,
      })
      .where('id', '=', requestId)
      .execute();
    await context.audit.record({
      action: 'passport.profile_request.code_made',
      entityId: requestId,
    });
    return shown;
  }

  async function makeCode({ tx, context, input }: Args<RequestParams>): Promise<RequestCode> {
    const { requestId } = input.params;
    const code = await newRequestCode(tx, context, requestId);
    return { request: await readRequest(tx, requestId), code };
  }

  async function cancelRequest({
    tx,
    context,
    input,
  }: Args<RequestParams>): Promise<ProfileRequest> {
    const { requestId } = input.params;
    await lockOpen(tx, requestId);
    await passportDb(tx)
      .updateTable('passport.profile_request')
      .set({
        status: 'cancelled',
        token_hash: null,
        token_expires_at: null,
        updated_by: context.membership.id,
      })
      .where('id', '=', requestId)
      .execute();
    await context.audit.record({
      action: 'passport.profile_request.cancelled',
      entityId: requestId,
    });
    return readRequest(tx, requestId);
  }

  const selectReceived = (tx: Tx) =>
    passportDb(tx)
      .selectFrom('passport.received_profile as p')
      .innerJoin('passport.profile_request as r', 'r.id', 'p.request_id')
      .select([
        'p.id',
        'p.request_id',
        'p.sections',
        'p.shared_content',
        'p.received_at',
        'r.organisation_id',
        'r.application_id',
        'r.purpose',
        'r.sections as asked_sections',
        'r.documents',
      ]);

  const selectReceivedPeople = (tx: Tx) =>
    passportDb(tx)
      .selectFrom('passport.received_person')
      .select((eb) => [
        'id',
        'name',
        'role',
        'is_trustee',
        'is_main_contact',
        'is_signatory',
        eb.cast<string | null>('started_on', 'text').as('started_on'),
        'person_id',
        'updated_at',
      ]);

  type PersonRow = Awaited<
    ReturnType<ReturnType<typeof selectReceivedPeople>['executeTakeFirstOrThrow']>
  >;

  const toReceivedPerson = (row: PersonRow): ReceivedPerson => ({
    id: row.id,
    name: row.name,
    role: row.role,
    isTrustee: row.is_trustee,
    isMainContact: row.is_main_contact,
    isSignatory: row.is_signatory,
    startedOn: row.started_on,
    personId: row.person_id,
    updatedAt: iso(row.updated_at),
  });

  const selectReceivedDocuments = (tx: Tx) =>
    passportDb(tx)
      .selectFrom('passport.received_document as d')
      .leftJoin('app.file as f', 'f.id', 'd.file_id')
      .select((eb) => [
        'd.id',
        'd.position',
        'd.title',
        eb.cast<string | null>('d.approved_on', 'text').as('approved_on'),
        eb.cast<string | null>('d.expires_on', 'text').as('expires_on'),
        'd.not_held',
        'd.file_id',
        'f.sha256',
      ])
      .orderBy('d.position');

  type DocumentRow = Awaited<
    ReturnType<ReturnType<typeof selectReceivedDocuments>['executeTakeFirstOrThrow']>
  >;

  const byAsked = (rows: readonly DocumentRow[], asked: readonly AskedDocument[]) =>
    new Map(
      rows.flatMap((row) => {
        const wanted = asked[row.position];
        return wanted === undefined
          ? []
          : [[wanted.code ?? wanted.name.trim().toLowerCase(), row] as const];
      }),
    );

  /** The copy before `row`, with its answer to each document this one was asked for too. */
  async function earlierCopy(
    tx: Tx,
    row: Awaited<ReturnType<ReturnType<typeof selectReceived>['executeTakeFirstOrThrow']>>,
    documents: readonly DocumentRow[],
  ): Promise<EarlierCopy | null> {
    const before = await selectReceived(tx)
      .where('r.organisation_id', '=', row.organisation_id)
      .where('p.received_at', '<', (eb) =>
        eb
          .selectFrom('passport.received_profile as this')
          .select('this.received_at')
          .where('this.id', '=', row.id),
      )
      .orderBy('p.received_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    if (before === undefined) return null;
    const people = await selectReceivedPeople(tx)
      .where('received_id', '=', before.id)
      .orderBy('position')
      .execute();
    const theirs = byAsked(
      await selectReceivedDocuments(tx).where('d.received_id', '=', before.id).execute(),
      askedDocuments(before.documents),
    );
    return {
      id: before.id,
      receivedAt: iso(before.received_at),
      sections: knownSections(before.sections),
      content: storedContent(before.shared_content),
      people: people.map((person) => {
        const { name, role, isTrustee, isMainContact, isSignatory, startedOn } =
          toReceivedPerson(person);
        return { name, role, isTrustee, isMainContact, isSignatory, startedOn };
      }),
      documents: [...byAsked(documents, askedDocuments(row.documents))].flatMap(([key, now]) => {
        const then = theirs.get(key);
        return then === undefined
          ? []
          : [
              {
                id: now.id,
                title: then.title,
                approvedOn: then.approved_on,
                expiresOn: then.expires_on,
                notHeld: then.not_held,
                sameFile:
                  now.sha256 !== null && then.sha256 !== null && now.sha256.equals(then.sha256),
              },
            ];
      }),
    };
  }

  async function getReceivedProfile({
    tx,
    context,
    input,
  }: Args<ReceivedParams>): Promise<ReceivedProfile> {
    const { receivedId } = input.params;
    const row = await selectReceived(tx).where('p.id', '=', receivedId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const newer = await selectReceived(tx)
      .where('r.organisation_id', '=', row.organisation_id)
      // Compared in the database, whose clock keeps more digits than a Date.
      .where('p.received_at', '>', (eb) =>
        eb
          .selectFrom('passport.received_profile as this')
          .select('this.received_at')
          .where('this.id', '=', receivedId),
      )
      .orderBy('p.received_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    const documents = await selectReceivedDocuments(tx)
      .where('d.received_id', '=', receivedId)
      .execute();
    const files = await fileViews(
      tx,
      documents.flatMap(({ file_id }) => (file_id === null ? [] : [file_id])),
    );
    const asked = askedDocuments(row.documents);
    const people = await selectReceivedPeople(tx)
      .where('received_id', '=', receivedId)
      .orderBy('position')
      .execute();
    const onRecord = await deps.organisationOnRecord(tx, row.organisation_id);
    const content = storedContent(row.shared_content);
    const earlier = await earlierCopy(tx, row, documents);
    // The copy before is read too, to show what changed.
    for (const entityId of earlier === null ? [receivedId] : [receivedId, earlier.id]) {
      await context.audit.read({ action: 'passport.received_profile.viewed', entityId });
    }
    return {
      id: row.id,
      requestId: row.request_id,
      organisationId: row.organisation_id,
      organisationName: onRecord?.name ?? null,
      applicationId: row.application_id,
      purpose: row.purpose,
      receivedAt: iso(row.received_at),
      asked: knownSections(row.asked_sections),
      sections: knownSections(row.sections),
      content,
      people: people.map(toReceivedPerson),
      documents: documents.flatMap((document) => {
        const wanted = asked[document.position];
        return wanted === undefined
          ? []
          : [
              {
                id: document.id,
                asked: wanted,
                title: document.title,
                approvedOn: document.approved_on,
                expiresOn: document.expires_on,
                notHeld: document.not_held,
                file: files.get(document.file_id ?? '') ?? null,
              },
            ];
      }),
      newerId: newer?.id ?? null,
      earlier,
      otherOrganisation: otherOrganisation(onRecord, content),
    };
  }

  async function askAgain({
    tx,
    context,
    input,
  }: Args<ReceivedParams & { body: AskAgain }>): Promise<ProfileRequest> {
    const { receivedId } = input.params;
    const row = await selectReceived(tx).where('p.id', '=', receivedId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const id = await insertRequest(tx, context.membership.id, {
      organisationId: row.organisation_id,
      applicationId: null,
      purpose: input.body.purpose,
      sections: knownSections(row.asked_sections),
      documents: askedDocuments(row.documents),
      closesOn: await closing(tx, input.body.closesOn),
      askedFrom: receivedId,
    });
    const { asked } = await tx
      .selectNoFrom((eb) =>
        eb.fn<boolean>('passport.ask_again', [eb.cast<string>(eb.val(id), 'uuid')]).as('asked'),
      )
      .executeTakeFirstOrThrow();
    // The request goes back with the rest of the transaction.
    if (!asked) throw deps.refuse(409, passportRefusals.notAllowed);
    await context.audit.record({ action: 'passport.profile_request.asked_again', entityId: id });
    return readRequest(tx, id);
  }

  async function linkReceivedPerson({
    tx,
    context,
    input,
  }: Args<{
    params: { receivedId: string; entryId: string };
    body: { personId: string | null };
  }>): Promise<ReceivedPerson> {
    const { receivedId, entryId } = input.params;
    const { personId } = input.body;
    const db = passportDb(tx);
    const found = await selectReceivedPeople(tx)
      .where('id', '=', entryId)
      .where('received_id', '=', receivedId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    // A name erased here was erased for the person it is matched to, so the match stays as the record of it.
    if (found.name === null) throw deps.refuse(409, passportRefusals.personGone);
    if (personId !== null) {
      const person = (await deps.people(tx, [personId])).get(personId);
      if (person === undefined) throw field('personId', passportMessages.person);
      if (!person.current) throw deps.refuse(409, passportRefusals.personGone);
    }
    if (found.person_id !== personId) {
      await db
        .updateTable('passport.received_person')
        .set({
          person_id: personId,
          matched_by: personId === null ? null : context.membership.id,
        })
        .where('id', '=', entryId)
        .execute();
      const subject = personId ?? found.person_id;
      await context.audit.record({
        action: 'passport.received_person.linked',
        entityId: entryId,
        changes: {
          'passport.received_person.person_id': { before: found.person_id, after: personId },
        },
        ...(subject === null ? {} : { subjectPartyId: subject }),
      });
    }
    return toReceivedPerson(
      await selectReceivedPeople(tx).where('id', '=', entryId).executeTakeFirstOrThrow(),
    );
  }

  const selectTemplates = (tx: Tx) =>
    passportDb(tx)
      .selectFrom('passport.request_template')
      .select(['id', 'name', 'sections', 'documents', 'for_applicants', 'updated_at']);

  type TemplateRow = Awaited<
    ReturnType<ReturnType<typeof selectTemplates>['executeTakeFirstOrThrow']>
  >;

  const toTemplate = (row: TemplateRow): RequestTemplate => ({
    id: row.id,
    name: row.name,
    sections: knownSections(row.sections),
    documents: askedDocuments(row.documents),
    forApplicants: row.for_applicants,
    updatedAt: iso(row.updated_at),
  });

  const listRequestTemplates = async ({ tx }: { tx: Tx }) => ({
    templates: (await selectTemplates(tx).orderBy('name').execute()).map(toTemplate),
  });

  async function readTemplate(tx: Tx, templateId: string): Promise<RequestTemplate> {
    const row = await selectTemplates(tx).where('id', '=', templateId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return toTemplate(row);
  }

  async function refuseTemplateTaken(tx: Tx, name: string, except?: string): Promise<void> {
    let query = passportDb(tx)
      .selectFrom('passport.request_template')
      .select('id')
      .where((eb) =>
        eb(eb.fn<string>('lower', ['name']), '=', eb.fn<string>('lower', [eb.val(name)])),
      );
    if (except !== undefined) query = query.where('id', '<>', except);
    if ((await query.executeTakeFirst()) !== undefined) {
      throw deps.refuse(409, passportRefusals.templateTaken);
    }
  }

  const templateValues = (body: RequestTemplateInput) => ({
    name: body.name,
    sections: [...body.sections],
    documents: JSON.stringify(body.documents),
    for_applicants: body.forApplicants,
  });

  /** Only one set is offered to applicants, so the last one steps aside for the next. */
  async function takeOverForApplicants(
    tx: Tx,
    context: Args<unknown>['context'],
    body: RequestTemplateInput,
    templateId?: string,
  ): Promise<void> {
    if (!body.forApplicants) return;
    let last = passportDb(tx)
      .updateTable('passport.request_template')
      .set({ for_applicants: false, updated_by: context.membership.id })
      .where('for_applicants', '=', true);
    if (templateId !== undefined) last = last.where('id', '<>', templateId);
    for (const { id } of await last.returning('id').execute()) {
      await context.audit.record({
        action: 'passport.request_template.changed',
        entityId: id,
        changes: { 'passport.request_template.for_applicants': { before: true, after: false } },
      });
    }
  }

  async function addRequestTemplate({
    tx,
    context,
    input,
  }: Args<{ body: RequestTemplateInput }>): Promise<RequestTemplate> {
    await refuseTemplateTaken(tx, input.body.name);
    await takeOverForApplicants(tx, context, input.body);
    const by = context.membership.id;
    const { id } = await passportDb(tx)
      .insertInto('passport.request_template')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...templateValues(input.body),
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'passport.request_template.added',
      entityId: id,
      changes: { 'passport.request_template.name': { after: input.body.name } },
    });
    return readTemplate(tx, id);
  }

  const askedInWords: Record<string, (asked: RequestTemplate | RequestTemplateInput) => string> = {
    'passport.request_template.sections': ({ sections }) =>
      knownSections(sections)
        .map((section) => profileSectionLabels[section])
        .join('; '),
    'passport.request_template.documents': ({ documents }) =>
      documents.map(({ name, needed }) => (needed ? `${name} (needed)` : name)).join('; '),
  };

  async function updateRequestTemplate({
    tx,
    context,
    input,
  }: Args<TemplateParams & { body: RequestTemplateInput }>): Promise<RequestTemplate> {
    const { templateId } = input.params;
    const found = await selectTemplates(tx)
      .where('id', '=', templateId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    await refuseTemplateTaken(tx, input.body.name, templateId);
    await takeOverForApplicants(tx, context, input.body, templateId);
    const comparable = (template: RequestTemplate | RequestTemplateInput) => ({
      name: template.name,
      sections: knownSections(template.sections).join(' '),
      documents: JSON.stringify(askedDocuments(template.documents)),
      for_applicants: template.forApplicants,
    });
    const before = toTemplate(found);
    const changes = changesBetween(
      'passport.request_template',
      comparable(before),
      comparable(input.body),
      ['name', 'for_applicants'],
    );
    // What it asked for, in words: the lists themselves are codes.
    for (const [field, asksFor] of Object.entries(askedInWords)) {
      if (field in changes)
        changes[field] = { before: asksFor(before), after: asksFor(input.body) };
    }
    if (Object.keys(changes).length > 0) {
      await passportDb(tx)
        .updateTable('passport.request_template')
        .set({ ...templateValues(input.body), updated_by: context.membership.id })
        .where('id', '=', templateId)
        .execute();
      await context.audit.record({
        action: 'passport.request_template.changed',
        entityId: templateId,
        changes,
      });
    }
    return readTemplate(tx, templateId);
  }

  async function removeRequestTemplate({
    tx,
    context,
    input,
  }: Args<TemplateParams>): Promise<undefined> {
    const { templateId } = input.params;
    const gone = await passportDb(tx)
      .deleteFrom('passport.request_template')
      .where('id', '=', templateId)
      .returning('id')
      .executeTakeFirst();
    if (gone === undefined) throw deps.notFound();
    await context.audit.record({
      action: 'passport.request_template.removed',
      entityId: templateId,
    });
  }

  /** The latest request for an application, and the set of questions a new one would start from. */
  async function forApplication(tx: Tx, applicationId: string) {
    const about = await deps.applicationForProfile(tx, applicationId);
    if (about === null) return null;
    const latest = await selectRequests(tx)
      .select(['r.sections', 'r.documents', 'r.opened_at'])
      .where('r.application_id', '=', applicationId)
      .orderBy('r.created_at', 'desc')
      .orderBy('r.id')
      .limit(1)
      .executeTakeFirst();
    const template = await selectTemplates(tx)
      .where('for_applicants', '=', true)
      .executeTakeFirst();
    return { about, latest, template: template === undefined ? null : toTemplate(template) };
  }

  async function getApplicantShare({
    tx,
    input,
  }: Args<ApplicationParams>): Promise<ApplicantShare> {
    const found = await forApplication(tx, input.params.applicationId);
    const latest =
      found?.latest === undefined
        ? null
        : {
            row: found.latest,
            ...toSummary(found.latest, await deps.today(tx), new Map(), null),
          };
    const open = latest?.status === 'open';
    const asked = open
      ? { sections: latest.row.sections, documents: latest.row.documents }
      : (found?.template ?? { sections: [], documents: [] });
    return {
      offered: open || (found !== null && found.template !== null),
      sections: knownSections(asked.sections),
      documents: askedDocuments(asked.documents),
      state: latest?.status ?? 'none',
      opened: latest !== null && latest.row.opened_at !== null,
      closesOn: open ? latest.closesOn : null,
    };
  }

  /**
   * A code for the applicant's own application. It is for the request that
   * is open, whoever made it, or for a new one from the set of questions the
   * funder offers.
   */
  async function makeApplicantCode({
    tx,
    context,
    input,
  }: Args<ApplicationParams>): Promise<ApplicantCode> {
    const { applicationId } = input.params;
    const found = await forApplication(tx, applicationId);
    if (found === null) throw deps.refuse(409, passportRefusals.notOffered);
    const today = await deps.today(tx);
    const { about, latest, template } = found;
    const open = latest !== undefined && latest.status === 'open' && latest.closes_on >= today;
    if (open) {
      if (latest.opened_at !== null) throw deps.refuse(409, passportRefusals.alreadyOpened);
      return {
        code: await newRequestCode(tx, context, latest.id),
        closesOn: latest.closes_on,
      };
    }
    if (template === null) throw deps.refuse(409, passportRefusals.notOffered);
    const closesOn = await closing(tx, null);
    const id = await insertRequest(tx, context.membership.id, {
      organisationId: about.organisationId,
      applicationId,
      purpose: about.title.slice(0, 200).trimEnd(),
      sections: template.sections,
      documents: template.documents,
      closesOn,
      askedFrom: null,
    });
    await context.audit.record({
      action: 'passport.profile_request.made',
      entityId: id,
      changes: { 'passport.profile_request.organisation_id': { after: about.organisationId } },
    });
    return { code: await newRequestCode(tx, context, id), closesOn };
  }

  return {
    getApplicantShare,
    makeApplicantCode,
    makeRequest,
    listRequests,
    getRequest,
    makeCode,
    cancelRequest,
    getReceivedProfile,
    askAgain,
    linkReceivedPerson,
    listRequestTemplates,
    addRequestTemplate,
    updateRequestTemplate,
    removeRequestTemplate,
    readRequest,
    readTemplate,
  };
}
