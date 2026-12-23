// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Searching organisations and people (ADR 0025). The term comes from the
// request body, is normalised, and goes to party's search as a parameter: it
// is never logged, audited or put in a problem, and no cursor holds it. A
// merged party answers its survivor's id, and an erased one only its status.
// A page holding a person writes `crm.party.found` for each of them, with
// that person as the subject. The console's search across tools is party's
// own providers, so crm adds none.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import { normaliseSearchTerm } from '@pixel-scientists/domain/platform/search';
import type { PartyKind } from '@pixel-scientists/party/contracts';

import { normaliseOrcid, ORCID, SEARCH_PAGE_LIMIT } from '../contracts/index.ts';
import type {
  PartySearchPage,
  PartySearchSort,
  PartyStatus,
  VerificationState,
} from '../contracts/index.ts';
import { crmDb, nextCursor, readCursor, type Args, type CrmDependencies } from './context.ts';

/** The search body as the route's schema leaves it. */
export interface SearchBody {
  readonly term: string;
  readonly kinds?: readonly PartyKind[] | undefined;
  readonly statuses?: readonly PartyStatus[] | undefined;
  readonly verification?: VerificationState | undefined;
  readonly listId?: string | undefined;
  readonly sort?: PartySearchSort | undefined;
  readonly dir?: 'asc' | 'desc' | undefined;
  readonly limit: number;
  readonly cursor?: string | undefined;
}

/** The furthest a search reads into its results; a narrower term finds the rest. */
const MAX_OFFSET = 1000;

interface Hit {
  readonly id: string;
  readonly kind: PartyKind;
  readonly label: string;
  readonly status: PartyStatus;
  readonly verification: VerificationState;
  readonly score: number;
}

/** An organisation's identifier from the best known to none, then the people, who have none to check. */
const VERIFICATION_ORDER = { verified: 0, claimed: 1, none: 2 } as const;

const shownName = (hit: Hit) => (hit.status === 'erased' ? ERASED_LABEL : hit.label);

const byName = (a: Hit, b: Hit) =>
  shownName(a).localeCompare(shownName(b), LANGUAGE, { numeric: true });

const sorts: Record<PartySearchSort, (a: Hit, b: Hit) => number> = {
  name: byName,
  kind: (a, b) => a.kind.localeCompare(b.kind),
  status: (a, b) => a.status.localeCompare(b.status),
  verification: (a, b) =>
    VERIFICATION_ORDER[a.verification] - VERIFICATION_ORDER[b.verification] ||
    a.kind.localeCompare(b.kind),
};

/** What an erased record shows: its status, and nothing it held. */
const ERASED_LABEL = 'Erased record';

/** A label cut to the contract's limit, ending in an ellipsis and never half a character. */
export function clip(label: string): string {
  if (label.length <= 200) return label;
  const cut = label.slice(0, 199);
  const last = cut.charCodeAt(cut.length - 1);
  return `${last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut}…`;
}

export function searchHandlers(deps: CrmDependencies) {
  async function searchParties({
    tx,
    context,
    input,
  }: Args<{ body: SearchBody }>): Promise<PartySearchPage> {
    const { kinds, statuses, verification, listId, sort, dir, cursor, limit } = input.body;
    const offset = readCursor(cursor, deps);
    if (offset > MAX_OFFSET) throw deps.refuse(400, 'Narrow your search to see more results.');
    // A sort or an identifier filter reads as far as a search goes before it
    // picks the page, so neither works on the best few matches alone.
    const size =
      sort === undefined && verification === undefined
        ? offset + limit + 1
        : MAX_OFFSET + SEARCH_PAGE_LIMIT + 1;
    const direction = dir === 'desc' ? -1 : 1;

    let among: string[] | undefined;
    if (listId !== undefined) {
      const members = await crmDb(tx)
        .selectFrom('crm.list_member')
        .select('party_id')
        .where('list_id', '=', listId)
        .execute();
      among = members.map((member) => member.party_id);
    }
    // An ORCID iD finds the person who holds it (#216), whatever their name.
    const orcid = normaliseOrcid(input.body.term);
    if (ORCID.test(orcid)) {
      const holders = await crmDb(tx)
        .selectFrom('crm.external_reference')
        .select('party_id')
        .where('system', '=', 'orcid')
        .where('external_id', '=', orcid)
        .execute();
      const ids = holders.map((holder) => holder.party_id);
      among = among === undefined ? ids : among.filter((id) => ids.includes(id));
    }
    const found =
      among?.length === 0
        ? []
        : await deps.parties.search(tx, {
            term: ORCID.test(orcid) ? '' : normaliseSearchTerm(input.body.term),
            kinds: kinds ?? ['organisation', 'person'],
            statuses: statuses ?? ['active'],
            verification,
            among,
            limit: size,
          });

    const page = [...found]
      .sort(
        (a, b) =>
          (sort === undefined ? b.score - a.score : direction * sorts[sort](a, b)) ||
          byName(a, b) ||
          a.id.localeCompare(b.id),
      )
      .slice(offset, offset + limit)
      .map((hit) => ({ ...hit, id: hit.mergedInto ?? hit.id }));
    for (const hit of page.filter(({ kind }) => kind === 'person')) {
      await context.audit.read({
        action: 'crm.party.found',
        entityId: hit.id,
        subjectPartyId: hit.id,
      });
    }
    return {
      results: page.map(({ id, kind, label, status, verification }) => ({
        id,
        kind,
        label: status === 'erased' ? ERASED_LABEL : clip(label),
        status,
        verification,
      })),
      nextCursor: nextCursor(offset, found.length - offset, limit),
    };
  }

  return { searchParties };
}
