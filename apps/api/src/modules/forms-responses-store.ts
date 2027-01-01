// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms response routes' store (ADR 0016): the module's reads and writes
// as SQL on the request's transaction. Row-level security keeps every
// statement inside the caller's tenant, so a response, form or version of
// another tenant is simply not there. Inserts take `tenant_id` from
// `app.current_tenant_id()`, never from a value. The database sets ids and
// times, keeps a submitted response pinned, and refuses a staff write to
// anything but the spam mark and the follow-up. Only submitted responses are read for staff;
// a person's reads are bound to their own person id.

import { theMember, type Expression, type ExpressionBuilder } from '@pixel-scientists/db';
import type { DB, FormsResponse } from '@pixel-scientists/db/generated/forms';
import type {
  After,
  DetailRow,
  Filters,
  OwnSummary,
  ResponseStore,
  SummaryRow,
} from '@pixel-scientists/forms/server';
import type {
  FollowUpState,
  PlaceState,
  ResponseRoute,
  SpamReason,
} from '@pixel-scientists/forms/contracts';
import { personIdForUser } from '@pixel-scientists/party/server';

import type { TenantTransaction } from '../database.ts';
import { takeTurns, type LastChange } from '../routes/stale.ts';

/** A jsonb column, which pg reads as a value and takes as text. */
type Json = {
  readonly __select__: unknown;
  readonly __insert__: string;
  readonly __update__: string;
};

type Tables = Omit<DB, 'forms.response' | 'forms.form_version' | 'forms.response_note'> & {
  'forms.response': Omit<FormsResponse, 'answers'> & { answers: Json };
  'forms.form_version': Omit<DB['forms.form_version'], 'definition'> & { definition: unknown };
  /** The database sets a note's end date from its response's. */
  'forms.response_note': Omit<DB['forms.response_note'], 'retain_until'>;
  'app.tenant': { timezone: string };
};

const db = (tx: TenantTransaction) => tx.$extendTables<Tables>();

type Db = ReturnType<typeof db>;

/** `submitted_at` to the millisecond a cursor holds, so a page boundary never repeats or skips a response. */
const submitted = (eb: ExpressionBuilder<Tables, 'forms.response'>) =>
  eb.fn<Date>('date_trunc', [eb.val('milliseconds'), eb.ref('forms.response.submitted_at')]);

/** A time on the wall clock of the funder's time zone. */
const localTime = (
  eb: ExpressionBuilder<Tables, 'forms.response'>,
  time: Expression<Date | null>,
) => eb.fn<Date>('timezone', [eb.selectFrom('app.tenant').select('timezone'), time]);

const localDay = (eb: ExpressionBuilder<Tables, 'forms.response'>, time: Expression<Date | null>) =>
  eb.cast(localTime(eb, time), 'date');

/** The submitted responses of a form that match the filters. */
const matching = (d: Db, formId: string, filters: Filters) => {
  let query = d
    .selectFrom('forms.response')
    .where('forms.response.form_id', '=', formId)
    .where('forms.response.status', '=', 'submitted');
  if (filters.formVersionId !== undefined) {
    query = query.where('forms.response.form_version_id', '=', filters.formVersionId);
  }
  if (filters.submittedFrom !== undefined) {
    query = query.where('forms.response.submitted_at', '>=', filters.submittedFrom);
  }
  if (filters.submittedTo !== undefined) {
    query = query.where('forms.response.submitted_at', '<=', filters.submittedTo);
  }
  if (filters.route !== undefined) {
    query = query.where('forms.response.route', '=', filters.route);
  }
  return query;
};

const SUMMARY = [
  'forms.response.id as id',
  'forms.response.form_id as form_id',
  'forms.response.form_version_id as form_version_id',
  'forms.response.route as route',
  'forms.response.respondent_person_id as person_id',
  'forms.response.submitted_at as submitted_at',
  'forms.response.spam_reason as spam_reason',
  'forms.response.place as place',
  'forms.response.follow_up as follow_up',
  'forms.response.assigned_to as assigned_to',
  'forms.response.followed_up_at as followed_up_at',
  'forms.response.updated_at as updated_at',
] as const;

/** A response's summary, with its version's number and whether it was sent without the check. */
const summaries = (query: ReturnType<typeof matching>) =>
  query
    .innerJoin('forms.form_version as v', 'v.id', 'forms.response.form_version_id')
    .select(SUMMARY)
    .select((eb) => [
      'v.version as version',
      eb
        .and([
          eb('forms.response.route', '=', 'anonymous'),
          eb('forms.response.proof_hash', 'is', null),
        ])
        .as('without_check'),
    ]);

/** One submitted response with its version's definition and its answers as stored. */
const detail = (d: Db) =>
  summaries(d.selectFrom('forms.response').where('forms.response.status', '=', 'submitted')).select(
    ['v.definition as definition', 'forms.response.answers as answers'],
  );

type Stored = Awaited<ReturnType<ReturnType<typeof summaries>['execute']>>[number];

const toSummary = (row: Stored): SummaryRow => ({
  id: row.id,
  formId: row.form_id,
  formVersionId: row.form_version_id,
  version: row.version,
  route: row.route as ResponseRoute,
  personId: row.person_id,
  submittedAt: row.submitted_at as Date,
  sentWithoutCheck: Boolean(row.without_check),
  spamReason: row.spam_reason as SpamReason | null,
  place: row.place as PlaceState,
  followUp: row.follow_up as FollowUpState,
  assignedTo: row.assigned_to,
  followedUpAt: row.followed_up_at,
  updatedAt: row.updated_at,
});

const toDetail = (row: Stored & { definition: unknown; answers: unknown }): DetailRow => ({
  ...toSummary(row),
  definition: row.definition,
  answers: row.answers,
});

const SIGNED_IN = ['signed_in', 'both'];

/** What has no row yet: the time no change can have, so that a first choice is checked too (ADR 0089). */
const NEVER = new Date(0);

/** How often the member making the request is emailed about the form the path names. */
export const watchChange: { lastChange: LastChange } = {
  lastChange: async (tx, { formId = '' }) => {
    const row = await db(tx)
      .selectFrom('forms.form_watcher')
      .select('updated_at')
      .where('form_id', '=', formId)
      .where('membership_id', '=', theMember)
      .forUpdate()
      .executeTakeFirst();
    return row?.updated_at ?? NEVER;
  },
};

/** SQLSTATE for a change to what is kept about an erased person. */
const ERASED = '55000';

/** The rules that refuse a response while two people race for a place (migration 0458). */
const NO_ROOM: ReadonlyMap<string, 'full' | 'answered'> = new Map([
  ['response_places', 'full'],
  ['response_one_each', 'answered'],
]);

export function formsResponseStore(tx: TenantTransaction): ResponseStore {
  const d = db(tx);
  const tenant = <T extends keyof Tables>(eb: ExpressionBuilder<Tables, T>) =>
    eb.fn<string>('app.current_tenant_id', []);
  const now = <T extends keyof Tables>(eb: ExpressionBuilder<Tables, T>) => eb.fn<Date>('now', []);

  const after =
    (cursor: After | null, past: '<' | '>' = '<') =>
    (eb: ExpressionBuilder<Tables, 'forms.response'>) =>
      cursor === null
        ? eb.val(true)
        : eb.or([
            eb(submitted(eb), past, cursor.submittedAt),
            eb.and([
              eb(submitted(eb), '=', cursor.submittedAt),
              eb('forms.response.id', past, cursor.id),
            ]),
          ]);

  /** A person's submitted responses, with the form each answers. */
  const ownOf = (personId: string) =>
    d
      .selectFrom('forms.response')
      .innerJoin('forms.form as f', 'f.id', 'forms.response.form_id')
      .where('forms.response.respondent_person_id', '=', personId)
      .where('forms.response.status', '=', 'submitted');

  /** The titles of forms, by id, and whether each has a limit on its places. */
  const titles = async (formIds: readonly string[]) =>
    new Map(
      formIds.length === 0
        ? []
        : (
            await d
              .selectFrom('forms.form')
              .select(['id', 'title', 'response_limit'])
              .where('id', 'in', formIds)
              .execute()
          ).map((form) => [form.id, { title: form.title, limited: form.response_limit !== null }]),
    );

  async function readDraft(formId: string, personId: string) {
    const row = await d
      .selectFrom('forms.response')
      .innerJoin('forms.form_version as v', 'v.id', 'forms.response.form_version_id')
      .select([
        'forms.response.form_version_id as form_version_id',
        'v.definition as definition',
        'forms.response.answers as answers',
        'forms.response.updated_at as updated_at',
      ])
      .where('forms.response.form_id', '=', formId)
      .where('forms.response.respondent_person_id', '=', personId)
      .where('forms.response.status', '=', 'draft')
      .executeTakeFirst();
    return row === undefined
      ? undefined
      : {
          formVersionId: row.form_version_id,
          definition: row.definition,
          answers: row.answers,
          updatedAt: row.updated_at,
        };
  }

  /** Makes the person's draft, or a new row, a submitted response pinned to the version; the id. */
  async function submitResponse(
    formId: string,
    personId: string,
    versionId: string,
    answers: unknown,
    actor: string,
  ): Promise<string> {
    const text = JSON.stringify(answers);
    const draft = await d
      .updateTable('forms.response')
      .set({ status: 'submitted', form_version_id: versionId, answers: text, updated_by: actor })
      .where('form_id', '=', formId)
      .where('respondent_person_id', '=', personId)
      .where('status', '=', 'draft')
      .returning('id')
      .executeTakeFirst();
    if (draft !== undefined) return draft.id;
    const { id } = await d
      .insertInto('forms.response')
      .values((eb) => ({
        tenant_id: tenant(eb),
        form_id: formId,
        form_version_id: versionId,
        route: 'signed_in',
        respondent_person_id: personId,
        status: 'submitted',
        answers: text,
        created_by: actor,
        updated_by: actor,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    return id;
  }

  return {
    async form(formId) {
      const row = await d
        .selectFrom('forms.form')
        .select(['response_limit', 'follow_up'])
        .where('id', '=', formId)
        .executeTakeFirst();
      if (row === undefined) return undefined;
      const { held, waiting, given_up } = await d
        .selectFrom('forms.response')
        .select((eb) =>
          (['held', 'waiting', 'given_up'] as const).map((place) =>
            eb.fn.countAll<string>().filterWhere('place', '=', place).as(place),
          ),
        )
        .where('form_id', '=', formId)
        .where('status', '=', 'submitted')
        .where('spam_reason', 'is', null)
        .executeTakeFirstOrThrow();
      return {
        responseLimit: row.response_limit,
        followUp: row.follow_up,
        places: { held: Number(held), waiting: Number(waiting), givenUp: Number(given_up) },
      };
    },

    async list(formId, { view, followUp, place, assignedTo }, filters, cursor, limit) {
      const [past, order] =
        place === 'waiting' ? (['>', 'asc'] as const) : (['<', 'desc'] as const);
      let query = summaries(matching(d, formId, filters)).where(after(cursor, past));
      query =
        view === 'spam'
          ? query.where('forms.response.spam_reason', 'is not', null)
          : query.where('forms.response.spam_reason', 'is', null);
      if (view === 'without_check') {
        query = query
          .where('forms.response.route', '=', 'anonymous')
          .where('forms.response.proof_hash', 'is', null);
      }
      if (followUp !== undefined) query = query.where('forms.response.follow_up', '=', followUp);
      if (place !== undefined) query = query.where('forms.response.place', '=', place);
      if (assignedTo !== undefined) {
        query = query.where((eb) =>
          assignedTo === null
            ? eb('forms.response.assigned_to', 'is', null)
            : eb('forms.response.assigned_to', '=', assignedTo),
        );
      }
      const rows = await query
        .orderBy((eb) => submitted(eb), order)
        .orderBy('forms.response.id', order)
        .limit(limit)
        .execute();
      return rows.map(toSummary);
    },

    async totals(formId, filters) {
      const row = await matching(d, formId, filters)
        .select((eb) => [
          eb.fn
            .countAll<string>()
            .filterWhere('forms.response.spam_reason', 'is', null)
            .as('received'),
          eb.fn
            .countAll<string>()
            .filterWhere('forms.response.spam_reason', 'is', null)
            .filterWhere('forms.response.route', '=', 'signed_in')
            .as('signed_in'),
          eb.fn
            .countAll<string>()
            .filterWhere('forms.response.spam_reason', 'is', null)
            .filterWhere('forms.response.route', '=', 'anonymous')
            .as('anonymous'),
          eb.fn
            .countAll<string>()
            .filterWhere('forms.response.spam_reason', 'is', null)
            .filterWhere('forms.response.route', '=', 'anonymous')
            .filterWhere('forms.response.proof_hash', 'is', null)
            .as('without_check'),
          eb.fn
            .countAll<string>()
            .filterWhere('forms.response.spam_reason', 'is not', null)
            .as('spam'),
          ...(['new', 'in_hand', 'done'] as const).map((state) =>
            eb.fn
              .countAll<string>()
              .filterWhere('forms.response.spam_reason', 'is', null)
              .filterWhere('forms.response.follow_up', '=', state)
              .as(state),
          ),
        ])
        .executeTakeFirstOrThrow();
      return {
        received: Number(row.received),
        signedIn: Number(row.signed_in),
        anonymous: Number(row.anonymous),
        sentWithoutCheck: Number(row.without_check),
        spam: Number(row.spam),
        followUp: { new: Number(row.new), inHand: Number(row.in_hand), done: Number(row.done) },
      };
    },

    async span(formId, filters) {
      const row = await matching(d, formId, filters)
        .select((eb) => [
          eb
            .cast<string | null>(localDay(eb, eb.fn.min('forms.response.submitted_at')), 'text')
            .as('first'),
          eb
            .cast<string | null>(localDay(eb, eb.fn.max('forms.response.submitted_at')), 'text')
            .as('last'),
        ])
        .where('forms.response.spam_reason', 'is', null)
        .executeTakeFirstOrThrow();
      return row.first === null || row.last === null ? null : { first: row.first, last: row.last };
    },

    async trend(formId, filters, unit) {
      const rows = await matching(d, formId, filters)
        .select((eb) => [
          eb
            .cast<string>(
              eb.cast(
                eb.fn('date_trunc', [
                  eb.val(unit),
                  localTime(eb, eb.ref('forms.response.submitted_at')),
                ]),
                'date',
              ),
              'text',
            )
            .as('from'),
          eb.fn.countAll<string>().as('received'),
        ])
        .where('forms.response.spam_reason', 'is', null)
        .groupBy('from')
        .execute();
      return new Map(rows.map((row) => [row.from, Number(row.received)]));
    },

    async received(formId, filters, limit) {
      const rows = await summaries(matching(d, formId, filters))
        .select(['v.definition as definition', 'forms.response.answers as answers'])
        .where('forms.response.spam_reason', 'is', null)
        .orderBy((eb) => submitted(eb), 'desc')
        .orderBy('forms.response.id', 'desc')
        .limit(limit)
        .execute();
      return rows.map(toDetail);
    },

    async find(responseId, lock = false) {
      if (lock) {
        await d
          .selectFrom('forms.response')
          .select('id')
          .where('id', '=', responseId)
          .forUpdate()
          .execute();
      }
      const row = await detail(d).where('forms.response.id', '=', responseId).executeTakeFirst();
      return row === undefined ? undefined : toDetail(row);
    },

    async findByToken(tokenHash) {
      const row = await detail(d)
        .innerJoin('forms.respondent_token as t', 't.response_id', 'forms.response.id')
        .where('t.token_hash', '=', tokenHash)
        .where('t.revoked_at', 'is', null)
        .where((eb) => eb('t.expires_at', '>', eb.fn<Date>('now', [])))
        .executeTakeFirst();
      return row === undefined ? undefined : toDetail(row);
    },

    async setSpam(responseId, reason, actor) {
      await d
        .updateTable('forms.response')
        .set({
          spam_reason: reason,
          spam_marked_by: reason === null ? null : actor,
          updated_by: actor,
        })
        .where('id', '=', responseId)
        .where('status', '=', 'submitted')
        .executeTakeFirstOrThrow();
    },

    async setFollowUp(responseId, { followUp, assignedTo }, actor) {
      const row = await d
        .updateTable('forms.response')
        .set({
          follow_up: followUp,
          assigned_to: assignedTo,
          followed_up_by: actor,
          updated_by: actor,
        })
        .where('id', '=', responseId)
        .where('status', '=', 'submitted')
        .returning('followed_up_at')
        .executeTakeFirstOrThrow();
      return row.followed_up_at as Date;
    },

    async setPlace(responseId, place, actor) {
      try {
        await d
          .updateTable('forms.response')
          .set({ place, updated_by: actor })
          .where('id', '=', responseId)
          .where('status', '=', 'submitted')
          .executeTakeFirstOrThrow();
        return 'ok';
      } catch (error) {
        // The transaction is over; the handler answers with why.
        const refused = NO_ROOM.get(String((error as { constraint?: unknown }).constraint));
        if (refused !== undefined) return refused;
        throw error;
      }
    },

    async freePlaces() {
      const rows = await d
        .selectFrom('forms.form as f')
        .innerJoin('forms.response as r', 'r.form_id', 'f.id')
        .select((eb) => [
          'f.id',
          'f.response_limit',
          eb.fn.countAll<string>().filterWhere('r.place', '=', 'held').as('held'),
          eb.fn.countAll<string>().filterWhere('r.place', '=', 'waiting').as('waiting'),
        ])
        .where('f.response_limit', 'is not', null)
        .where('f.archived_at', 'is', null)
        .where('r.status', '=', 'submitted')
        .where('r.spam_reason', 'is', null)
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('forms.response as w')
              .select('w.id')
              .whereRef('w.form_id', '=', 'f.id')
              .where('w.place', '=', 'waiting')
              .where('w.spam_reason', 'is', null),
          ),
        )
        .groupBy(['f.id', 'f.response_limit'])
        .execute();
      return rows.flatMap((row) => {
        const places = Math.min((row.response_limit ?? 0) - Number(row.held), Number(row.waiting));
        return places > 0 ? [{ formId: row.id, places }] : [];
      });
    },

    async waiting(membershipId) {
      const rows = await d
        .selectFrom('forms.response as r')
        .innerJoin('forms.form as f', 'f.id', 'r.form_id')
        .select((eb) => [
          'r.form_id',
          eb.fn.countAll<string>().filterWhere('r.assigned_to', '=', membershipId).as('mine'),
          eb.fn.countAll<string>().filterWhere('r.assigned_to', 'is', null).as('nobodys'),
        ])
        .where('f.follow_up', '=', true)
        .where('f.archived_at', 'is', null)
        .where('r.status', '=', 'submitted')
        .where('r.spam_reason', 'is', null)
        .where('r.follow_up', '<>', 'done')
        .groupBy('r.form_id')
        .execute();
      return rows.map((row) => ({
        formId: row.form_id,
        mine: Number(row.mine),
        nobodys: Number(row.nobodys),
      }));
    },

    async notes(responseId) {
      const rows = await d
        .selectFrom('forms.response_note')
        .select(['id', 'body', 'author_id', 'created_at'])
        .where('response_id', '=', responseId)
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        body: row.body,
        authorId: row.author_id,
        createdAt: row.created_at,
      }));
    },

    async addNote(responseId, body, actor) {
      try {
        const { id } = await d
          .insertInto('forms.response_note')
          .values((eb) => ({
            tenant_id: tenant(eb),
            response_id: responseId,
            body,
            author_id: actor,
          }))
          .returning('id')
          .executeTakeFirstOrThrow();
        return id;
      } catch (error) {
        if ((error as { code?: unknown }).code === ERASED) return null;
        throw error;
      }
    },

    async watch(formId, membershipId) {
      const row = await d
        .selectFrom('forms.form_watcher')
        .select(['how_often', 'updated_at'])
        .where('form_id', '=', formId)
        .where('membership_id', '=', membershipId)
        .executeTakeFirst();
      return {
        howOften: (row?.how_often as 'soon' | 'daily' | undefined) ?? null,
        updatedAt: row?.updated_at ?? NEVER,
      };
    },

    async setWatch(formId, membershipId, howOften) {
      if (howOften === null) {
        await d
          .deleteFrom('forms.form_watcher')
          .where('form_id', '=', formId)
          .where('membership_id', '=', membershipId)
          .execute();
        return;
      }
      await d
        .insertInto('forms.form_watcher')
        .values((eb) => ({
          tenant_id: tenant(eb),
          form_id: formId,
          membership_id: membershipId,
          how_often: howOften,
        }))
        .onConflict((conflict) =>
          conflict
            .columns(['tenant_id', 'form_id', 'membership_id'])
            .doUpdateSet({ how_often: howOften }),
        )
        .execute();
    },

    personFor: (userId) => personIdForUser(tx, userId),

    async openForm(formId) {
      const form = await d
        .selectFrom('forms.form')
        .select(['id', 'title', 'description', 'closes_at', 'closed_message'])
        .select(['response_limit', 'waiting_list', 'one_each', 'send_receipt'])
        .select((eb) => [
          eb.and([eb('closes_at', 'is not', null), eb('closes_at', '<=', now(eb))]).as('closed'),
          eb
            .selectFrom('forms.response as r')
            .select((count) => count.fn.countAll<string>().as('taken'))
            .whereRef('r.form_id', '=', 'forms.form.id')
            .where('r.status', '=', 'submitted')
            .where('r.spam_reason', 'is', null)
            .where('r.place', '=', 'held')
            .as('taken'),
          eb
            .exists(
              eb
                .selectFrom('forms.response as r')
                .select('r.id')
                .whereRef('r.form_id', '=', 'forms.form.id')
                .where('r.place', '=', 'waiting')
                .where('r.spam_reason', 'is', null),
            )
            .as('queue'),
        ])
        .where('id', '=', formId)
        .where('respondents', 'in', SIGNED_IN)
        .where('archived_at', 'is', null)
        .where((eb) => eb.or([eb('opens_at', 'is', null), eb('opens_at', '<=', now(eb))]))
        .executeTakeFirst();
      if (form === undefined) return undefined;
      const version = await d
        .selectFrom('forms.form_version')
        .select(['id', 'respondents', 'definition'])
        .where('form_id', '=', formId)
        .where('status', '=', 'published')
        .orderBy('version', 'desc')
        .limit(1)
        .executeTakeFirst();
      if (version === undefined || !SIGNED_IN.includes(version.respondents ?? '')) return undefined;
      const full = form.response_limit !== null && Number(form.taken) >= form.response_limit;
      const waits = form.waiting_list && (full || Boolean(form.queue));
      return {
        id: form.id,
        title: form.title,
        description: form.description,
        closesAt: form.closes_at,
        closedMessage: form.closed_message,
        state: form.closed ? 'closed' : full && !waits ? 'full' : 'open',
        waitingList: waits,
        oneEach: form.one_each,
        sendReceipt: form.send_receipt,
        formVersionId: version.id,
        definition: version.definition,
      };
    },

    async signedInVersion(formId, versionId) {
      return d
        .selectFrom('forms.form_version')
        .select(['id', 'definition'])
        .where('id', '=', versionId)
        .where('form_id', '=', formId)
        .where('status', '=', 'published')
        .where('respondents', 'in', SIGNED_IN)
        .executeTakeFirst();
    },

    draft: readDraft,

    async lockDraft(formId, personId) {
      // With no draft yet there is no row to hold, and two first saves would both find none.
      await takeTurns(tx, `forms.draft:${formId}:${personId}`);
      const row = await d
        .selectFrom('forms.response')
        .select('updated_at')
        .where('form_id', '=', formId)
        .where('respondent_person_id', '=', personId)
        .where('status', '=', 'draft')
        .forUpdate()
        .executeTakeFirst();
      return row?.updated_at ?? null;
    },

    async saveDraft(formId, personId, versionId, answers, actor) {
      await d
        .insertInto('forms.response')
        .values((eb) => ({
          tenant_id: tenant(eb),
          form_id: formId,
          form_version_id: versionId,
          route: 'signed_in',
          respondent_person_id: personId,
          status: 'draft',
          answers: JSON.stringify(answers),
          created_by: actor,
          updated_by: actor,
        }))
        .onConflict((conflict) =>
          conflict
            .columns(['tenant_id', 'form_id', 'respondent_person_id'])
            .where('status', '=', 'draft')
            .doUpdateSet((eb) => ({
              form_version_id: eb.ref('excluded.form_version_id'),
              answers: eb.ref('excluded.answers'),
              updated_by: actor,
            })),
        )
        .execute();
      const saved = await readDraft(formId, personId);
      if (saved === undefined) throw new Error('A saved draft was not found.');
      return saved;
    },

    async answered(formId, personId) {
      const row = await d
        .selectFrom('forms.response')
        .select('id')
        .where('form_id', '=', formId)
        .where('respondent_person_id', '=', personId)
        .where('status', '=', 'submitted')
        .where('spam_reason', 'is', null)
        .where('place', '<>', 'given_up')
        .orderBy('submitted_at', 'desc')
        .limit(1)
        .executeTakeFirst();
      return row?.id ?? null;
    },

    async submit(...response) {
      try {
        return { code: 'ok', responseId: await submitResponse(...response) };
      } catch (error) {
        // The transaction is over either way; the handler answers with why.
        const code = NO_ROOM.get(String((error as { constraint?: unknown }).constraint));
        if (code !== undefined) return { code };
        throw error;
      }
    },

    async receipt(responseId, personId) {
      const row = await ownOf(personId)
        .select([
          'forms.response.id as id',
          'forms.response.submitted_at as submitted_at',
          'f.confirmation_message as confirmation_message',
          'f.send_receipt as send_receipt',
          'forms.response.place as place',
        ])
        .where('forms.response.id', '=', responseId)
        .executeTakeFirst();
      return row === undefined
        ? undefined
        : {
            responseId: row.id,
            submittedAt: row.submitted_at as Date,
            confirmationMessage: row.confirmation_message,
            place: row.place as PlaceState,
            emailed: row.send_receipt,
          };
    },

    async own(personId, cursor, limit) {
      const rows = await d
        .selectFrom('forms.response')
        .select([
          'forms.response.id as id',
          'forms.response.form_id as form_id',
          'forms.response.submitted_at as submitted_at',
          'forms.response.place as place',
        ])
        .where('forms.response.respondent_person_id', '=', personId)
        .where('forms.response.status', '=', 'submitted')
        .where(after(cursor))
        .orderBy((eb) => submitted(eb), 'desc')
        .orderBy('forms.response.id', 'desc')
        .limit(limit)
        .execute();
      const names = await titles(rows.map((row) => row.form_id));
      return rows.map((row): OwnSummary => ({
        id: row.id,
        formId: row.form_id,
        formTitle: names.get(row.form_id)?.title ?? '',
        submittedAt: row.submitted_at as Date,
        place: names.get(row.form_id)?.limited === true ? (row.place as PlaceState) : null,
      }));
    },

    async ownOne(responseId, personId) {
      const row = await ownOf(personId)
        .innerJoin('forms.form_version as v', 'v.id', 'forms.response.form_version_id')
        .select([
          'forms.response.id as id',
          'forms.response.form_id as form_id',
          'f.title as title',
          'f.response_limit as response_limit',
          'forms.response.place as place',
          'forms.response.submitted_at as submitted_at',
          'forms.response.form_version_id as form_version_id',
          'v.definition as definition',
          'forms.response.answers as answers',
        ])
        .where('forms.response.id', '=', responseId)
        .executeTakeFirst();
      return row === undefined
        ? undefined
        : {
            id: row.id,
            formId: row.form_id,
            formTitle: row.title,
            submittedAt: row.submitted_at as Date,
            place: row.response_limit === null ? null : (row.place as PlaceState),
            formVersionId: row.form_version_id,
            definition: row.definition,
            answers: row.answers,
          };
    },
  };
}
