// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The records at a glance (#243). The records a member opened come from
// their own `crm.party.viewed` audit events, which migration 0325 indexes;
// labels and counts come through party (ADR 0016). Each person the overview
// names is written as `crm.party.found`, as search does.

import { OVERVIEW_SIZE, type CrmOverview } from '../contracts/index.ts';
import { crmDb, iso, type Args, type CrmDependencies, type Tx } from './context.ts';
import { clip } from './search.ts';

/** How many of the member's latest views are read to find six different records. */
const VIEWS_READ = 60;

type ViewTables = {
  'app.audit_event': {
    actor_kind: string;
    actor_id: string | null;
    action: string;
    entity_id: string;
    occurred_at: Date;
  };
};

/** The member's latest views of records, one per record, the latest first. */
async function latestViews(tx: Tx, membershipId: string) {
  const rows = await crmDb(tx)
    .$extendTables<ViewTables>()
    .selectFrom('app.audit_event')
    .select(['entity_id', 'occurred_at'])
    .where('action', '=', 'crm.party.viewed')
    .where('actor_kind', '=', 'user')
    .where('actor_id', '=', membershipId)
    .orderBy('occurred_at', 'desc')
    .limit(VIEWS_READ)
    .execute();
  const seen = new Map<string, Date>();
  for (const row of rows) if (!seen.has(row.entity_id)) seen.set(row.entity_id, row.occurred_at);
  return seen;
}

export function overviewHandlers(deps: CrmDependencies) {
  async function getCrmOverview({ tx, context }: Args<unknown>): Promise<CrmOverview> {
    const db = crmDb(tx);
    const mine = context.membership.id;
    const [counts, views, changed, lists, segments] = await Promise.all([
      deps.parties.counts(tx),
      latestViews(tx, mine),
      deps.parties.recentlyChangedOrganisations(tx, OVERVIEW_SIZE),
      db
        .selectFrom('crm.list')
        .select(['id', 'name', 'updated_at'])
        .where('created_by', '=', mine)
        .where('archived_at', 'is', null)
        .orderBy('updated_at', 'desc')
        .orderBy('id')
        .limit(OVERVIEW_SIZE)
        .execute(),
      db
        .selectFrom('crm.segment')
        .select(['id', 'name', 'updated_at'])
        .where('created_by', '=', mine)
        .where('archived_at', 'is', null)
        .orderBy('updated_at', 'desc')
        .orderBy('id')
        .limit(OVERVIEW_SIZE)
        .execute(),
    ]);
    const ids = [...views.keys()];
    const found =
      ids.length === 0
        ? []
        : await deps.parties.search(tx, {
            term: '',
            kinds: ['organisation', 'person'],
            statuses: ['active'],
            among: ids,
            limit: ids.length,
          });
    const labels = new Map(found.map((party) => [party.id, party]));
    const opened = ids
      .flatMap((id) => {
        const party = labels.get(id);
        const at = views.get(id);
        return party === undefined || at === undefined
          ? []
          : [{ id, kind: party.kind, label: clip(party.label), openedAt: iso(at) }];
      })
      .slice(0, OVERVIEW_SIZE);
    for (const person of opened.filter(({ kind }) => kind === 'person')) {
      await context.audit.read({
        action: 'crm.party.found',
        entityId: person.id,
        subjectPartyId: person.id,
      });
    }
    return {
      organisations: counts.organisations,
      people: counts.people,
      recentlyOpened: opened,
      recentlyChanged: changed.map((row) => ({
        id: row.id,
        name: clip(row.name),
        changedAt: iso(row.changedAt),
      })),
      myLists: lists.map((row) => ({ id: row.id, name: row.name, updatedAt: iso(row.updated_at) })),
      mySegments: segments.map((row) => ({
        id: row.id,
        name: row.name,
        updatedAt: iso(row.updated_at),
      })),
    };
  }

  return { getCrmOverview };
}
