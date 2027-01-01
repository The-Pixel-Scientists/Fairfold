// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Funders the organisation might ask, and the people it talks to there. What
// it has asked each for and got is added up from its own bids, in the
// workspace's own currency. Suggestions come from the Funding Map's open
// data: funders that have paid for work like theirs, where they work.

import {
  finderMessages,
  type Contact,
  type ContactInput,
  type ContactSeat,
  type Funder,
  type FunderInput,
  type FunderList,
  type FunderNames,
  type FundersQuery,
  type FunderSummary,
  type FunderUpdate,
  type OrganisationBids,
  type SuggestionList,
} from '../contracts/index.ts';
import { bidRows, summaries } from './bid-rows.ts';
import {
  blank,
  changesBetween,
  containing,
  earlierWords,
  fieldProblem,
  finderDb,
  moneyIn,
  iso,
  num,
  takenBy,
  type Args,
  type FinderDependencies,
  type Reading,
  type Tx,
} from './context.ts';
import { fundsOf } from './funds.ts';
import { decodeCursor, PAGE_SIZE, toPage } from './page.ts';
import { readSettings } from './setup.ts';

/** How far back a suggestion looks, and how many it gives. */
const SUGGEST_YEARS = 4;
const SUGGESTIONS = 40;

/** How many bids an organisation's page in CRM shows. */
const BIDS_IN_CRM = 5;

export function funderHandlers(deps: FinderDependencies) {
  const problem = fieldProblem(deps);

  const naming = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      const taken = takenBy(error);
      const message =
        taken === 'funder_name'
          ? finderMessages.nameTaken
          : taken === 'funder_tenant_id_open_funder_id_key'
            ? finderMessages.funderTaken
            : null;
      if (message === null) throw error;
      throw deps.refuse(409, message, [{ field: 'body.name', message }]);
    }
  };

  const rowsOf = (tx: Tx, today: string) =>
    finderDb(tx)
      .selectFrom('finder.funder as r')
      .leftJoinLateral(
        (eb) =>
          eb
            .selectFrom('finder.bid as b')
            .select((of) => [
              of.fn
                .countAll<string>()
                .filterWhere('b.state', 'in', ['preparing', 'sent'])
                .as('open_bids'),
              of.fn.countAll<string>().filterWhere('b.state', '=', 'won').as('won'),
              of.fn.countAll<string>().filterWhere('b.state', '=', 'lost').as('lost'),
            ])
            .whereRef('b.funder_id', '=', 'r.id')
            .as('t'),
        (join) => join.onTrue(),
      )
      .select((eb) => [
        'r.id',
        'r.name',
        'r.website',
        'r.about',
        'r.updated_at',
        'r.open_funder_id',
        'r.organisation_id',
        'r.owner_id',
        'r.archived_at',
        't.open_bids',
        't.won',
        't.lost',
        eb
          .selectFrom('finder.fund as f')
          .select((of) => of.fn.countAll<string>().as('funds'))
          .whereRef('f.funder_id', '=', 'r.id')
          .where('f.archived_at', 'is', null)
          .where((of) => {
            const day = of.cast<Date>(of.val(today), 'date');
            return of.and([
              of.or([of('f.opens_on', 'is', null), of('f.opens_on', '<=', day)]),
              of.or([of('f.closes_on', 'is', null), of('f.closes_on', '>=', day)]),
            ]);
          })
          .as('open_funds'),
      ]);
  type Row = Awaited<ReturnType<ReturnType<typeof rowsOf>['execute']>>[number];

  /** What each funder has given, in the workspace's own currency. */
  const wonFrom = async (tx: Tx, funderIds: readonly string[]) => {
    const { currency, minor, missingRates } = await moneyIn(deps, tx);
    const won = new Map<string, number>();
    const rows =
      funderIds.length === 0
        ? []
        : await finderDb(tx)
            .selectFrom('finder.bid')
            .select((eb) => [
              'funder_id',
              'currency',
              eb.fn.sum<string>('awarded_minor').as('awarded'),
            ])
            .where('funder_id', 'in', funderIds)
            .groupBy(['funder_id', 'currency'])
            .execute();
    for (const row of rows) {
      won.set(row.funder_id, (won.get(row.funder_id) ?? 0) + minor(row.awarded, row.currency));
    }
    return { currency, missingRates: missingRates(), won };
  };

  const summaryOf =
    (names: ReadonlyMap<string, string | null>, won: ReadonlyMap<string, number>) =>
    (row: Row): FunderSummary => ({
      id: row.id,
      name: row.name,
      owner:
        row.owner_id === null ? null : { id: row.owner_id, name: names.get(row.owner_id) ?? null },
      archived: row.archived_at !== null,
      openFunds: num(row.open_funds),
      openBids: num(row.open_bids),
      won: num(row.won),
      lost: num(row.lost),
      wonMinor: won.get(row.id) ?? 0,
    });

  const contactsOf = async (tx: Tx, funderId: string): Promise<Contact[]> => {
    const rows = await finderDb(tx)
      .selectFrom('finder.funder_contact')
      .select(['id', 'person_id', 'role', 'is_main', 'updated_at'])
      .where('funder_id', '=', funderId)
      .orderBy('is_main', 'desc')
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    const people = await deps.people(
      tx,
      rows.map((row) => row.person_id),
    );
    return rows.map((row) => ({
      id: row.id,
      personId: row.person_id,
      name: people.get(row.person_id)?.name ?? null,
      role: row.role,
      isMain: row.is_main,
      updatedAt: iso(row.updated_at),
    }));
  };

  const organisationOf = async (tx: Tx, id: string | null) => {
    if (id === null) return null;
    const name = (await deps.organisations(tx, [id])).get(id);
    return name === undefined ? null : { id, name };
  };

  const readFunder = async (tx: Tx, funderId: string): Promise<Funder> => {
    const row = await rowsOf(tx, await deps.today(tx))
      .where('r.id', '=', funderId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const names = await deps.members(tx, row.owner_id === null ? [] : [row.owner_id]);
    const bids = await bidRows(tx)
      .where('b.funder_id', '=', funderId)
      .orderBy('b.created_at', 'desc')
      .limit(100)
      .execute();
    const { currency, missingRates, won } = await wonFrom(tx, [funderId]);
    return {
      ...summaryOf(names, won)(row),
      updatedAt: iso(row.updated_at),
      currency,
      missingRates,
      website: row.website,
      about: row.about,
      openFunderId: row.open_funder_id,
      organisation: await organisationOf(tx, row.organisation_id),
      contacts: await contactsOf(tx, funderId),
      funds: await fundsOf(tx, deps, funderId),
      bids: await summaries(tx, deps, bids),
    };
  };

  /** The columns to write, once the owner and the funder on the map are known to be there. */
  const columnsOf = async (tx: Tx, body: FunderInput, ownerNow: string | null) => {
    const { name, website, about, ownerId, openFunderId, organisationId } = body;
    if (ownerId !== null && ownerId !== ownerNow && !(await deps.owners(tx)).includes(ownerId)) {
      throw problem('ownerId', finderMessages.owner);
    }
    return {
      name,
      website: blank(website),
      about: blank(about),
      owner_id: ownerId,
      open_funder_id: openFunderId,
      organisation_id: organisationId,
    };
  };
  const checkOpenFunder = async (tx: Tx, openFunderId: string | null, now: string | null) => {
    if (openFunderId === null || openFunderId === now) return;
    const data = await deps.openData(tx);
    if (data === null || !(await data.known(openFunderId))) {
      throw problem('openFunderId', finderMessages.funder);
    }
  };

  const checkOrganisation = async (tx: Tx, id: string | null, now: string | null) => {
    if (id === null || id === now) return;
    if ((await organisationOf(tx, id)) === null) {
      throw problem('organisationId', finderMessages.organisation);
    }
  };

  /** Makes room for a new main contact, as a funder has one. */
  const onlyMain = async (tx: Tx, funderId: string, by: string) =>
    finderDb(tx)
      .updateTable('finder.funder_contact')
      .set({ is_main: false, updated_by: by })
      .where('funder_id', '=', funderId)
      .where('is_main', '=', true)
      .execute();

  const findContact = async (tx: Tx, funderId: string, contactId: string) => {
    const found = await finderDb(tx)
      .selectFrom('finder.funder_contact')
      .select(['id', 'role', 'is_main'])
      .where('id', '=', contactId)
      .where('funder_id', '=', funderId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    return found;
  };

  return {
    readFunder,

    listFunders: async ({ tx, input }: Args<{ query: FundersQuery }>): Promise<FunderList> => {
      const { search, archived, cursor } = input.query;
      const offset = decodeCursor(cursor);
      if (offset === null) throw problem('cursor', finderMessages.choice);
      let matching = rowsOf(tx, await deps.today(tx)).where(
        'r.archived_at',
        archived === 'true' ? 'is not' : 'is',
        null,
      );
      if (search !== undefined && search !== '') {
        matching = matching.where('r.name', '~*', containing(search));
      }
      const { total } = await matching
        .clearSelect()
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow();
      const rows = await matching
        .orderBy('r.name')
        .orderBy('r.id')
        .offset(offset)
        .limit(PAGE_SIZE + 1)
        .execute();
      const names = await deps.members(tx, [
        ...new Set(rows.flatMap((row) => (row.owner_id === null ? [] : [row.owner_id]))),
      ]);
      const { currency, missingRates, won } = await wonFrom(
        tx,
        rows.map(({ id }) => id),
      );
      return {
        ...toPage(rows.map(summaryOf(names, won)), offset),
        total: num(total),
        currency,
        missingRates,
      };
    },

    listFunderNames: async ({ tx }: Reading): Promise<FunderNames> => {
      const funders = await finderDb(tx)
        .selectFrom('finder.funder')
        .select(['id', 'name'])
        .where('archived_at', 'is', null)
        .orderBy('name')
        .execute();
      const funds = await finderDb(tx)
        .selectFrom('finder.fund')
        .select(['id', 'name', 'funder_id'])
        .where('archived_at', 'is', null)
        .orderBy('name')
        .execute();
      return {
        funders: funders.map((funder) => ({
          ...funder,
          funds: funds
            .filter((fund) => fund.funder_id === funder.id)
            .map(({ id, name }) => ({ id, name })),
        })),
      };
    },

    listSuggestions: async ({ tx }: Reading): Promise<SuggestionList> => {
      const { lookingFor, lookingIn } = await readSettings(tx);
      const { currency } = await deps.books(tx);
      const today = await deps.today(tx);
      const since = `${String(Number(today.slice(0, 4)) - SUGGEST_YEARS)}${today.slice(4, 8)}01`;
      const data = await deps.openData(tx);
      const found =
        data === null || lookingFor.length === 0
          ? []
          : await data.suggest({
              words: lookingFor,
              places: lookingIn,
              since,
              currency,
              limit: SUGGESTIONS,
            });
      const ours =
        found.length === 0
          ? []
          : await finderDb(tx)
              .selectFrom('finder.funder')
              .select(['id', 'open_funder_id'])
              .where(
                'open_funder_id',
                'in',
                found.map(({ funderId }) => funderId),
              )
              .execute();
      const held = new Map(ours.map((row) => [row.open_funder_id, row.id]));
      return {
        mapOn: data !== null,
        lookingFor: [...lookingFor],
        lookingIn: [...lookingIn],
        since,
        currency,
        suggestions: found.map(({ funderId, ...rest }) => ({
          ...rest,
          openFunderId: funderId,
          funderId: held.get(funderId) ?? null,
        })),
      };
    },

    getFunder: ({ tx, input }: Args<{ params: { funderId: string } }>) =>
      readFunder(tx, input.params.funderId),

    getOrganisationBids: async ({
      tx,
      input,
    }: Args<{ params: { organisationId: string } }>): Promise<OrganisationBids> => {
      const rows = await rowsOf(tx, await deps.today(tx))
        .where('r.organisation_id', '=', input.params.organisationId)
        .orderBy('r.name')
        .orderBy('r.id')
        .execute();
      if (rows.length === 0) throw deps.notFound();
      const ids = rows.map(({ id }) => id);
      const { currency, missingRates, won } = await wonFrom(tx, ids);
      const bids = await bidRows(tx)
        .where('b.funder_id', 'in', ids)
        .orderBy('b.created_at', 'desc')
        .limit(BIDS_IN_CRM)
        .execute();
      const total = (of: (row: Row) => string | number | bigint | null) =>
        rows.reduce((sum, row) => sum + num(of(row)), 0);
      return {
        funders: rows.map(({ id, name }) => ({ id, name })),
        openBids: total((row) => row.open_bids),
        won: total((row) => row.won),
        lost: total((row) => row.lost),
        wonMinor: ids.reduce((sum, id) => sum + (won.get(id) ?? 0), 0),
        currency,
        missingRates,
        bids: await summaries(tx, deps, bids),
      };
    },

    addFunder: async ({ tx, context, input }: Args<{ body: FunderInput }>): Promise<Funder> => {
      const by = context.membership.id;
      await checkOpenFunder(tx, input.body.openFunderId, null);
      await checkOrganisation(tx, input.body.organisationId, null);
      const columns = await columnsOf(tx, input.body, null);
      const { id } = await naming(() =>
        finderDb(tx)
          .insertInto('finder.funder')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            ...columns,
            created_by: by,
            updated_by: by,
          }))
          .returning('id')
          .executeTakeFirstOrThrow(),
      );
      await context.audit.record({ action: 'finder.funder.added', entityId: id });
      return readFunder(tx, id);
    },

    updateFunder: async ({
      tx,
      context,
      input,
    }: Args<{ params: { funderId: string }; body: FunderUpdate }>): Promise<Funder> => {
      const { funderId } = input.params;
      const { archived, ...body } = input.body;
      const before = await finderDb(tx)
        .selectFrom('finder.funder')
        .select([
          'name',
          'website',
          'about',
          'owner_id',
          'open_funder_id',
          'organisation_id',
          'archived_at',
        ])
        .where('id', '=', funderId)
        .forUpdate()
        .executeTakeFirst();
      if (before === undefined) throw deps.notFound();
      await checkOpenFunder(tx, body.openFunderId, before.open_funder_id);
      await checkOrganisation(tx, body.organisationId, before.organisation_id);
      const after = await columnsOf(tx, body, before.owner_id);
      await naming(() =>
        finderDb(tx)
          .updateTable('finder.funder')
          .set((eb) => ({
            ...after,
            archived_at: archived ? eb.fn.coalesce('archived_at', eb.fn<Date>('now', [])) : null,
            updated_by: context.membership.id,
          }))
          .where('id', '=', funderId)
          .execute(),
      );
      const changes = changesBetween(
        'finder.funder',
        { ...before, archived_at: before.archived_at !== null },
        { ...after, archived_at: archived },
        ['name', 'website', 'owner_id', 'open_funder_id'],
      );
      if (Object.keys(changes).length > 0) {
        await context.audit.record({
          action: 'finder.funder.changed',
          entityId: funderId,
          changes,
          earlier: earlierWords('finder.funder', before, after, ['about']),
        });
      }
      return readFunder(tx, funderId);
    },

    addContact: async ({
      tx,
      context,
      input,
    }: Args<{ params: { funderId: string }; body: ContactInput }>): Promise<Funder> => {
      const { funderId } = input.params;
      const { personId, newPerson, role, isMain } = input.body;
      const by = context.membership.id;
      await readFunder(tx, funderId);
      let chosen = personId;
      if (newPerson !== null) {
        chosen = await deps.addPerson(tx, newPerson, by);
        if (chosen === null) {
          throw deps.refuse(409, finderMessages.personTaken, [
            { field: 'body.newPerson.email', message: finderMessages.personTaken },
          ]);
        }
        await context.audit.record({
          action: 'party.person.created',
          entityId: chosen,
          subjectPartyId: chosen,
        });
      }
      const person = chosen === null ? undefined : (await deps.people(tx, [chosen])).get(chosen);
      if (chosen === null || person?.current !== true) {
        throw problem('personId', finderMessages.person);
      }
      const person_id = chosen;
      if (isMain) await onlyMain(tx, funderId, by);
      const { id } = await finderDb(tx)
        .insertInto('finder.funder_contact')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          funder_id: funderId,
          person_id,
          role,
          is_main: isMain,
          created_by: by,
          updated_by: by,
        }))
        .returning('id')
        .executeTakeFirstOrThrow()
        .catch((error: unknown) => {
          if (takenBy(error) !== 'funder_contact_tenant_id_funder_id_person_id_key') throw error;
          throw deps.refuse(409, finderMessages.contactTaken);
        });
      await context.audit.record({ action: 'finder.funder_contact.added', entityId: id });
      return readFunder(tx, funderId);
    },

    updateContact: async ({
      tx,
      context,
      input,
    }: Args<{
      params: { funderId: string; contactId: string };
      body: ContactSeat;
    }>): Promise<Funder> => {
      const { funderId, contactId } = input.params;
      const { role, isMain } = input.body;
      const before = await findContact(tx, funderId, contactId);
      const by = context.membership.id;
      if (isMain && !before.is_main) await onlyMain(tx, funderId, by);
      const after = { role, is_main: isMain };
      await finderDb(tx)
        .updateTable('finder.funder_contact')
        .set({ ...after, updated_by: by })
        .where('id', '=', contactId)
        .execute();
      const changes = changesBetween('finder.funder_contact', before, after, ['role', 'is_main']);
      if (Object.keys(changes).length > 0) {
        await context.audit.record({
          action: 'finder.funder_contact.changed',
          entityId: contactId,
          changes,
        });
      }
      return readFunder(tx, funderId);
    },

    removeContact: async ({
      tx,
      context,
      input,
    }: Args<{ params: { funderId: string; contactId: string } }>): Promise<undefined> => {
      const { funderId, contactId } = input.params;
      await findContact(tx, funderId, contactId);
      await context.audit.record({ action: 'finder.funder_contact.removed', entityId: contactId });
      await finderDb(tx).deleteFrom('finder.funder_contact').where('id', '=', contactId).execute();
      return undefined;
    },
  };
}
