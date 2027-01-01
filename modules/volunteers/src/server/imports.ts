// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Volunteers brought in from a file. A first request says who each row is
// on the shared record, and which roles they are in. A second adds the ones
// the person kept, all at one stage. Nothing is sent to anyone, and what
// their roles ask for still shows as missing until someone records it. The
// file itself never reaches the server.

import { funderToday } from '@pixel-scientists/db';
import { toLookFor, whoIs } from '@pixel-scientists/domain/platform';

import type {
  StageKind,
  VolunteerImport,
  VolunteerImportCheck,
  VolunteerImportChecked,
  VolunteersImported,
} from '../contracts/index.ts';
import {
  helpers,
  unique,
  volunteersDb,
  type Args,
  type Tx,
  type VolunteersDependencies,
} from './context.ts';
import { addInvolvement, ensureVolunteer } from './people.ts';
import { readRules, readStages } from './settings.ts';

interface Held {
  readonly left: boolean;
  readonly roles: { readonly id: string; readonly kind: StageKind }[];
}

/** What is on record already for each of these people, by person id. */
async function heldBy(tx: Tx, personIds: readonly string[]): Promise<ReadonlyMap<string, Held>> {
  if (personIds.length === 0) return new Map();
  const rows = await volunteersDb(tx)
    .selectFrom('volunteers.volunteer as v')
    .leftJoin('volunteers.involvement as i', (join) =>
      join.onRef('i.volunteer_id', '=', 'v.id').on('i.ended_on', 'is', null),
    )
    .leftJoin('volunteers.stage as s', 's.id', 'i.stage_id')
    .select(['v.person_id', 'v.left_on', 'i.role_id', 's.kind'])
    .where('v.person_id', 'in', [...personIds])
    .execute();
  const held = new Map<string, Held>();
  for (const { person_id: personId, ...row } of rows) {
    if (personId === null) continue;
    const one = held.get(personId) ?? { left: row.left_on !== null, roles: [] };
    if (row.role_id !== null) {
      one.roles.push({ id: row.role_id, kind: (row.kind ?? 'applying') as StageKind });
    }
    held.set(personId, one);
  }
  return held;
}

export function importHandlers(deps: VolunteersDependencies) {
  const { refuse, field, now } = helpers(deps);

  async function checkVolunteerImport({
    tx,
    context,
    input: { body },
  }: Args<{ body: VolunteerImportCheck }>): Promise<VolunteerImportChecked> {
    if ((await readRules(tx)) === null) throw refuse('notSetUp');
    const { rows } = body;
    const byEmail = await deps.peopleByEmail(tx, toLookFor(rows.map(({ email }) => email)));
    const byName = await deps.peopleNamed(tx, toLookFor(rows.map(({ name }) => name)));
    const matched = rows.map((row) => whoIs(row, byEmail, byName));
    const ids = unique(matched.flatMap(({ id }) => id ?? []));
    const names = await deps.people(tx, ids);
    const held = await heldBy(tx, ids);
    return {
      mayAddPeople: deps.mayAddPeople(context),
      rows: matched.map(({ id, by }) => {
        const found = id === null ? undefined : names.get(id);
        if (id === null || found?.current !== true) {
          return { person: null, by: by === 'several' ? by : 'none', left: false, roles: [] };
        }
        const { left, roles } = held.get(id) ?? { left: false, roles: [] };
        return { person: { id, name: found.name ?? '' }, by, left, roles };
      }),
    };
  }

  /**
   * Adds everyone kept to the role their row says. Anyone in it already is
   * left as they are and counted, as is anyone who has left, so a file sent
   * twice adds nobody twice.
   */
  async function importVolunteers({
    tx,
    context,
    input: { body },
  }: Args<{ body: VolunteerImport }>): Promise<VolunteersImported> {
    const rules = await readRules(tx);
    if (rules === null) throw refuse('notSetUp');
    const { rows, stageId } = body;
    const me = rules.own_moves ? null : await deps.personFor(tx, context.session.userId);
    const at = (index: number, name: string) => `rows.${String(index)}.${name}`;
    const stage = (await readStages(tx)).find(
      ({ id, archived_at }) => id === stageId && archived_at === null,
    );
    if (stage === undefined || stage.kind === 'ended') throw field('stageId', 'stageGone');
    const roles = new Map(
      (
        await volunteersDb(tx)
          .selectFrom('volunteers.role')
          .select(['id', 'status'])
          .where('id', 'in', unique(rows.map(({ roleId }) => roleId)))
          .execute()
      ).map(({ id, status }) => [id, status]),
    );
    const today = await funderToday(tx, now());
    const found = await deps.people(tx, unique(rows.flatMap(({ personId }) => personId ?? [])));
    rows.forEach(({ personId, roleId, sinceOn }, index) => {
      const status = roles.get(roleId);
      if (status === undefined || status === 'closed')
        throw field(at(index, 'roleId'), 'roleClosed');
      if (sinceOn > today) throw field(at(index, 'sinceOn'), 'futureDay');
      if (personId !== null && found.get(personId)?.current !== true) {
        throw field(at(index, 'personId'), 'noPerson');
      }
    });
    const strangers = rows.flatMap(({ newPerson }) => newPerson ?? []);
    if (strangers.length > 0 && !deps.mayAddPeople(context)) throw refuse('newPeople');
    const added = await deps.addPeople(tx, context, strangers);
    const kept = rows
      .flatMap(({ personId, newPerson, roleId, sinceOn }, index) => {
        const who = newPerson === null ? personId : added.get(newPerson);
        if (who === undefined) throw field(at(index, 'newPerson.email'), 'addressHeld');
        return who === null ? [] : [{ personId: who, roleId, sinceOn, index }];
      })
      // Someone in two roles has volunteered since the earlier of the two.
      .sort((a, b) => a.sinceOn.localeCompare(b.sinceOn));
    const held = new Map(
      [
        ...(await heldBy(
          tx,
          kept.map(({ personId }) => personId),
        )),
      ].map(([personId, one]) => [
        personId,
        { left: one.left, roles: new Set(one.roles.map(({ id }) => id)) },
      ]),
    );
    const people = new Set<string>();
    let skipped = 0;
    for (const { personId, roleId, sinceOn, index } of kept) {
      const one = held.get(personId) ?? { left: false, roles: new Set<string>() };
      if (one.left || one.roles.has(roleId)) {
        skipped += 1;
        continue;
      }
      if (personId === me) throw field(at(index, 'personId'), 'ownMove');
      held.set(personId, one);
      one.roles.add(roleId);
      people.add(personId);
      const { id: volunteerId } = await ensureVolunteer(tx, context, personId, sinceOn);
      await addInvolvement(tx, context, {
        volunteerId,
        roleId,
        stage,
        source: 'staff',
        responseId: null,
        message: '',
        today: sinceOn,
      });
    }
    return { people: people.size, skipped };
  }

  return { checkVolunteerImport, importVolunteers };
}
