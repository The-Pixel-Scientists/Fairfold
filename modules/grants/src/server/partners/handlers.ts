// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Partners and collaborators (#195), matched with their contracts in
// apps/api/src/modules.ts. The applying organisation leads; each partner is
// another organisation, a person, or an organisation with a contact person.
// Changes are audited with ids, keys and amounts. What a note said before is
// kept with them, for the application's own history alone (ADR 0141).

import { currencyOf } from '@pixel-scientists/domain/platform';
import { organisationNames, partiesGone, peopleByIds } from '@pixel-scientists/party/server';

import { applicantNames, applicantParty } from '../applicants.ts';
import { partnerMessages } from '../../contracts/index.ts';
import type {
  Partner,
  PartnerChange,
  PartnerInput,
  PartnerList,
  Partnerships,
  PartnershipsQuery,
} from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import { withdrawnOffers } from '../award/status.ts';
import { applicationCurrency } from '../currency.ts';
import type { MessageDependencies } from '../messages/context.ts';
import type { NoteArgs } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type PartnerTables = {
  'grants.application_partner': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    organisation_id: string | null;
    person_id: string | null;
    role: string;
    share_minor: string | null;
    note: string;
    created_by: string;
    created_at: Generated<Date>;
    updated_by: string;
    updated_at: Generated<Date>;
  };
  'grants.application': {
    id: string;
    organisation_id: string | null;
    applicant_person_id: string;
    round_id: string;
    status: string;
  };
  'grants.round': { id: string; title: string; currency: string; programme_id: string };
  'grants.programme': { id: string; title: string };
  'grants.decision': {
    application_id: string;
    outcome: string;
    amount_minor: string | null;
    released_at: Date | null;
  };
};

const partnerDb = (tx: Tx) => tx.$extendTables<PartnerTables>();

// The audited fields, by their classified column ids.
const PARTNER = 'grants.application_partner.id';
const ORGANISATION = 'grants.application_partner.organisation_id';
const PERSON = 'grants.application_partner.person_id';
const ROLE = 'grants.application_partner.role';
const SHARE = 'grants.application_partner.share_minor';
const NOTE = 'grants.application_partner.note';

type Submission = { params: { submissionId: string } };
type OnePartner = { params: { submissionId: string; partnerId: string } };

const asMinor = (value: string | null) => (value === null ? null : Number(value));

export function partnerHandlers(deps: Pick<MessageDependencies, 'notFound' | 'refuse'>) {
  async function applicationOf(tx: Tx, submissionId: string, lock = false) {
    let query = partnerDb(tx)
      .selectFrom('grants.application')
      // The lead: the organisation, or the person for an individual's application (#209).
      .select((eb) => [
        'id',
        eb.fn.coalesce('organisation_id', 'applicant_person_id').as('organisation_id'),
      ])
      .where('id', '=', submissionId)
      .where('status', '<>', 'draft');
    if (lock) query = query.forNoKeyUpdate();
    const application = await query.executeTakeFirst();
    if (application === undefined) throw deps.notFound();
    return application;
  }

  const gone = partiesGone;

  /** What the partners share: nothing before an award, or once its offer is withdrawn (#1207). */
  async function awardOf(tx: Tx, applicationId: string): Promise<number | null> {
    if ((await withdrawnOffers(tx, [applicationId])).size > 0) return null;
    const decision = await partnerDb(tx)
      .selectFrom('grants.decision')
      .select('amount_minor')
      .where('application_id', '=', applicationId)
      .where('outcome', '=', 'accepted')
      .where('released_at', 'is not', null)
      .executeTakeFirst();
    return asMinor(decision?.amount_minor ?? null);
  }

  async function view(tx: Tx, application: { id: string; organisation_id: string }) {
    const rows = await partnerDb(tx)
      .selectFrom('grants.application_partner')
      .select([
        'id',
        'organisation_id',
        'person_id',
        'role',
        'share_minor',
        'note',
        'created_by',
        'created_at',
        'updated_at',
      ])
      .where('application_id', '=', application.id)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    const organisationIds = [
      application.organisation_id,
      ...rows.flatMap((row) => (row.organisation_id === null ? [] : [row.organisation_id])),
    ];
    const leadName = await applicantNames(tx, [application.organisation_id]);
    const personIds = rows.flatMap((row) => (row.person_id === null ? [] : [row.person_id]));
    const [organisations, people, members, away, awardMinor, currency] = await Promise.all([
      organisationNames(tx, organisationIds),
      peopleByIds(tx, personIds),
      namesOf(
        tx,
        rows.map((row) => row.created_by),
      ),
      gone(tx, organisationIds),
      awardOf(tx, application.id),
      applicationCurrency(tx, application.id),
    ]);
    const partners = rows.map((row): Partner => ({
      id: row.id,
      role: row.role,
      organisation:
        row.organisation_id === null
          ? null
          : {
              id: row.organisation_id,
              name: organisations.get(row.organisation_id) ?? '',
              current: !away.has(row.organisation_id),
            },
      person:
        row.person_id === null
          ? null
          : {
              id: row.person_id,
              name: people.get(row.person_id)?.name ?? '',
              current: people.get(row.person_id)?.current ?? false,
            },
      shareMinor: asMinor(row.share_minor),
      note: row.note,
      addedBy: { membershipId: row.created_by, name: members.get(row.created_by) ?? null },
      addedAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    }));
    return {
      lead: {
        id: application.organisation_id,
        name: leadName.get(application.organisation_id) ?? '',
      },
      partners,
      currency,
      sharedMinor: partners.reduce((sum, partner) => sum + (partner.shareMinor ?? 0), 0),
      awardMinor,
    } satisfies PartnerList;
  }

  const refuse = (field: string, message: string, status: 400 | 409 = 400) =>
    deps.refuse(status, message, [{ field, message }]);

  /** The parties named must be the tenant's own and current. */
  async function checkParties(tx: Tx, organisationId: string | null, personId: string | null) {
    if (
      organisationId !== null &&
      !(await organisationNames(tx, [organisationId])).has(organisationId)
    ) {
      throw refuse('body.organisationId', partnerMessages.unknownOrganisation);
    }
    if (personId !== null && !(await peopleByIds(tx, [personId])).has(personId)) {
      throw refuse('body.personId', partnerMessages.unknownPerson);
    }
    const away = await gone(
      tx,
      [organisationId, personId].flatMap((id) => (id === null ? [] : [id])),
    );
    if (organisationId !== null && away.has(organisationId)) {
      throw refuse('body.organisationId', partnerMessages.erased);
    }
    if (personId !== null && away.has(personId)) {
      throw refuse('body.personId', partnerMessages.erased);
    }
  }

  async function partnerOn(tx: Tx, applicationId: string, partnerId: string) {
    const partner = await partnerDb(tx)
      .selectFrom('grants.application_partner')
      .select(['id', 'organisation_id', 'person_id', 'role', 'share_minor', 'note'])
      .where('id', '=', partnerId)
      .where('application_id', '=', applicationId)
      .forUpdate()
      .executeTakeFirst();
    if (partner === undefined) throw deps.notFound();
    return partner;
  }

  async function listPartners({ tx, input }: NoteArgs<Submission>): Promise<PartnerList> {
    return view(tx, await applicationOf(tx, input.params.submissionId));
  }

  async function addPartner({
    tx,
    context,
    input,
  }: NoteArgs<Submission & { body: PartnerInput }>): Promise<PartnerList> {
    const application = await applicationOf(tx, input.params.submissionId, true);
    const {
      role,
      organisationId = null,
      personId = null,
      shareMinor = null,
      note = '',
    } = input.body;
    if (organisationId === application.organisation_id) {
      throw refuse('body.organisationId', partnerMessages.lead, 409);
    }
    await checkParties(tx, organisationId, personId);
    const db = partnerDb(tx);
    let twice = db
      .selectFrom('grants.application_partner')
      .select('id')
      .where('application_id', '=', application.id);
    twice =
      organisationId === null
        ? twice.where('organisation_id', 'is', null).where('person_id', '=', personId)
        : twice.where('organisation_id', '=', organisationId);
    if ((await twice.executeTakeFirst()) !== undefined) {
      throw refuse(
        organisationId === null ? 'body.personId' : 'body.organisationId',
        partnerMessages.twice,
        409,
      );
    }
    const added = await db
      .insertInto('grants.application_partner')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: application.id,
        organisation_id: organisationId,
        person_id: personId,
        role,
        share_minor: shareMinor === null ? null : String(shareMinor),
        note,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.application.partner_added',
      entityId: application.id,
      changes: {
        [PARTNER]: { after: added.id },
        [ORGANISATION]: { after: organisationId },
        [PERSON]: { after: personId },
        [ROLE]: { after: role },
        [SHARE]: { after: shareMinor },
      },
    });
    return view(tx, application);
  }

  async function changePartner({
    tx,
    context,
    input,
  }: NoteArgs<OnePartner & { body: PartnerChange }>): Promise<PartnerList> {
    const application = await applicationOf(tx, input.params.submissionId, true);
    const partner = await partnerOn(tx, application.id, input.params.partnerId);
    const { role, personId = null, shareMinor = null, note = '' } = input.body;
    if (partner.organisation_id === null && personId === null) {
      throw refuse('body.personId', partnerMessages.unknownPerson);
    }
    if (personId !== partner.person_id) await checkParties(tx, null, personId);
    await partnerDb(tx)
      .updateTable('grants.application_partner')
      .set({
        role,
        person_id: personId,
        share_minor: shareMinor === null ? null : String(shareMinor),
        note,
        updated_by: context.membership.id,
      })
      .where('id', '=', partner.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.partner_changed',
      entityId: application.id,
      changes: {
        [PARTNER]: { before: partner.id, after: partner.id },
        [PERSON]: { before: partner.person_id, after: personId },
        [ROLE]: { before: partner.role, after: role },
        [SHARE]: { before: asMinor(partner.share_minor), after: shareMinor },
      },
      ...(partner.note === note ? {} : { earlier: { [NOTE]: partner.note } }),
    });
    return view(tx, application);
  }

  async function removePartner({ tx, context, input }: NoteArgs<OnePartner>): Promise<PartnerList> {
    const application = await applicationOf(tx, input.params.submissionId, true);
    const partner = await partnerOn(tx, application.id, input.params.partnerId);
    await partnerDb(tx)
      .deleteFrom('grants.application_partner')
      .where('id', '=', partner.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.partner_removed',
      entityId: application.id,
      changes: {
        [PARTNER]: { before: partner.id },
        [ORGANISATION]: { before: partner.organisation_id },
        [PERSON]: { before: partner.person_id },
        [ROLE]: { before: partner.role },
      },
      ...(partner.note === '' ? {} : { earlier: { [NOTE]: partner.note } }),
    });
    return view(tx, application);
  }

  async function listPartnerships({
    tx,
    input,
  }: NoteArgs<{ query: PartnershipsQuery }>): Promise<Partnerships> {
    const { organisation, person } = input.query;
    let query = partnerDb(tx)
      .selectFrom('grants.application_partner as m')
      .innerJoin('grants.application as a', 'a.id', 'm.application_id')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .leftJoin('grants.decision as d', (join) =>
        join
          .onRef('d.application_id', '=', 'a.id')
          .on('d.outcome', '=', 'accepted')
          .on('d.released_at', 'is not', null),
      )
      .select([
        'm.id',
        'm.role',
        'm.share_minor',
        'a.id as application_id',
        'a.applicant_person_id',
        'a.organisation_id',
        'r.id as round_id',
        'r.title as round_title',
        'r.currency',
        'p.id as programme_id',
        'p.title as programme_title',
        'd.amount_minor',
      ])
      .where('a.status', '<>', 'draft')
      .orderBy('m.created_at', 'desc')
      .orderBy('m.id');
    if (organisation !== undefined) query = query.where('m.organisation_id', '=', organisation);
    else if (person !== undefined) query = query.where('m.person_id', '=', person);
    else return { partnerships: [] };
    const rows = await query.execute();
    const leads = await applicantNames(tx, rows.map(applicantParty));
    const takenBack = await withdrawnOffers(
      tx,
      rows.flatMap((row) => (row.amount_minor === null ? [] : [row.application_id])),
    );
    return {
      partnerships: rows.map((row) => ({
        partnerId: row.id,
        role: row.role,
        currency: currencyOf(row.currency),
        shareMinor: asMinor(row.share_minor),
        submission: {
          id: row.application_id,
          lead: { id: applicantParty(row), name: leads.get(applicantParty(row)) ?? '' },
          programme: { id: row.programme_id, title: row.programme_title },
          round: { id: row.round_id, title: row.round_title },
          awardMinor: asMinor(row.amount_minor),
          ...(takenBack.has(row.application_id) ? { offerWithdrawn: true as const } : {}),
        },
      })),
    };
  }

  return { listPartners, addPartner, changePartner, removePartner, listPartnerships };
}
